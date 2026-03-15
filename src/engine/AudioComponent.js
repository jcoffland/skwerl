import ComponentRegistry from './ComponentRegistry.js'
import Updater           from './Updater.js'
import MsgType           from './MsgType.js'


const normalizePorts = ports => {
  for (const cfg of Object.values(ports)) {
    if (cfg.min != undefined || cfg.max != undefined ||
        cfg.default != undefined) {
      if (!cfg.type) cfg.type = 'scalar'
      cfg.min     = cfg.min ?? 0
      cfg.max     = cfg.max ?? 1
      cfg.default = cfg.default ?? cfg.min
    }

    if (!cfg.type) cfg.type = 'signal'

    if (!cfg.ui && cfg.type == 'enum') cfg.ui = 'select'
  }
}


const allocBuf = (type, ctx) => {
  const {voices} = ctx

  if (type == 'enum')   return
  if (type == 'scalar') return new Float32Array(voices)

  const buf = new Array(voices)

  for (let vo = 0; vo < voices; vo++)
    if (type == 'signal') buf[vo] = new Float32Array(_BLOCK_)
    else if (type == 'audio') {
      buf[vo] = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++)
        buf[vo][ch] = new Float32Array(_BLOCK_)

    } else throw `Unknown port type ${type}`

  return buf
}


class AudioComponent {
  constructor(id, config, ctx) {
    this.id       = id
    this.inputs   = {}
    this.outputs  = {}
    this.sources  = new Map()
    this.updaters = new Map()

    const klass  = ComponentRegistry[config.type]
    if (!klass) throw new Error(`Unknown component: ${config.type}`)
    this.comp    = new klass(ctx)
    this.config  = AudioComponent.getConfig(config.type)

    const resize = this.config.resize
    if (resize) {
      const {minX, minY, maxX, maxY} = resize
      this.config.width  = Math.max(minX, Math.min(maxX, config.width  || 0))
      this.config.height = Math.max(minY, Math.min(maxY, config.height || 0))
    }

    this.config.x = config.x || 0
    this.config.y = config.y || 0
    this.config.disabled = !!config.disabled

    // Setup input ports
    for (const [port, cfg] of Object.entries(this.config.inputs)) {
      if (cfg.default == undefined && cfg.type != 'enum') {
        cfg.value = cfg.mod = undefined
        continue
      }

      // Copy set value and mod
      cfg.value = config.inputs[port]?.value
      cfg.mod   = config.inputs[port]?.mod

      // Normalize value
      cfg.value = cfg.value ?? cfg.default ?? 0
      if (cfg.min != undefined) {
        if (cfg.value < cfg.min) cfg.value = cfg.min
        if (cfg.max < cfg.value) cfg.value = cfg.max
      }

      if (cfg.type == 'enum') {
        if (cfg.choices.indexOf(cfg.value) == -1)
          cfg.value = cfg.default ?? cfg.choices[0]

      } else if (!isFinite(cfg.value)) cfg.value = 0

      // Precalculate log scale octaves
      if (cfg.scale == 'log')
        cfg._octaves = Math.log2((1 + cfg.max) / (1 + cfg.min))
    }

    // Allocate buffers
    for (const [port, cfg] of Object.entries(this.config.inputs))
      this.inputs[port] = allocBuf(cfg.type, ctx)

    for (const [port, cfg] of Object.entries(this.config.outputs))
      this.outputs[port] = allocBuf(cfg.type, ctx)

    // Updates
    if (this.comp.update) {
      const cb = ctx => this.comp.update(this.config, ctx)
      this.updaters.set('_', new Updater(cb))
    }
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


  get disabled() {return !!this.config.disabled}


  onInputMsg(msg, port, cfg) {
    switch (msg.type) {
    case MsgType.VALUE:
      if (cfg.type == 'enum') cfg.value = cfg.choices[msg.data]
      else cfg.value = msg.data
      break

    case MsgType.PULSE:
      cfg.value  = 1
      cfg._pulse = true
      break

    case MsgType.SUB:
      const cb = ctx => ctx.update(cfg._index, cfg._max)
      this.updaters.set(`in:${port}`, new Updater(cb))
      cfg._subscribed = true
      break

    case MsgType.UNSUB:
      this.updaters.del(`in:${port}`)
      delete cfg._subscribed
      break
    }
  }


  _mapInputParams(msgIdx) {
    for (const [name, cfg] of Object.entries(this.config.inputs)) {
      const key = `in:${this.id}.${name}`
      cfg._index = msgIdx.add(key, msg => this.onInputMsg(msg, name, cfg))

      if (cfg.value != undefined) {
        const key = `mod:${this.id}.${name}`
        cfg._modIndex = msgIdx.add(key, msg => cfg.mod = msg.data)
      }
    }
  }


  _mapStateParams(msgIdx) {
    for (const [name, cfg] of Object.entries(this.config.state))
      cfg._index = msgIdx.add(`state:${this.id}.${name}`)
  }


  _unmapPortParams(msgIdx, ports) {
    for (const cfg of Object.values(ports)) {
      msgIdx.del(cfg._index)
      delete cfg._index

      if (cfg._modIndex != undefined) {
        msgIdx.del(cfg._modIndex)
        delete cfg._modIndex
      }
    }
  }


  mapParameters(msgIdx) {
    this._mapInputParams(msgIdx)
    this._mapStateParams(msgIdx)
    this.config._index = msgIdx.add(`comp:${this.id}`, this.config)
  }


  unmapParameters(msgIdx) {
    this._unmapPortParams(msgIdx, this.config.inputs)
    this._unmapPortParams(msgIdx, this.config.state)
    msgIdx.del(this.config._index)
  }


  visitDeps(visit) {
    for (const src of this.sources.values()) {
      if (this.disabled) {
        const port = this.config.inputs[src.con.dstPort]
        if (!port.bypass) continue
      }

      visit(src.con.srcID)
    }
  }


  setValue(port, key, value) {
    if (port == undefined) this.config[key] = value
    else this.config.inputs[port][key] = value
  }


  connect(port, con) {
    if (!this.inputs[port])
      return console.log(`Input port does not exist ${this.id}.${port}`)

    this.sources.set(port, con)
  }


  disconnect(port)      {this.sources.delete(port)}
  handleMIDI(data, ctx) {this.comp.handleMIDI(data, ctx)}


  process(ins, outs, ctx) {
    for (let updater of this.updaters.values())
      updater.update(ctx)

    this.comp.process(ins, outs, ctx)
  }
}


export default AudioComponent
