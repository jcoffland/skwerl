import ComponentRegistry from './ComponentRegistry.js'
import Updater           from './Updater.js'
import MsgType           from './MsgType.js'
import Patch             from './Patch.js'


const defaultPortColor = type => {
  switch (type) {
  case 'audio':   return '#4ade80'
  case 'control': return '#fbbf24'
  case 'phase':   return '#f87171'
  case 'gate':    return '#a78bfa'
  default:        return '#888'
  }
}


const defaultPortUI = (type, name, index, input) => {
  return {
    [input ? 'input' : 'output']: name,
    ui:    'port',
    color: defaultPortColor(type),
    units: 'px',
    w:     8,
    h:     8,
    t:     index * 16 + 5,
    [input ? 'l' : 'r']: -10,
  }
}


const allocBuf = (type, ctx) => {
  const voices = ctx.voices.length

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
    this.owner    = null   // enclosing compound's config, if any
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

      // Copy user set keys
      for (let key of ['value', 'mod', 'midi'])
        cfg[key] = config.inputs[port]?.[key]

      // Normalize value
      cfg.value = cfg.value ?? cfg.default ?? 0
      if (cfg.min != undefined && cfg.value < cfg.min) cfg.value = cfg.min
      if (cfg.max != undefined && cfg.max < cfg.value) cfg.value = cfg.max

      if (cfg.type == 'enum') {
        if (cfg.default == undefined) cfg.default = cfg.choices[0]
        if (cfg.choices.indexOf(cfg.value) == -1) cfg.value = cfg.default

      } else if (isNaN(cfg.value)) cfg.value = 0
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

    // Restore persistent data subtree, then build initial derived state
    if (config.data != undefined) this.config.data = config.data
    this.comp.onEdit?.(this.config)
  }


  static getConfig(type) {
    const config   = ComponentRegistry[type].config
    config.type    = type
    config.cat     = config.cat ?? 'utility'
    config.x       = 0
    config.y       = 0
    config.width   = config.width   || 3
    config.height  = config.height  || 2
    config.inputs  = config.inputs  || {}
    config.outputs = config.outputs || {}
    config.state   = config.state   || {}
    config.ui      = config.ui      || []

    // Find port UIs
    const inputUI  = new Map
    const outputUI = new Map
    for (const ui of config.ui)
      if (ui.input) inputUI.set(ui.input, ui)
      else if (ui.output) outputUI.set(ui.output, ui)

    // Port groups: a `ui:'group'` entry shows several ports as one dot and one
    // wire.  Members get no dot of their own; the group takes the slot of its
    // first member.
    const memberGroup = new Map()
    for (const ui of config.ui)
      if (ui.ui == 'group') {
        ui.color ??= '#c084fc'
        for (const p of ui.ports)
          memberGroup.set((ui.output ? 'out:' : 'in:') + p, ui)
      }

    // Normalize inputs
    let index = 0
    const normPortUI = (name, ui, type, input) => {
      if (!ui || ui.ui == 'port') {
        const defUI = defaultPortUI(type, name, index++, input)
        if (ui) Object.assign(ui, {...defUI, ...ui})
        else config.ui.push(defUI)
      }
    }

    const placeGroup = (g, type, input) => {
      if (g._placed) return
      g._placed = true
      const defUI = defaultPortUI(type, input ? g.input : g.output, index++,
        input)
      Object.assign(g, {...defUI, ...g, ui: 'group'})
    }

    for (const [port, cfg] of Object.entries(config.inputs)) {
      if (cfg.min != undefined || cfg.max != undefined ||
          cfg.default != undefined || cfg.type == 'scalar') {
        if (!cfg.type) cfg.type = 'scalar'
        cfg.min     = cfg.min ?? 0
        cfg.max     = cfg.max ?? 1
        cfg.default = cfg.default ?? cfg.min
        cfg.value   = cfg.default
      }

      if (!cfg.type) cfg.type = 'signal'
      const g = memberGroup.get('in:' + port)
      if (g) placeGroup(g, cfg.type, true)
      else normPortUI(port, inputUI.get(port), cfg.type, true)
    }

    // Normalize outputs
    index = 0
    for (const [port, cfg] of Object.entries(config.outputs)) {
      if (!cfg.type) cfg.type = 'signal'
      const g = memberGroup.get('out:' + port)
      if (g) placeGroup(g, cfg.type, false)
      else normPortUI(port, outputUI.get(port), cfg.type, false)
    }

    return config
  }


  // Disabled directly, or by an enclosing compound.  A compound has no DSP
  // node of its own, so its leaves carry the flag for it (see _addCompound).
  get disabled() {
    if (this.config.disabled) return true

    for (let o = this.owner; o; o = o._owner)
      if (o.disabled) return true

    return false
  }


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
      const cb = ctx => ctx.update(cfg._index, cfg._actual)
      this.updaters.set(`in:${port}`, new Updater(cb))
      cfg._subscribed = true
      break

    case MsgType.UNSUB:
      this.updaters.delete(`in:${port}`)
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


  onEdit(patch) {
    Patch.apply(this.config, patch)
    this.comp.onEdit?.(this.config)
  }


  onNote(v) {this.comp.onNote?.(v)}


  connect(port, con) {
    if (!this.inputs[port])
      return console.log(`Input port does not exist ${this.id}.${port}`)

    this.sources.set(port, con)
  }


  disconnect(port)  {this.sources.delete(port)}
  onMIDI(data, ctx) {this.comp.onMIDI(data, ctx)}


  process(ins, outs, ctx) {
    for (let updater of this.updaters.values())
      updater.update(ctx)

    this.comp.process(ins, outs, ctx)
  }
}


export default AudioComponent
