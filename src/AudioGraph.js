import AudioComponent from './AudioComponent.js'

const parsePath = path => {
  const [id, ...rest] = path.split('.')
  return [id, rest.join('.')]
}


class AudioGraph {
  constructor(graph, pmap) {
    this.components  = {}
    this.sinks       = []
    this.midiSources = []

    // Create components and allocate buffers
    for (let [id, config] of Object.entries(graph.components || {})) {
      let comp = new AudioComponent(id, config, pmap)
      this.components[id] = comp

      if (config.type == 'AudioSink') this.sinks.push(comp)
      if (comp.comp.handleMIDI) this.midiSources.push(comp)

      // Map inputs and outputs
      graph.components[id].inputs  = comp.comp.inputs
      graph.components[id].outputs = comp.comp.outputs
    }

    // Make connections
    for (const conn of (graph.connections || []))
      this.connect(conn[0], conn[1])
  }


  getPath(path) {
    let [id, port] = parsePath(path)
    let comp = this.components[id]
    if (comp == undefined) throw `Component ${id} not found.`

    return [comp, port]
  }


  connect(a, b) {
    let [aComp, aPort] = this.getPath(a)
    let [bComp, bPort] = this.getPath(b)
    bComp.connect(bPort, aComp, aPort)
  }


  handleMIDI(data) {
    for (let comp of this.midiSources)
      comp.handleMIDI(data)
  }


  getValue(path) {
    const [id, key] = parsePath(path)
    return this.components[id].getValue(key)
  }


  process(inputs, outputs, ctx) {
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

      for (let out of outputs) {
        let audio = sink.inputs.audio
        let len = Math.min(out.length, audio.length)

        for (let i = 0; i < len; i++) {
          for (let j = 0; j < out[i].length; j++)
            out[i][j] += audio[i][j]
        }
      }
    }
  }
}


export default AudioGraph