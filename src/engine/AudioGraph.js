import ComponentGraph from './ComponentGraph.js'
import AudioComponent from './AudioComponent.js'
import BufferEngine   from './BufferEngine.js'
import VoicePool      from './VoicePool.js'
import Patch          from './Patch.js'


class AudioGraph extends ComponentGraph {
  constructor(msgIdx, ctx) {
    super()
    this.msgIdx     = msgIdx
    this.ctx        = ctx
    this.lastUpdate = 0
    this._loading   = false
    this._expanding = false
    this._suspendAnalyze = false
    this.onReset()
  }


  onReset() {
    this.components = new Map()
    this.compounds  = new Map()   // id -> {portMap} for name-scope resolution
    this.sinks      = []
    this.pools      = []
    this.bufEngine  = new BufferEngine(this.ctx, _CHS_)
  }


  // Build a compound's external-port -> internal-endpoint map from its `ui`
  // entries that carry a `ref`.  `ref.id` is relative to the compound.
  _portMap(config) {
    const pm = {in: {}, out: {}}
    for (const ui of config.ui || []) {
      if (ui.ref) {
        if (ui.input) pm.in[ui.input] = ui.ref
        else if (ui.output) pm.out[ui.output] = ui.ref
      } else if (ui.ui == 'group' && ui.refs) {   // bundled ports: per-member refs
        const dir = ui.output ? pm.out : pm.in
        for (const [member, ref] of Object.entries(ui.refs)) dir[member] = ref
      }
    }
    return pm
  }


  // Follow a compound port to the concrete leaf endpoint, recursing through
  // nested compounds.  Returns {id, port} of a real component, or null if the
  // external port is unmapped.
  resolveEndpoint(id, port, out) {
    const c = this.compounds.get(id)
    if (!c) return {id, port}
    const m = (out ? c.portMap.out : c.portMap.in)[port]
    if (!m) return null
    return this.resolveEndpoint(id + '/' + m.id, m.port, out)
  }


  _prefixCon(id, con) {
    return {...con, srcID: id + '/' + con.srcID, dstID: id + '/' + con.dstID}
  }


  // A compound has no DSP node.  Register its port map and expand its internal
  // graph into path-keyed leaves (`cid/inner`), recursing for nesting.
  _addCompound(id, config) {
    const wasExpanding = this._expanding
    this._expanding = true
    this.compounds.set(id, {portMap: this._portMap(config)})
    const g = config.data && config.data.graph
    if (g) {
      // No clone: onAddComponent normalizes each inner config in place, so the
      // assigned _index values live in the compound's own data.graph and ride
      // back to the UI in this compound's single enriched add-comp echo.
      for (const [inner, cfg] of Object.entries(g.components || {}))
        this.addComponent({id: id + '/' + inner, config: cfg})

      // Own each child so compound-level flags (disabled) reach the leaves.
      // A nested compound is itself a config, so the chain continues through it.
      for (const [inner, cfg] of Object.entries(g.components || {})) {
        const leaf = this.components.get(id + '/' + inner)
        if (leaf) leaf.owner = config
        else cfg._owner = config
      }

      for (const con of g.connections || [])
        this.addConnection(this._prefixCon(id, con))
    }
    this._expanding = wasExpanding
    if (config.ref) this._hoistFace(id, config)
    this._reanalyze()
  }


  // A linked (library-referenced) compound is a black box outside the worker:
  // the UI holds its face alone.  Give each face element the resolved leaf's
  // config -- spec, value and _index -- so its controls and visualizations work
  // with no internals present.
  _hoistFace(id, config) {
    const leafConfig = (ref, out) => {
      const e = this.resolveEndpoint(id + '/' + ref.id, ref.port, out)
      const c = e && this.components.get(e.id)?.config
      return c && (c.inputs?.[e.port] ?? c.outputs?.[e.port] ?? c.state?.[e.port])
    }

    for (const ui of config.ui || []) {
      if (ui.refs) {
        for (const [name, ref] of Object.entries(ui.refs)) {
          const cfg = leafConfig(ref, !!ui.output)
          if (cfg) (ui.output ? config.outputs : config.inputs)[name] = cfg
        }
        continue
      }

      if (!ui.ref) continue
      const cfg = leafConfig(ui.ref, !!ui.output)
      if (!cfg) continue

      if (ui.input)       config.inputs[ui.input]   = cfg
      else if (ui.output) config.outputs[ui.output] = cfg
      else ui._cfg = cfg   // state visualization proxy: no external port
    }
  }


  onCommand(cmd, data) {
    if (cmd == 'begin-load') this._loading = true
    else if (cmd == 'end-load') {
      this._loading = false
      this.analyzeDomains()
    }

    // Internal expansion commands aren't echoed; the whole compound rides up
    // to the UI in one enriched add-comp echo.
    if (this._expanding) return

    // A linked compound echoes as its face alone -- the project stores a ref
    // and the UI treats the instance like any other component.
    if (cmd == 'add-comp' && data.config?.ref) {
      const {data: internals, ...face} = data.config
      data = {...data, config: face}
    }

    super.onCommand(cmd, data)
  }


  _reanalyze() {
    if (!this._loading && !this._expanding && !this._suspendAnalyze)
      this.analyzeDomains()
  }


