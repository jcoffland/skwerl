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


// Port buffers come out of the graph's arena (see Arena.js) so the whole graph's
// audio sits in a few allocations rather than a few thousand.  The shape handed
// back is unchanged: [voice][channel] of Float32Array for audio, [voice] for a
// signal, one Float32Array across voices for a scalar.
const allocBuf = (type, ctx) => {
  const voices = ctx.voices.length
  const alloc  = n => ctx.arena ? ctx.arena.alloc(n) : new Float32Array(n)

  if (type == 'enum')   return
  if (type == 'scalar') return alloc(voices)

  const buf = new Array(voices)

  for (let vo = 0; vo < voices; vo++)
    if (type == 'signal') buf[vo] = alloc(_BLOCK_)
    else if (type == 'audio') {
      buf[vo] = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++)
        buf[vo][ch] = alloc(_BLOCK_)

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
    this.pool     = ctx.mono   // until analysis says otherwise
    this.width    = 0

    this.klass = ComponentRegistry[config.type]
    if (!this.klass) throw new Error(`Unknown component: ${config.type}`)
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
    this.config.shared   = !!config.shared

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

    // Restore the persistent data subtree before the node is built from it
    if (config.data != undefined) this.config.data = config.data

    this._build(ctx)
  }


  // Everything whose size is the voice domain's: the port buffers, the DSP
  // node, and the per-voice state inside it.  `ctx.voices` is scoped to this
  // component's own pool exactly as BufferEngine does per block, so a component
  // sizes itself from `ctx.voices.length` the way it always has.
  _build(ctx) {
    const saved = ctx.voices
    ctx.voices  = this.pool.voices
    this.width  = ctx.voices.length

    try {
      // A node that can resize keeps whatever is not per-voice: the Sampler's
      // recording is user data and must survive a domain change.  Everything
      // else is rebuilt, which does cost it its tail -- a delay line is only a
      // tail, and this only happens on an edit that moves it between domains.
      if (this.comp?.setVoices) this.comp.setVoices(ctx)
      else this.comp = new this.klass(ctx)

      for (const [port, cfg] of Object.entries(this.config.inputs))
        this.inputs[port] = allocBuf(cfg.type, ctx)

      for (const [port, cfg] of Object.entries(this.config.outputs))
        this.outputs[port] = allocBuf(cfg.type, ctx)

      // The buffers this component owns.  A plan may point an input at an
      // upstream output instead of copying into it (BufferEngine._transfer),
      // which overwrites the entry -- so keep the original to put back, or a
      // later compile would fill someone else's output buffer.
      this.owned = {...this.inputs}

      // Updates
      if (this.comp.update) {
        const cb = ctx => this.comp.update(this.config, ctx)
        this.updaters.set('_', new Updater(cb))
      }

      // Derived state, rebuilt from the persistent subtree
      this.comp.onEdit?.(this.config)

    } finally {ctx.voices = saved}
  }


  // Rebuild for the pool analysis put this component in, if that is not the
  // width it already has.  Only the WIDTH costs anything -- nothing else about
  // a domain reaches in here -- and most edits leave every width alone.
  resize(ctx) {
    if (this.width == this.pool.voices.length) return false

    this._build(ctx)
    return true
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

    // Normalize inputs
    let index = 0
    const normPortUI = (name, ui, type, input) => {
      if (!ui || ui.ui == 'port') {
        const defUI = defaultPortUI(type, name, index++, input)
        if (ui) Object.assign(ui, {...defUI, ...ui})
        else config.ui.push(defUI)
      }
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
      // `port: false` is a value-only input: set on the face, never wired
      if (cfg.port ?? true) normPortUI(port, inputUI.get(port), cfg.type, true)
    }

    // Normalize outputs
    index = 0
    for (const [port, cfg] of Object.entries(config.outputs)) {
      if (!cfg.type) cfg.type = 'signal'
      normPortUI(port, outputUI.get(port), cfg.type, false)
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


  // Pinned mono: this component does not inherit voices from what it feeds.
  // One shared wobble across the whole chord rather than a different one per
  // note.  Carried by an enclosing compound the same way `disabled` is, so a
  // library Random LFO can be pinned without opening it.
  get shared() {
    if (this.config.shared) return true

    for (let o = this.owner; o; o = o._owner)
      if (o.shared) return true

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
      // Nothing until a transfer has filled the per-voice buffer.  The
      // alternative is sending a bare `undefined`, which arrives as a NaN the
      // UI would then have to tell apart from a port with no sounding voice.
      const cb = ctx => {if (cfg._actual) ctx.update(cfg._index, cfg._actual)}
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
