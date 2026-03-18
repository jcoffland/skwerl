import ComponentGraph from './ComponentGraph.js'
import AudioComponent from './AudioComponent.js'
import BufferEngine   from './BufferEngine.js'


class AudioGraph extends ComponentGraph {
  constructor(msgIdx, ctx) {
    super()
    this.msgIdx     = msgIdx
    this.ctx        = ctx
    this.lastUpdate = 0
    this.onReset()
  }


  onReset() {
    this.components = new Map()
    this.sinks     = []
    this.midi      = []
    this.bufEngine = new BufferEngine(this.ctx.voices, _CHS_)
  }


  onAddComponent(id, config) {
    const comp = new AudioComponent(id, config, this.ctx)

    // Replace config
    for (const key in config) delete config[key]
    Object.assign(config, comp.config)

    comp.mapParameters(this.msgIdx)
    this.components.set(id, comp)

    if (comp.config.sink) this.sinks.push(comp)
    if (comp.comp.onMIDI) this.midi.push(comp)
  }


  onDelComponent(id) {
    const comp = this.components.get(id)
    if (!comp) return
    comp.unmapParameters(this.msgIdx)
    this.components.delete(id)
    this.sinks = this.sinks.filter(c => c.id != id)
    this.midi  = this.midi .filter(c => c.id != id)
  }


  onAddConnection(con) {
    const comp   = this.components.get(con.srcID)
    const outBuf = comp.outputs[con.srcPort]
    const outCfg = comp.config.outputs[con.srcPort]
    this.components.get(con.dstID).connect(con.dstPort, {con, outBuf, outCfg})
  }


  onDelConnection(con) {this.components.get(con.dstID).disconnect(con.dstPort)}


  onSetValue(id, port, key, end, start) {
    this.components.get(id).setValue(port, key, end)
  }


  onMIDI(data, ctx) {
    for (const comp of this.midi)
      comp.onMIDI(data, ctx)
  }


  process(ctx) {this.bufEngine.process(this.sinks, this.components, ctx)}
}


export default AudioGraph
