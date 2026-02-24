import ComponentGraph from './ComponentGraph.js'
import AudioComponent from './AudioComponent.js'


class AudioGraph extends ComponentGraph {
  constructor(pmap) {
    super()
    this.pmap       = pmap
    this.lastUpdate = 0
    this.onReset()
  }


  onReset() {
    this.components = {}
    this.sinks      = []
    this.midiSrcs   = []
    this.updaters   = []
  }


  onAddComponent(id, config) {
    let comp = new AudioComponent(id, config)
    comp.mapParameters(this.pmap)
    this.components[id] = comp

    if (config.sink)          this.sinks.push(comp)
    if (comp.comp.handleMIDI) this.midiSrcs.push(comp)
    if (comp.comp.update)     this.updaters.push(comp)
  }


  onDelComponent(id) {
    this.components[id].unmapParameters(this.pmap)
    delete this.components[id]
    this.sinks    = this.sinks   .filter(c => c.id != id)
    this.midiSrcs = this.midiSrcs.filter(c => c.id != id)
    this.updaters = this.updaters.filter(c => c.id != id)
  }


  onAddConnection(con) {
    const srcComp = this.components[con.srcID]
    this.components[con.dstID].connect(con.dstPort, srcComp, con.srcPort)
  }


  onDelConnection(con) {this.components[con.dstID].disconnect(con.dstPort)}


  onSetValue(id, port, end, start) {
    this.components[id].config.inputs[port].value = end
  }


  handleMIDI(data) {
    for (let comp of this.midiSrcs)
      comp.handleMIDI(data)
  }


  process(inputs, outputs, ctx) {
    // Update state
    if (1 / 30 < currentTime - this.lastUpdate) {
      this.lastUpdate = currentTime
      for (let updater of this.updaters) updater.update(ctx)
    }

    // Clear outputs
    for (let output of outputs[0]) output.fill(0)

    // Process components in order
    const visited = new Set()

    const visit = comp => {
      if (visited.has(comp.id)) return
      visited.add(comp.id)

      comp.visitDeps(visit)
      comp.process(ctx)
    }

    // Mix sink inputs
    for (let sink of this.sinks) {
      visit(sink)

      if (sink.config.type != 'AudioSink') continue

      const audio = sink.inputs.audio
      for (let ch = 0; ch < audio.length; ch++)
        for (let i = 0; i < 128; i++)
          outputs[0][ch][i] += audio[ch][i]
    }
  }
}


export default AudioGraph