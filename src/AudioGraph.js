import AudioComponent from './AudioComponent.js'

const parsePath = path => {
  const [id, ...rest] = path.split('.')
  return [id, rest.join('.')]
}


class AudioGraph {
  constructor(pmap) {
    this.pmap       = pmap
    this.lastUpdate = 0
  }


  load(graph = {}) {
    this.onCommand('reset')

    this.components = {}
    this.sinks      = []
    this.midiSrcs   = []
    this.updaters   = []

    // Create components and allocate buffers
    for (let [id, config] of Object.entries(graph.components || {}))
      this.addComponent({id, config})

    // Make connections
    for (const con of (graph.connections || []))
      this.addConnection(con)

    this.onCommand('loaded')
  }


  getPath(path) {
    let [id, port] = parsePath(path)
    let comp = this.components[id]
    if (comp == undefined) throw `Component ${id} not found.`

    return [comp, port]
  }


  onCommand(cmd, data) {}


  addComponent(data) {
    const {id, config} = data
    let comp = new AudioComponent(id, config, this.pmap)
    this.components[id] = comp

    if (config.sink)          this.sinks.push(comp)
    if (comp.comp.handleMIDI) this.midiSrcs.push(comp)
    if (comp.comp.update)     this.updaters.push(comp)

    this.onCommand('add-comp', data)
  }


  delComponent(id) {
    // Disconnect outgoing connections
    for (const comp of Object.values(this.components))
      comp.disconnectComp(id)

    delete this.components[id]
    this.sinks    = this.sinks   .filter(c => c.id != id)
    this.midiSrcs = this.midiSrcs.filter(c => c.id != id)
    this.updaters = this.updaters.filter(c => c.id != id)

    this.onCommand('del-comp', id)
  }


  addConnection(con) {
    let [aComp, aPort] = this.getPath(con[0])
    let [bComp, bPort] = this.getPath(con[1])
    bComp.connect(bPort, aComp, aPort)

    this.onCommand('add-con', con)
  }


  delConnection(con) {
    let [aComp, aPort] = this.getPath(con[0])
    let [bComp, bPort] = this.getPath(con[1])
    bComp.disconnect(bPort, aComp.id, aPort)

    this.onCommand('del-con', con)
  }


  handleMIDI(data) {
    for (let comp of this.midiSrcs)
      comp.handleMIDI(data)
  }


  command(cmd, data) {
    switch (cmd) {
    case 'load':     this.load(data);          break
    case 'add-comp': this.addComponent(data);  break
    case 'del-comp': this.delComponent(data);  break
    case 'add-con':  this.addConnection(data); break
    case 'del-con':  this.delConnection(data); break
    default: this.onCommand(cmd, data);        break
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