  // Assign each component a voice pool.  Everything defaults to the global
  // (MIDI) pool; components reachable from a poly source get that source's
  // own pool.  Overlapping taint regions are fused into one pool.
  analyzeDomains() {
    const comps = this.components
    for (const comp of comps.values()) comp.pool = this.ctx.pool

    const sources = [...comps.values()].filter(c => c.config.polySource)
    this.pools = []
    if (!sources.length) return

    // Union-find over sources
    const parent = sources.map((_, i) => i)
    const find   = i => parent[i] == i ? i : (parent[i] = find(parent[i]))
    const union  = (a, b) => {parent[find(a)] = find(b)}

    // Downstream adjacency (resolve compound ports to leaf endpoints)
    const out = new Map()
    for (const con of this.graph.connections) {
      const s = this.resolveEndpoint(con.srcID, con.srcPort, true)
      const d = this.resolveEndpoint(con.dstID, con.dstPort, false)
      if (!s || !d || !comps.has(s.id) || !comps.has(d.id)) continue
      if (!out.has(s.id)) out.set(s.id, [])
      out.get(s.id).push(d.id)
    }

    // Forward-taint from each source, merging domains on overlap
    const owner = new Map()
    for (let si = 0; si < sources.length; si++) {
      const stack = [sources[si].id]
      while (stack.length) {
        const id   = stack.pop()
        const prev = owner.get(id)
        if (prev != undefined) {
          if (find(prev) != find(si)) union(prev, si)
          continue
        }
        owner.set(id, si)
        // A collapse node (Voice Sum) is a taint sink: it reads the poly
        // domain but its output is mono, so don't propagate downstream.
        if (!comps.get(id).config.collapse)
          for (const dst of out.get(id) || []) stack.push(dst)
      }
    }

    // One pool per merged domain
    const byRoot = new Map()
    for (const [id, si] of owner) {
      const root = find(si)
      let pool   = byRoot.get(root)
      if (!pool) {
        pool = new VoicePool(this.ctx, {keep: true})
        byRoot.set(root, pool)
        this.pools.push(pool)
      }
      comps.get(id).pool = pool
    }
  }


  onAddComponent(id, config) {
    if (config.type == 'compound') return this._addCompound(id, config)

    const comp = new AudioComponent(id, config, this.ctx)
    comp.pool  = this.ctx.pool

    // Replace config
    for (const key in config) delete config[key]
    Object.assign(config, comp.config)

    comp.mapParameters(this.msgIdx)
    this.components.set(id, comp)

    if (comp.config.sink) this.sinks.push(comp)
    this._reanalyze()
  }


  // Tear down a compound's whole subtree (deepest first) then itself.  Analysis
  // is suspended until the compound is fully gone (intermediate states still
  // resolve boundary cons through the dying compound to deleted leaves).  Leaf
  // deletes are silent (they ride inside the compound config on the UI side);
  // the compound's own del-comp echoes so the UI removes it.
  delComponent(id) {
    if (this.compounds.has(id)) {
      const prefix = id + '/'
      const kids = Object.keys(this.graph.components)
        .filter(k => k.startsWith(prefix)).sort((a, b) => b.length - a.length)

      this._suspendAnalyze = true
      this._expanding = true
      for (const k of kids) super.delComponent(k)
      this._expanding = false
      super.delComponent(id)
      this._suspendAnalyze = false
      this._reanalyze()
      return
    }
    super.delComponent(id)
  }


  onDelComponent(id) {
    if (this.compounds.delete(id)) return this._reanalyze()
    const comp = this.components.get(id)
    if (!comp) return
    comp.unmapParameters(this.msgIdx)
    this.components.delete(id)
    this.sinks = this.sinks.filter(c => c.id != id)
    this._reanalyze()
  }


  onAddConnection(con) {
    const s = this.resolveEndpoint(con.srcID, con.srcPort, true)
    const d = this.resolveEndpoint(con.dstID, con.dstPort, false)
    if (!s || !d) return this._reanalyze()

    const comp   = this.components.get(s.id)
    const outBuf = comp.outputs[s.port]
    const outCfg = comp.config.outputs[s.port]
    const rcon   = {srcID: s.id, srcPort: s.port, dstID: d.id, dstPort: d.port}
    this.components.get(d.id).connect(d.port, {con: rcon, outBuf, outCfg})
    this._reanalyze()
  }


  onDelConnection(con) {
    const d = this.resolveEndpoint(con.dstID, con.dstPort, false)
    if (d) this.components.get(d.id)?.disconnect(d.port)
    this._reanalyze()
  }


  // A compound has no DSP node: a face port is an alias for an inner leaf, so
  // a value set on it lands there (see _hoistFace).
  onSetValue(id, port, key, end, start) {
    if (this.compounds.has(id)) {
      // Portless: a compound-level flag, already applied to its config by
      // ComponentGraph -- its leaves read it through their owner chain.
      if (port == undefined) return

      const e = this.resolveEndpoint(id, port, false)
      if (e) this.components.get(e.id)?.setValue(e.port, key, end)
      return
    }

    this.components.get(id)?.setValue(port, key, end)
  }


  onEdit(id, patch) {
    // Editing a compound's face (ports/proxies): patch its config and rebuild
    // its port map so boundary resolution sees new/removed external ports.
    if (this.compounds.has(id)) {
      Patch.apply(this.graph.components[id], patch)
      this.compounds.set(id, {portMap: this._portMap(this.graph.components[id])})
      return this._reanalyze()
    }
    this.components.get(id)?.onEdit(patch)
  }


  note(id, v) {this.components.get(id)?.onNote(v)}


  process(ctx) {this.bufEngine.process(this.sinks, this.components, ctx)}
}


export default AudioGraph
