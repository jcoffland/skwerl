import ComponentGraph from './ComponentGraph.js'
import AudioComponent from './AudioComponent.js'
import BufferEngine   from './BufferEngine.js'
import VoicePool      from './VoicePool.js'


class AudioGraph extends ComponentGraph {
  constructor(msgIdx, ctx) {
    super()
    this.msgIdx     = msgIdx
    this.ctx        = ctx
    this.lastUpdate = 0
    this._loading   = false
    this.onReset()
  }


  onReset() {
    this.components = new Map()
    this.sinks      = []
    this.pools      = []
    this.bufEngine  = new BufferEngine(this.ctx, _CHS_)
  }


  onCommand(cmd, data) {
    if (cmd == 'begin-load') this._loading = true
    else if (cmd == 'end-load') {
      this._loading = false
      this.analyzeDomains()
    }

    super.onCommand(cmd, data)
  }


  _reanalyze() {if (!this._loading) this.analyzeDomains()}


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

    // Downstream adjacency
    const out = new Map()
    for (const con of this.graph.connections) {
      if (!out.has(con.srcID)) out.set(con.srcID, [])
      out.get(con.srcID).push(con.dstID)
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


  onDelComponent(id) {
    const comp = this.components.get(id)
    if (!comp) return
    comp.unmapParameters(this.msgIdx)
    this.components.delete(id)
    this.sinks = this.sinks.filter(c => c.id != id)
    this._reanalyze()
  }


  onAddConnection(con) {
    const comp   = this.components.get(con.srcID)
    const outBuf = comp.outputs[con.srcPort]
    const outCfg = comp.config.outputs[con.srcPort]
    this.components.get(con.dstID).connect(con.dstPort, {con, outBuf, outCfg})
    this._reanalyze()
  }


  onDelConnection(con) {
    this.components.get(con.dstID).disconnect(con.dstPort)
    this._reanalyze()
  }


  onSetValue(id, port, key, end, start) {
    this.components.get(id).setValue(port, key, end)
  }


  onEdit(id, patch) {this.components.get(id).onEdit(patch)}


  note(id, v) {this.components.get(id)?.onNote(v)}


  process(ctx) {this.bufEngine.process(this.sinks, this.components, ctx)}
}


export default AudioGraph
