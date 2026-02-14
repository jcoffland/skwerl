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
    this.updaters    = []
    this.lastUpdate  = 0

    // Create components and allocate buffers
    for (let [id, config] of Object.entries(graph.components || {})) {
      let comp = new AudioComponent(id, config, pmap)
      this.components[id] = comp

      if (config.sink) this.sinks.push(comp)
      if (comp.comp.handleMIDI) this.midiSources.push(comp)
      if (comp.comp.update) this.updaters.push(comp)
    }

    // Make connections
    for (const con of (graph.connections || []))
      this.addConnection(con)
  }


  getPath(path) {
    let [id, port] = parsePath(path)
    let comp = this.components[id]
    if (comp == undefined) throw `Component ${id} not found.`

    return [comp, port]
  }


  addConnection(con) {
    let [aComp, aPort] = this.getPath(con[0])
    let [bComp, bPort] = this.getPath(con[1])
    bComp.connect(bPort, aComp, aPort)
  }


  delConnection(con) {
    let [aComp, aPort] = this.getPath(con[0])
    let [bComp, bPort] = this.getPath(con[1])
    bComp.disconnect(bPort, aComp, aPort)
  }


  handleMIDI(data) {
    for (let comp of this.midiSources)
      comp.handleMIDI(data)
  }


  command(cmd, data) {
    switch (cmd) {
    case 'add-conn': this.addConnection(data); break
    case 'del-conn': this.delConnection(data); break
    }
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