// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import ComponentRegistry from './ComponentRegistry.js'
import Updater           from './Updater.js'
import MsgType           from './MsgType.js'
import Patch             from './Patch.js'
import {portType}        from './portType.js'
import {rampTo}          from './portRamp.js'
import {levelOf}         from './level.js'
import {buildConfig, OWNED} from './strips.js'
import TYPES, {widest}   from './portTypes/index.js'


// Port buffers come out of the graph's arena (see Arena.js) so the whole graph's
// audio sits in a few allocations rather than a few thousand.  What shape one
// is belongs to the type (see portTypes/); this is where the arena reaches it.
const allocFn = ctx =>
  n => ctx.arena ? ctx.arena.alloc(n) : new Float32Array(n)


const allocBuf = (type, ctx) => {
  const spec = TYPES[type]
  if (!spec) throw `Unknown port type ${type}`

  return spec.alloc(ctx.voices.length, allocFn(ctx))
}


// An `auto` port's buffer.  Its type is only known once the graph is wired and
// changes when the wiring does, so the same outer array is re-pointed at
// whatever shape the resolved type reads:
//
//   audio   buf[vo] = [L, R]
//   signal  buf[vo] = L
//   scalar  buf[vo] = a number
//   note    buf[vo] = [gate, freq, vel, pres]
//
// Only one is live at a time -- the transfer writes it and the component reads
// it -- so the shapes need not agree with each other, and nothing is
// reallocated when the type moves.  The array's IDENTITY never changes either,
// which is what lets a consumer cache it and the plan alias it across a
// retype.  Dormant memory is cleared on the way in, so a flip to audio cannot
// bring back whatever the right channel held the last time the port was one.
//
// Lanes are allocated as a type first ASKS for them rather than up front at the
// widest shape there is.  A note is twice an audio pair and every auto port in
// the patch would otherwise carry one, where in practice almost none of them
// ever resolve past a signal.  The arena never moves a view (see Arena.js), so
// growing later is as safe as allocating at the start.
class AutoBuffer {
  constructor(ctx) {
    this.alloc = allocFn(ctx)
    this.lanes = Array.from({length: ctx.voices.length}, () => [])
    this.buf   = new Array(ctx.voices.length)
    this.type  = null
  }


  retype(type) {
    if (this.type == type) return false
    this.type = type

    const n = TYPES[type]?.lanes ?? 0

    for (let vo = 0; vo < this.buf.length; vo++) {
      const lanes = this.lanes[vo]
      while (lanes.length < n) lanes.push(this.alloc(_BLOCK_))
      for (const lane of lanes) lane.fill(0)

      // One lane is handed over bare, as a signal reads it; more than one as an
      // array of exactly that many, so a consumer reading `.length` is told the
      // truth about the shape it was given (see audio/VoiceStack.js).
      this.buf[vo] = n == 0 ? 0 : n == 1 ? lanes[0] : lanes.slice(0, n)
    }

    return true
  }
}


