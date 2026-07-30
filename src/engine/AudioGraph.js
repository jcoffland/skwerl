import ComponentGraph from './ComponentGraph.js'
import AudioComponent from './AudioComponent.js'
import BufferEngine   from './BufferEngine.js'
import VoicePool      from './VoicePool.js'
import Patch          from './Patch.js'
import {elRefs, elRef} from './Compound.js'


// A leaf's own data without the caches -- `_levels` alone is megabytes, and
// this crosses to the UI on every echo.
const ownData = data => {
  if (!data) return undefined
  const out = {}
  for (const k in data) if (!k.startsWith('_')) out[k] = data[k]
  return out
}


// A linked compound is a black box outside the worker: the UI gets its face,
// at any depth.  Copies only what it has to -- the worker keeps the internals.
const faceOnly = config => {
  // `_owner` is the worker's own back-pointer to the enclosing compound; it has
  // no meaning in the UI and would make the echoed config circular.
  if (config.ref) {const {data, _owner, ...face} = config; return face}

  const comps = config.data?.graph?.components
  if (!comps) return config

  let out = config
  for (const [id, inner] of Object.entries(comps)) {
    const face = faceOnly(inner)
    if (face == inner) continue
    if (out == config) {
      const graph = {...config.data.graph, components: {...comps}}
      out = {...config, data: {...config.data, graph}}
    }
    out.data.graph.components[id] = face
  }

  return out
}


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
    // Give up the message indices of whatever is being dropped, so a rebuild
    // re-registers each port cleanly.  Each one comes back with the index it
    // had (see MsgIndexMap), which is what keeps the indices the UI already
    // holds pointing at the same ports across a stop.
    for (const comp of this.components?.values() ?? [])
      comp.unmapParameters(this.msgIdx)

    this.components = new Map()
    this.compounds  = new Map()   // id -> {portMap} for name-scope resolution
    this.sinks      = []
    this.pools      = []
    this.bufEngine  = new BufferEngine(this.ctx, _CHS_)
  }


  // Start over from the configs already here.  A stop has to guarantee a clean
  // slate, and tearing the chain down costs less than trusting every component
  // to reset itself correctly.
  //
  // Only top-level entries go back in: a compound re-expands its own internals,
  // so the path-keyed leaves it owns -- and the connections between them --
  // would collide with what it adds itself.  That leaves exactly the payload the
  // UI sends for a load.
  rebuild() {
    const own          = id => !id.includes('/')
    const components   = {}

    for (const [id, config] of Object.entries(this.graph.components))
      if (own(id)) components[id] = config

    const connections = this.graph.connections.filter(
      con => own(con.srcID) && own(con.dstID))

    this.silent = true
    try {
      this.load({components, connections})
    } finally {this.silent = false}
  }


  // Build a compound's external-port -> internal-endpoint map from its `ui`
  // entries that carry a `ref`.  `ref.id` is relative to the compound.  An
  // input holds every target it feeds; an output has exactly one source.
  _portMap(config) {
    const pm = {in: {}, out: {}, state: {}}
    for (const ui of config.ui || []) {
      const refs = elRefs(ui)
      if (!refs.length) continue
      if (ui.input) pm.in[ui.input] = [...(pm.in[ui.input] || []), ...refs]
      else if (ui.output) pm.out[ui.output] = refs[0]
      else if (ui.state) pm.state[ui.state] = refs[0]
    }
    return pm
  }


  // Follow a compound INPUT port to every concrete leaf input it feeds, through
  // nested compounds.  One face port may drive several inner inputs, so this is
  // what connections and values fan out over.
  resolveInputs(id, port) {
    const c = this.compounds.get(id)
    if (!c) return [{id, port}]

    return (c.portMap.in[port] || [])
      .flatMap(m => this.resolveInputs(id + '/' + m.id, m.port))
  }


  // The single endpoint a port resolves to -- an output, or an input's primary
  // target, whose spec the face element takes.  Null if unmapped.
  resolveEndpoint(id, port, out) {
    if (!out) return this.resolveInputs(id, port)[0] ?? null

    const c = this.compounds.get(id)
    if (!c) return {id, port}
    const m = c.portMap.out[port]
    return m ? this.resolveEndpoint(id + '/' + m.id, m.port, out) : null
  }


  // Follow a face ELEMENT name (not a connection endpoint) to the leaf it maps
  // to.  This is the mapping the UI relies on: it addresses a compound and one
  // of its named elements, and never a leaf.  A visualization has no direction,
  // so all three maps are searched.
  resolveElement(id, port) {
    const c = this.compounds.get(id)
    if (!c) return {id, port}
    const m = c.portMap.state[port] ?? c.portMap.in[port]?.[0] ??
      c.portMap.out[port]
    return m ? this.resolveElement(id + '/' + m.id, m.port) : null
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
        // A nested compound has no leaf to hold the link, so it goes on the
        // config itself -- non-enumerable, since that config rides the echo and
        // a back-pointer to its own parent would hand the UI a cycle.
        else Object.defineProperty(cfg, '_owner',
          {value: config, configurable: true})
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
      // A face element's spec comes from its primary target (see elRef)
      const ref = elRef(ui)
      if (!ref) continue

      // A visualization element stands in for its leaf: the face carries the
      // leaf's state spec and its data, so the UI can draw and edit the element
      // without knowing what it maps to.
      if (ui.state) {
        const e = this.resolveElement(id + '/' + ref.id, ref.port)
        const c = e && this.components.get(e.id)?.config
        if (c) config.state[ui.state] =
          {...(c.state?.[e.port] ?? {}), data: ownData(c.data) ?? {}}
        continue
      }

      const cfg = leafConfig(ref, !!ui.output)
      if (!cfg) continue

      if (ui.input)       config.inputs[ui.input]   = cfg
      else if (ui.output) config.outputs[ui.output] = cfg
    }
  }


  onCommand(cmd, data) {
    if (cmd == 'begin-load') this._loading = true
    else if (cmd == 'end-load') {
      this._loading = false
      this.analyzeDomains()
    }

    // Nothing echoes to the UI during a rebuild: its graph is the one being
    // built from and never changed, so the teardown is ours alone to know about
    // (the UI is told once, by the `rebuilt` message, to resubscribe).  The
    // bookkeeping above still runs -- it is what keeps the rebuild from
    // reanalyzing per component.
    if (this.silent) return

    // Internal expansion commands aren't echoed; the whole compound rides up
    // to the UI in one enriched add-comp echo.
    if (this._expanding) return

    // A linked compound echoes as its face alone -- the project stores a ref
    // and the UI treats the instance like any other component.
    if (cmd == 'add-comp' && data.config) {
      const face = faceOnly(data.config)
      if (face != data.config) data = {...data, config: face}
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
      if (!s || !comps.has(s.id)) continue

      for (const d of this.resolveInputs(con.dstID, con.dstPort)) {
        if (!comps.has(d.id)) continue
        if (!out.has(s.id)) out.set(s.id, [])
        out.get(s.id).push(d.id)
      }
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


  // A compound input may feed several leaves, so one connection becomes one per
  // target -- each reading the same source buffer.
  onAddConnection(con) {
    const s = this.resolveEndpoint(con.srcID, con.srcPort, true)
    if (!s) return this._reanalyze()

    const comp   = this.components.get(s.id)
    const outBuf = comp.outputs[s.port]
    const outCfg = comp.config.outputs[s.port]

    for (const d of this.resolveInputs(con.dstID, con.dstPort)) {
      const rcon = {srcID: s.id, srcPort: s.port, dstID: d.id, dstPort: d.port}
      this.components.get(d.id)?.connect(d.port, {con: rcon, outBuf, outCfg})
    }

    this._reanalyze()
  }


  onDelConnection(con) {
    for (const d of this.resolveInputs(con.dstID, con.dstPort))
      this.components.get(d.id)?.disconnect(d.port)
    this._reanalyze()
  }


  // A compound has no DSP node: a face port is an alias for an inner leaf, so
  // a value set on it lands there (see _hoistFace).
  onSetValue(id, port, key, end, start) {
    if (this.compounds.has(id)) {
      // Portless: a compound-level flag, already applied to its config by
      // ComponentGraph -- its leaves read it through their owner chain.
      if (port == undefined) return

      for (const e of this.resolveInputs(id, port))
        this.components.get(e.id)?.setValue(e.port, key, end)
      return
    }

    this.components.get(id)?.setValue(port, key, end)
  }


  onEdit({id, port, patch}) {
    if (this.compounds.has(id)) {
      // Addressed to one of the compound's named elements: the mapping layer
      // turns that name into the leaf it stands for (the UI can't).
      if (port != undefined) {
        const e = this.resolveElement(id, port)
        return e && this.components.get(e.id)?.onEdit(patch)
      }

      // Editing the face itself (ports/proxies): patch its config and rebuild
      // its port map so boundary resolution sees new/removed external ports.
      const before = this.compounds.get(id).portMap
      Patch.apply(this.graph.components[id], patch)
      const after = this._portMap(this.graph.components[id])
      this.compounds.set(id, {portMap: after})
      this._rewire(id, before, after)
      return this._reanalyze()
    }
    this.components.get(id)?.onEdit(patch)
  }


  // A face edit can re-point an external input at other leaves -- gaining or
  // giving up a target.  Resolution alone doesn't move a connection that has
  // already been made, so anything wired to a changed port lets go of the
  // leaves it fed and connects to the ones it feeds now.  Nested maps are
  // untouched by the edit, so the old refs still resolve through them.
  _rewire(id, before, after) {
    const leaves = refs => (refs || [])
      .flatMap(r => this.resolveInputs(id + '/' + r.id, r.port))
    const same = (a, b) =>
      a.map(e => `${e.id}.${e.port}`).sort().join() ==
      b.map(e => `${e.id}.${e.port}`).sort().join()

    for (const name of new Set([...Object.keys(before.in), ...Object.keys(after.in)])) {
      if (same(leaves(before.in[name]), leaves(after.in[name]))) continue

      const cons = this.graph.connections.filter(
        c => c.dstID == id && c.dstPort == name)
      if (!cons.length) continue      // an unwired port has nothing to move

      for (const e of leaves(before.in[name]))
        this.components.get(e.id)?.disconnect(e.port)
      for (const con of cons) this.onAddConnection(con)
    }
  }


  note(id, v) {this.components.get(id)?.onNote(v)}


  // Whatever a component holds that only it knows about -- a Sampler's recorded
  // buffer, which is far too large to ride the state updates.  Pulled on demand
  // (see AudioEngine.dump), never pushed.
  dump(id) {return this.components.get(id)?.comp?.dump?.() ?? null}


  process(ctx) {this.bufEngine.process(this.sinks, this.components, ctx)}
}


export default AudioGraph
