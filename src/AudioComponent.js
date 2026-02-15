import ComponentRegistry from './ComponentRegistry.js'


class AudioComponent {
  constructor(id, config) {
    this.id     = id
    this.config = config
    this.deps   = {}

    // Config defaults
    config.x       = config.x       || 0
    config.y       = config.y       || 0
    config.width   = config.width   || 3
    config.height  = config.height  || 2
    config.inputs  = config.inputs  || {}
    config.outputs = config.outputs || {}
    config.state   = config.state   || {}

    // Instantiate component
    const klass = ComponentRegistry[config.type]
    if (!klass) throw new Error(`Unknown component: ${config.type}`)
    this.comp = new klass(config)

    // Allocate buffers
    this.inputs  = this.allocateBuffers(config.inputs)
    this.outputs = this.allocateBuffers(config.outputs)
    this.sources = Object.fromEntries(
      Object.keys(config.inputs).map(key => [key, {}]))

    // Set parameters
    for (const [key, value] of Object.entries(config.params || {}))
      if (config.inputs[key] != undefined)
        config.inputs[key].value = value

    // Configure defaults
    this.configDefaults(config.inputs)
  }


  configDefaults(ports) {
    for (const [name, config] of Object.entries(ports)) {
      switch (config.kind) {
      case 'control':
        config.value = config.value || config.default || 0
        break

      case 'enum':
        config.value = config.value || config.default || config.choices[0]
        break

      default: continue
      }
    }
  }


  _mapPortParams(pmap, ports, key) {
    for (const [name, config] of Object.entries(ports))
      config.index = pmap.add(`${this.id}.${key}.${name}`, config)
  }


  _unmapPortParams(pmap, ports) {
    for (const config of Object.values(ports)) {
      pmap.del(config.index)
      delete config.index
    }
  }


  mapParameters(pmap) {
    this._mapPortParams(pmap, this.config.inputs, 'input')
    this._mapPortParams(pmap, this.config.state,  'state')
  }


  unmapParameters(pmap) {
    this._unmapPortParams(pmap, this.config.inputs)
    this._unmapPortParams(pmap, this.config.state)
  }


  visitDeps(visit) {
    for (let dep of Object.values(this.deps))
      visit(dep)
  }


  connect(port, comp, srcPort) {
    let portSources = this.sources[port]
    if (portSources[comp.id] == undefined)
      portSources[comp.id] = {}

    portSources[comp.id][srcPort] = comp.outputs[srcPort]
    this.deps[comp.id] = comp
  }


  disconnect(port, id, srcPort) {
    let portSources = this.sources[port]
    if (portSources[id] == undefined) return

    delete portSources[id][srcPort]

    if (!Object.keys(portSources[id]).length) {
      delete portSources[id]
      delete this.deps[id]
    }
  }


  disconnectComp(id) {
    let remove = []

    for (const [port, portSources] of Object.entries(this.sources))
      if (portSources[id])
        for (const srcPort of Object.keys(portSources[id] || {}))
          remove.push([port, id, srcPort])

    for (const [port, id, srcPort] of remove)
      this.disconnect(port, id, srcPort)
  }


  _createBuffer(spec) {
    const buf = new Float32Array(128)
    if (spec.value != undefined) buf.fill(spec.value)
    return buf
  }


  createBuffer(spec) {
    if (spec.kind != 'audio') return this._createBuffer(spec)
      return [this._createBuffer(spec), this._createBuffer(spec)]
  }


  allocateBuffers(spec) {
    let buffers = {}

    for (let [key, config] of Object.entries(spec))
      buffers[key] = this.createBuffer(config)

    return buffers
  }


  handleMIDI(data) {this.comp.handleMIDI(data)}


  update(ctx) {
    if (this.comp.update == undefined) return false
    return this.comp.update(ctx)
  }


  process(ctx) {
    // Sum inputs
    for (let [port, sources] of Object.entries(this.sources)) {
      let inputs = this.inputs[port]
      if (!Array.isArray(inputs)) inputs = [inputs]

      for (let i = 0; i < inputs.length; i++)
        inputs[i].fill(0)

      let nSources = 0
      for (let buffers of Object.values(sources))
        for (let buf of Object.values(buffers)) {
          if (!Array.isArray(buf)) buf = [buf]

          nSources++
          for (let i = 0; i < buf.length && i < inputs.length; i++)
            for (let j = 0; j < buf[i].length; j++)
              inputs[i][j] += buf[i][j]
        }

      // Mix inputs
      if (this.config.inputs[port].kind == 'audio' && 1 < nSources)
        for (let input of inputs)
          for (let i = 0; i < input.length; i++)
            input[i] /= nSources
    }

    // Set input buffer values
    for (let [port, spec] of Object.entries(this.config.inputs))
      if (Number.isFinite(spec.value))
        this.inputs[port].fill(spec.value)

    this.comp.process(this.inputs, this.outputs, ctx)
  }
}


export default AudioComponent