class AudioComponent {
  constructor(id, config, ctx) {
    this.id       = id
    this.level    = levelOf(id)  // the compound its own graph was drawn in
    this.inputs   = {}
    this.outputs  = {}
    this.owner    = null   // enclosing compound's config, if any
    this.sources  = new Map()   // per port, one entry per LEVEL (see connect)
    this.bases    = new Map()   // per-port base signals (see connectBase)
    this.baseBufs = new Map()   // ...and the scratch a fold needs (see baseBuf)
    this.updaters = new Map()
    this.pool     = ctx.mono   // until analysis says otherwise
    // Outputs that root a domain of their OWN, where the class has any: port ->
    // pool.  A Lanes lane is one (see engine/VoiceDomains.js, docs/Lanes.md);
    // for every other component this stays null and `poolFor` is `pool`.
    this.pools    = null
    this.width    = 0

    this.klass = ComponentRegistry[config.type]
    if (!this.klass) throw new Error(`Unknown component: ${config.type}`)

    // The persistent data subtree goes in before anything is built from it: a
    // component whose strips are created on demand has a port set that is a
    // function of it, so the ports have to exist before their saved values are
    // read back below (see strips.js)
    this.config = AudioComponent.getConfig(config.type, config.data)

    this.config.disabled = !!config.disabled
    this.config.shared   = !!config.shared

    // Setup input ports
    for (const [port, cfg] of Object.entries(this.config.inputs)) {
      if (cfg.default == undefined && cfg.type != 'enum') {
        cfg.value = cfg.mod = cfg.modMode = undefined
        continue
      }

      // Copy user set keys.  Every one of them, or a rebuild -- which is what a
      // stop and play is -- silently drops what is missing and the port comes
      // back in a mode the UI is not showing.
      for (let key of OWNED)
        cfg[key] = config.inputs?.[port]?.[key]

      // Normalize value.  A port cannot hold a value outside the range it
      // declares -- which is the CLASS's range, and the only one a built
      // component ever carries.  A compound's face may expose one decade of a
      // knob that sweeps four, but that narrowing lives on the face port and a
      // face port is not built here, so a setting from outside the decade on
      // show still means what it says (see portConfig.narrowSpec, facePort).
      cfg.value = cfg.value ?? cfg.default ?? 0

      if (cfg.min != undefined && cfg.value < cfg.min) cfg.value = cfg.min
      if (cfg.max != undefined && cfg.max < cfg.value) cfg.value = cfg.max

      if (cfg.type == 'enum') {
        if (cfg.default == undefined) cfg.default = cfg.choices[0]
        if (cfg.choices.indexOf(cfg.value) == -1) cfg.value = cfg.default

      } else if (isNaN(cfg.value)) cfg.value = 0
    }

    this._build(ctx)
  }


  // Everything whose size is the voice domain's: the port buffers, the DSP
  // node, and the per-voice state inside it.  `ctx.voices` is scoped to this
  // component's own pool exactly as BufferEngine does per block, so a component
  // sizes itself from `ctx.voices.length` the way it always has.
  //
  // `nVoices` is scoped with it, and it is the other number: the NOTES the pool
  // may hold at once, which is half the slots it carries (see VoicePool).  A
  // note source has to tell the two apart -- what it may sound is the notes,
  // and the rest is where their releases ring.
  _build(ctx) {
    const saved = ctx.voices
    const savedN = ctx.nVoices
    ctx.voices   = this.pool.voices
    ctx.nVoices  = this.pool.nVoices
    this.width   = ctx.voices.length

    try {
      // A node that can resize keeps whatever is not per-voice: the Sampler's
      // recording is user data and must survive a domain change.  Everything
      // else is rebuilt, which does cost it its tail -- a delay line is only a
      // tail, and this only happens on an edit that moves it between domains.
      if (this.comp?.setVoices) this.comp.setVoices(ctx)
      else this.comp = new this.klass(ctx)

      // Its own id, for the few components that have something to say to the
      // main thread about themselves -- a Sampler announcing a take (see
      // ctx.take).  Path-keyed inside a compound, which is what the UI and
      // MediaResolve address it by.
      this.comp.cid = this.id

      // A relay's consumers read the producer it stands in front of, so it is
      // never in the plan and nothing ever reads a buffer of its own (see Node)
      if (this.config.passthrough) return

      this.autos = new Map()

      for (const [port, cfg] of Object.entries(this.config.inputs))
        this.inputs[port] = this._alloc(port, cfg, ctx)

      // At the PORT's width, which is the component's for all but a source
      // that roots a domain per output.  `ctx.voices` is what `_alloc` sizes
      // from, so it is scoped per port rather than once for the component.
      for (const [port, cfg] of Object.entries(this.config.outputs)) {
        ctx.voices = this.poolFor(port).voices
        this.outputs[port] = this._alloc(port, cfg, ctx)
      }

      ctx.voices = this.pool.voices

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

    } finally {
      ctx.voices  = saved
      ctx.nVoices = savedN
    }
  }


