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
    this.sinks      = []
    this.midiSrcs   = []
    this.updaters   = []
    this.bufEngine  = new BufferEngine(this.ctx.voices, this.ctx.channels)
  }


  onAddComponent(id, config) {
    const comp = new AudioComponent(id, config, this.ctx)

    // Replace config
    for (const key in config) delete config[key]
    Object.assign(config, comp.config)

    comp.mapParameters(this.msgIdx)
    this.components.set(id, comp)

    if (comp.config.sink)     this.sinks.push(comp)
    if (comp.comp.handleMIDI) this.midiSrcs.push(comp)
    if (comp.comp.update)     this.updaters.push(comp)
  }


  onDelComponent(id) {
    const comp = this.components.get(id)
    comp.unmapParameters(this.msgIdx)
    this.components.delete(id)
    this.sinks    = this.sinks   .filter(c => c.id != id)
    this.midiSrcs = this.midiSrcs.filter(c => c.id != id)
    this.updaters = this.updaters.filter(c => c.id != id)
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


  handleMIDI(data, ctx) {
    for (const comp of this.midiSrcs)
      comp.handleMIDI(data, ctx)
  }


  process(inputs, outputs, ctx) {
    // Update state
    if (1 / 30 < currentTime - this.lastUpdate) {
      this.lastUpdate = currentTime
      for (const comp of this.updaters) comp.update(ctx)
    }

    for (const ch of outputs[0]) ch.fill(0)

    this.bufEngine.process(this.sinks, this.components, ctx)

    for (const sink of this.sinks) {
      if (sink.config.type != 'AudioSink') continue

      // Mix outputs
      const audio = sink.inputs.audio
      for (let vo = 0; vo < ctx.voices; vo++)
        for (let ch = 0; ch < ctx.channels; ch++)
          for (let i = 0; i < _BLOCK_; i++)
            outputs[0][ch][i] += audio[vo][ch][i]

      const scale = 1 / Math.sqrt(ctx.voices)
      for (let ch = 0; ch < ctx.channels; ch++)
        for (let i = 0; i < _BLOCK_; i++)
          outputs[0][ch][i] *= scale
    }
  }
}


export default AudioGraph
