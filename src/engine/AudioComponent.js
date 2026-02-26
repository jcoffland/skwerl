import ComponentRegistry from './ComponentRegistry.js'

const BLOCK = 128


const normalizePorts = ports => {
  for (const cfg of Object.values(ports))
    if (!cfg.type) {
      if (cfg.min != undefined || cfg.max != undefined ||
        cfg.default != undefined) cfg.type = 'scalar'
      else cfg.type = 'signal'
    }
}


const allocBuf = (type, ctx) => {
  const {voices, channels} = ctx

  if (type == 'enum')   return
  if (type == 'scalar') return new Float32Array(voices)

  let buf = new Array(voices)

  for (let vo = 0; vo < voices; vo++)
    if (type == 'signal') buf[vo] = new Float32Array(BLOCK)
    else if (type == 'audio') {
      buf[vo] = new Array(channels)

      for (let ch = 0; ch < channels; ch++)
        buf[vo][ch] = new Float32Array(BLOCK)

    } else throw `Unknown port type ${type}`

  return buf
}


class AudioComponent {
  constructor(id, config, ctx) {
    this.id      = id
    this.inputs  = {}
    this.outputs = {}
    this.sources = new Map()

    const klass  = ComponentRegistry[config.type]
    if (!klass) throw new Error(`Unknown component: ${config.type}`)
    this.comp    = new klass(ctx)
    this.config  = AudioComponent.getConfig(config.type)

    this.config.x = config.x || 0
    this.config.y = config.y || 0

    // Copy config values
    for (const [port, cfg] of Object.entries(this.config.inputs))
      cfg.value = config.inputs[port]?.value

    // Allocate buffers
    for (const [port, cfg] of Object.entries(this.config.inputs))
      this.inputs[port] = allocBuf(cfg.type, ctx)

    for (const [port, cfg] of Object.entries(this.config.outputs))
      this.outputs[port] = allocBuf(cfg.type, ctx)
  }


  static getConfig(type) {
    const config   = ComponentRegistry[type].config
    config.type    = type
    config.x       = 0
    config.y       = 0
    config.width   = config.width   || 3
    config.height  = config.height  || 2
    config.inputs  = config.inputs  || {}
    config.outputs = config.outputs || {}
    config.state   = config.state   || {}

    normalizePorts(config.inputs)
    normalizePorts(config.outputs)

    return config
  }


  _mapPortParams(pmap, ports, key) {
    for (const [name, cfg] of Object.entries(ports))
      cfg.index = pmap.add(`${this.id}.${key}.${name}`, cfg)
  }


  _unmapPortParams(pmap, ports) {
    for (const cfg of Object.values(ports)) {
      pmap.del(cfg.index)
      delete cfg.index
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
    for (const src of this.sources.values())
      visit(src.con.srcID)
  }


  connect(port, con) {
    if (!this.inputs[port])
      return console.log(`Input port does not exist ${this.id}.${port}`)

    this.sources.set(port, con)
  }


  disconnect(port)        {this.sources.delete(port)}
  handleMIDI(data, ctx)   {this.comp.handleMIDI(data, ctx)}
  update(ctx)             {this.comp.update(this.config, ctx)}
  process(ins, outs, ctx) {this.comp.process(ins, outs, ctx)}
}


export default AudioComponent