  // Which pool a PORT runs at: its own where it roots a domain, and the
  // component's otherwise.  Every width question about a port comes through
  // here -- how big its buffer is, and what a wire out of it carries (see
  // BufferEngine, and VoiceDomains.setOf for the other half of the same rule).
  poolFor(port) {return this.pools?.get(port) ?? this.pool}


  // One port's buffer.  An auto port keeps its container so the type can move
  // later without reallocating (see AutoBuffer); everything else is what its
  // declared type asks for.
  _alloc(port, cfg, ctx) {
    if (cfg.type != 'auto') return allocBuf(cfg.type, ctx)

    const auto = new AutoBuffer(ctx)
    auto.retype(portType(cfg))
    this.autos.set(cfg, auto)

    return auto.buf
  }


  // What this component's auto ports resolve to: an input takes the type of
  // what feeds it, an output the widest of the inputs it names.  True when
  // anything moved, so the graph can settle a chain of them (see
  // AudioGraph.resolveTypes).  Nothing is reallocated here -- the resolution is
  // applied to the buffers afterwards, by applyTypes.
  resolveTypes() {
    let moved = false

    const set = (cfg, type) => {
      if (cfg._type == type) return
      cfg._type = type
      moved     = true
    }

    // A bundle only enters an auto port that says it can carry one.  A port
    // that PASSES its input along -- a Voice Stack, a switch -- can; one that
    // does arithmetic on it cannot, and a note wired into a Math is read as the
    // signal it names instead (see engine/portTypes/note.js).
    const settle = (cfg, type) =>
      type == 'note' && !cfg.bundle ? (cfg.auto ?? 'signal') : type

    for (const [port, cfg] of Object.entries(this.config.inputs))
      if (cfg.type == 'auto') {
        // The wire into the port ITSELF, not a knob layered over it: a layer is
        // a position along whatever this port already is (see connect)
        const src = this.sourceAt(port)?.outCfg
        set(cfg, settle(cfg, src ? portType(src) : (cfg.auto ?? 'signal')))
      }

    const ins = Object.keys(this.config.inputs)

    for (const cfg of Object.values(this.config.outputs))
      if (cfg.type == 'auto') {
        // A trailing '*' names every input with that prefix, which is how an
        // output follows a set that GROWS: an Input Select's out is the widest
        // of `in0`, `in1`, ... however many of them there are (see strips.js).
        const from = [cfg.from].flat()
          .flatMap(p => p?.endsWith('*')
            ? ins.filter(n => n.startsWith(p.slice(0, -1))) : [p])
          .map(p => this.config.inputs[p]).filter(Boolean).map(portType)

        set(cfg, settle(cfg,
          from.length ? from.reduce(widest) : (cfg.auto ?? 'signal')))
      }

    return moved
  }


  // Point each auto buffer at the shape its resolved type reads.  Identity is
  // unchanged, so nothing that cached one has to be told.
  applyTypes() {
    for (const [cfg, auto] of this.autos ?? [])
      auto.retype(portType(cfg))
  }


  // Rebuild for the pool analysis put this component in, if that is not the
  // width it already has.  Only the WIDTH costs anything -- nothing else about
  // a domain reaches in here -- and most edits leave every width alone.
  //
  // An OUTPUT's width counts too.  A Lanes is mono itself and its lanes are
  // what carry voices, so its own width never moves and the check above would
  // never fire -- leaving every note output at the mono buffer it was first
  // built with, however wide its pool had become (see poolFor, and
  // VoiceDomains.polyPorts).
  resize(ctx) {
    if (this.width == this.pool.voices.length && !this._portsResized())
      return false

    this._build(ctx)
    return true
  }


  // Whether any port's own pool is no longer the width its buffer was built at
  _portsResized() {
    for (const [port, pool] of this.pools ?? []) {
      const buf = this.outputs[port]
      if (!buf) return true

      // Every port buffer is voices-first, whatever it holds inside: a note is
      // [voice][lane][sample] and audio is [voice][channel][sample], so the
      // first dimension is the voice count either way.  A first cut guessed at
      // a `.gate`/`.voices` shape that no buffer has (Joseph, 2026-09-20).
      if (buf.length != pool.voices.length) return true
    }

    return false
  }


