import ComponentRegistry from './ComponentRegistry.js'


const firstValid = (...args) => {
  for (let v of args)
    if (v !== undefined) return v
}


const mergeObjs = (dst, src) => {
  for (const [key, value] of Object.entries(src))
    if (dst[key] == undefined) dst[key] = value
}


const configPort = (classPort = {}, port = {}) => {
  // Prioritize the setting from the AudioComponent for some keys but from
  // the config for others
  for (const key of new Set([...Object.keys(classPort), ...Object.keys(port)]))
    if (['kind', 'type', 'choices'].indexOf(key) != -1)
      classPort[key] = classPort[key]
    else classPort[key] = firstValid(port[key], classPort[key])
}


const configPorts = (classConfig = {}, config = {}) => {
  // Copy only those ports defined by the AudioComponent class
  for (const port of Object.keys(classConfig))
    configPort(classConfig[port], config[port])

  return classConfig
}


class AudioComponent {
  constructor(id, config) {
    this.id     = id
    this.config = config
    this.deps   = {}

    // Instantiate component
    const klass = ComponentRegistry[config.type]
    if (!klass) throw new Error(`Unknown component: ${config.type}`)
    this.comp = new klass()

    // Default from class config
    const classConfig = this.comp.config
    mergeObjs(config, classConfig)

    // Config defaults
    config.x       = config.x       || 0
    config.y       = config.y       || 0
    config.width   = config.width   || 3
    config.height  = config.height  || 2
    config.inputs  = configPorts(classConfig.inputs,  config.inputs)
    config.outputs = configPorts(classConfig.outputs, config.outputs)
    config.state   = configPorts(classConfig.state,   config.state)

    if (config.width  < classConfig.width)  config.width  = classConfig.width
    if (config.height < classConfig.height) config.height = classConfig.height

    // Allocate buffers
    this.inputs  = this.allocateBuffers(config.inputs)
    this.outputs = this.allocateBuffers(config.outputs)
    this.sources = Object.fromEntries(
      Object.keys(config.inputs).map(key => [key, {}]))

    // Configure defaults
    this.configDefaults(config.inputs)
  }


  configDefaults(ports) {
    for (const [name, config] of Object.entries(ports)) {
      switch (config.kind) {
      case 'control':
        config.value = firstValid(config.value, config.default, 0)
        break

      case 'enum':
        config.value =
          firstValid(config.value, config.default, config.choices[0])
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
    if (portSources == undefined) {
      console.log(`Port does not exist ${this.id}.${port}`)
      return
    }
    if (portSources[comp.id] == undefined)
      portSources[comp.id] = {}

    portSources[comp.id][srcPort] = comp.outputs[srcPort]
    this.deps[comp.id] = comp
  }


  disconnect(port, id, srcPort) {
    let portSources = this.sources[port]
    if (!portSources || !portSources[id]) return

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
    switch (spec.kind) {
    case 'audio': return [this._createBuffer(spec), this._createBuffer(spec)]
    case 'enum': return spec.value || spec.default
    default: return this._createBuffer(spec)
    }
  }


  allocateBuffers(spec) {
    let buffers = {}

    for (let [key, config] of Object.entries(spec))
      buffers[key] = this.createBuffer(config)

    return buffers
  }


  handleMIDI(data) {this.comp.handleMIDI(data)}


  update(ctx) {this.comp.update(this.config, ctx)}


  process(ctx) {
    // Sum inputs
    for (let [port, sources] of Object.entries(this.sources)) {
      let config = this.config.inputs[port]
      let inputs = this.inputs[port]

      // Special case for enum input
      // TODO handle incoming connections
      if (config.kind == 'enum') {
        this.inputs[port] = config.value
        continue
      }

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
      if (config.kind == 'audio' && 1 < nSources)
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