  // The class's own config, normalized -- and, for a component whose strips are
  // created on demand, carrying the strips `data` asks for (see strips.js).
  // Called with the data a project holds when one is built from it, and without
  // for the palette's own template, which is the component before anything.
  static getConfig(type, data) {return buildConfig(type, data)}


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


  // A message for one of this component's input ports.
  //
  // `at` is the index it answers ON, which is this port's own except when the
  // message came in through a compound's FACE: a face control is a port with a
  // mailbox of its own, and `cfg` is then the knob's config rather than this
  // port's (see AudioGraph._faceMsg).  So a subscription can be held by two
  // addresses at once, and each is published to separately.
  onInputMsg(msg, port, cfg, at = cfg._index) {
    const key = `in:${port}@${at}`

    switch (msg.type) {
    case MsgType.VALUE:
      if (cfg.type == 'enum') cfg.value = cfg.choices[msg.data]
      else rampTo(cfg, msg.data, msg.aux)
      break

    case MsgType.PULSE:
      cfg.value  = 1
      cfg._pulse = true
      break

    case MsgType.SUB:
      // Nothing until a transfer has filled the per-voice buffer.  The
      // alternative is sending a bare `undefined`, which arrives as a NaN the
      // UI would then have to tell apart from a port with no sounding voice.
      this.updaters.set(key, new Updater(
        ctx => {if (cfg._actual) ctx.update(at, cfg._actual)}, cfg))
      cfg._subscribed = true
      break

    case MsgType.UNSUB:
      this.updaters.delete(key)

      // ...but only when nothing else publishes through this CONFIG.  An
      // aliased face port and the knob inside a compound are two addresses on
      // one object; a face knob layered over that leaf is a second object on
      // the same port, and unsubscribing one must not leave the other publishing
      // for ever (see AudioGraph._backing).
      if (![...this.updaters.values()].some(u => u.cfg === cfg))
        delete cfg._subscribed
      break
    }
  }


  _mapInput(msgIdx, name, cfg) {
    cfg._index =
      msgIdx.add(`in:${this.id}.${name}`, msg => this.onInputMsg(msg, name, cfg))

    if (cfg.value != undefined)
      cfg._modIndex =
        msgIdx.add(`mod:${this.id}.${name}`, msg => cfg.mod = msg.data)
  }


  _mapInputParams(msgIdx) {
    for (const [name, cfg] of Object.entries(this.config.inputs))
      this._mapInput(msgIdx, name, cfg)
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
    for (const [port, srcs] of this.sources)
      for (const src of srcs) {
        // A LAYER over the port is as much a dependency as the wire into it:
        // what produces it has to have run before this component reads it, and
        // it has to be in the plan at all -- one that reaches no sink any other
        // way was pruned, and its buffer sat at zero.
        //
        // Not gated on `disabled`, which the wire is: a bypassed port takes
        // nothing from either, and a layer still being produced costs one
        // component nobody reads.
        if (this.disabled && src.level == this.level &&
          !this.config.inputs[port].bypass) continue

        // The port comes with it: a dependency the walk has to come back on is
        // a wire somebody drew, and naming the component alone does not say
        // which one (see BufferEngine.implicitBreaks).
        visit(src.con.srcID, port)
      }

    for (const [port, src] of this.bases) visit(src.con.srcID, port)
  }


  setValue(port, key, value) {
    if (port == undefined) this.config[key] = value
    else this.config.inputs[port][key] = value
  }


  // An edit may move the PORT SET, not just the data: a strip created on demand
  // brings its ports with it and takes them away again (see strips.js).  What
  // the patch added is allocated here and what it removed is dropped; the
  // caller re-analyzes when either happened, since the plan and the voice
  // domains are both decided from the port set.
  //
  // Answers the input and state ports that came and went, which are the ones
  // the UI addresses by message index -- the graph owns that map, not this.
  onEdit(patch, ctx) {
    const was = {inputs: {...this.config.inputs}, state: {...this.config.state}}
    const out = {...this.config.outputs}

    Patch.apply(this.config, patch)

    const moved = ctx && this._syncPorts(was, out, ctx)
    this.comp.onEdit?.(this.config)

    return moved
  }


  // Bring the buffers into line with the ports the config now has.  A port that
  // is gone gives up its buffer and whatever was feeding it; the arena keeps the
  // memory, exactly as it does for a deleted component -- nothing is freed
  // before the graph is rebuilt (see Arena).
  _syncPorts(was, outWas, ctx) {
    const added = [], removed = []
    const saved = ctx.voices
    ctx.voices  = this.pool.voices

    try {
      for (const [port, cfg] of Object.entries(this.config.inputs))
        if (!was.inputs[port]) {
          this.owned[port] = this.inputs[port] = this._alloc(port, cfg, ctx)
          added.push(port)
        }

      for (const [port, cfg] of Object.entries(this.config.outputs))
        if (!outWas[port]) {
          ctx.voices = this.poolFor(port).voices
          this.outputs[port] = this._alloc(port, cfg, ctx)
          ctx.voices = this.pool.voices
        }

      for (const [port, cfg] of Object.entries(was.inputs))
        if (!this.config.inputs[port]) {
          delete this.inputs[port]
          delete this.owned[port]
          this.sources.delete(port)
          this.baseBufs.delete(port)
          this.updaters.delete(`in:${port}`)
          this.autos?.delete(cfg)
          removed.push(port)
        }

      for (const [port, cfg] of Object.entries(outWas))
        if (!this.config.outputs[port]) {
          delete this.outputs[port]
          this.autos?.delete(cfg)
        }

      for (const port of Object.keys(this.config.state))
        if (!was.state[port]) added.push(port)

      for (const port of Object.keys(was.state))
        if (!this.config.state[port]) removed.push(port)

    } finally {ctx.voices = saved}

    return added.length || removed.length ? {added, removed, was} : null
  }


  // One port's message index, for a port that arrived or left after the
  // component was mapped.  Which side it is on is read from the config, so a
  // caller with a name is enough.
  mapPort(msgIdx, port) {
    const cfg = this.config.inputs[port]
    if (cfg) return this._mapInput(msgIdx, port, cfg)

    const state = this.config.state[port]
    if (state) state._index = msgIdx.add(`state:${this.id}.${port}`)
  }


  unmapPort(msgIdx, port, was) {
    const cfg = was.inputs[port] ?? was.state[port]
    if (cfg) this._unmapPortParams(msgIdx, {[port]: cfg})
  }


  onNote(v) {this.comp.onNote?.(v)}


  // A port takes one source PER LEVEL: the wire its own graph drew, and -- for
  // a leaf behind a compound's face -- the wire drawn onto the knob outside it.
  // The second is a LAYER over the first rather than a replacement for it: it
  // moves the knob, and the leaf's own modulation goes on departing from
  // wherever that leaves it (see BufferEngine._fold, level.js).
  //
  // Outermost first, which is the order they compose in -- a level is always a
  // prefix of the one inside it, so the shortest is the outermost.
  //
  // Within a level it REPLACES.  `connect` is called repeatedly for the same
  // port during a load and a rewire with no matching `disconnect`, and a second
  // wire into an input replaces the first everywhere a patch is drawn.
  //
  // Whether the port EXISTS is a question for the config: an enum has no buffer
  // to test, and a relay has none at all (see Node).  Testing the buffer meant
  // nothing could be wired into an enum input -- the UI drew the wire and the
  // engine quietly dropped it.
  connect(port, src) {
    if (!this.config.inputs[port])
      return console.log(`Input port does not exist ${this.id}.${port}`)

    src.level ??= this.level

    const at = this.sources.get(port)
    if (!at) return void this.sources.set(port, [src])

    const i = at.findIndex(s => s.level == src.level)
    if (i < 0) at.push(src)
    else at[i] = src

    at.sort((a, b) => a.level.length - b.level.length)
  }


  disconnect(port, level = this.level) {
    const at = this.sources.get(port)
    const i  = at ? at.findIndex(s => s.level == level) : -1
    if (i < 0) return

    at.splice(i, 1)
    if (!at.length) this.sources.delete(port)
  }


  // What drives this port at ONE level -- the only question anything asks of a
  // port, so the separation cannot rot into "all of what drives it".  The
  // component's own level by default, which is the wire into the port itself.
  sourceAt(port, level = this.level) {
    return this.sources.get(port)?.find(s => s.level == level)
  }


  // ...and the levels OUTSIDE it, outermost first: the knobs in front of the
  // port, each one the base of the one beneath it.  Null where there are none,
  // which is every port that is not a compound's face knob driven from outside.
  layers(port) {
    const at = this.sources.get(port)
    if (!at) return null

    const n = at.length - (at[at.length - 1].level == this.level ? 1 : 0)
    return n ? at.slice(0, n) : null
  }


  // Is `spec` one of them?  Asked of a face port's own config, which is what a
  // layer carries -- so a knob that is layered is one whose position the DSP
  // takes from the layer rather than from the leaf it was written onto (see
  // AudioGraph._seedFace).
  layered(port, spec) {
    return !!this.sources.get(port)?.some(s => s.spec === spec)
  }


  // Scratch for a port whose base is folded from the layers over it (see
  // BufferEngine._fold).  Kept here rather than taken from the arena: the plan
  // is rebuilt on every shape change and the arena never gives memory back, so
  // one taken per compile would grow it on every edit.
  baseBuf(port) {
    let buf = this.baseBufs.get(port)

    if (!buf || buf.length != this.pool.voices.length)
      this.baseBufs.set(port,
        buf = allocBuf('signal', {voices: this.pool.voices}))

    return buf
  }


  // A port's BASE, which is where its modulation departs from -- the knob
  // position, as a signal instead of a number.
  //
  // In POSITION, 0..1 along the port's own travel, not in the port's units.
  // That is the space modulation is applied in everywhere else (see `_span`,
  // ui/modSpan.js), so a base in units would have to be run back through the
  // port's curve every sample to be usable.
  //
  // Separate from `sources` because it is not a source: it is not on any level
  // and it is already a position rather than a value, so nothing composes with
  // it.  A compound's face port is NOT this -- that is a knob, and a knob is a
  // layer (see connect, docs/Port_Metadata.md).
  //
  // A SIGNAL, refused otherwise.  A scalar source is one number a block and an
  // audio one is per channel; either would have to be reshaped every block to
  // be read per sample, and a position that moves is the whole point of this.
  // Whatever produces a base is machinery rather than a patch, so this is a bug
  // and not a user's mistake.
  connectBase(port, con) {
    if (!this.config.inputs[port])
      return console.log(`Input port does not exist ${this.id}.${port}`)

    if (portType(con?.outCfg) != 'signal')
      return console.log(`Base for ${this.id}.${port} is not a signal`)

    this.bases.set(port, con)
  }


  disconnectBase(port) {this.bases.delete(port)}
  onMIDI(data, ctx) {this.comp.onMIDI(data, ctx)}


  // `ctx.voices`/`ctx.nVoices` are the COMPONENT's, scoped by the plan before
  // this runs.  `ctx.pools` is the other thing a source with a domain per
  // output needs: the pool behind each of those ports, so it can allocate a
  // voice for a note on the lane the note belongs to (see VoiceDomains, and
  // docs/Lanes.md).  Null for every component that has none, which is all but
  // one -- a DSP that never asks never sees it.
  process(ins, outs, ctx) {
    for (let updater of this.updaters.values())
      updater.update(ctx)

    const saved = ctx.pools
    ctx.pools   = this.pools

    try {this.comp.process(ins, outs, ctx)}
    finally {ctx.pools = saved}
  }
}


export default AudioComponent
