import LogScaler    from './LogScaler.js'
import LinearScaler from './LinearScaler.js'
import {curve, posOf, isLinear} from './portCurve.js'
import {voiceMap}   from './VoicePool.js'


// An unrecognized scale silently maps linearly, which sounds plausible and is
// wrong -- how `ratio` went unnoticed.  Warn once per name; this only runs when
// a port's config changes, never per block.
const warned = new Set()
const warnScale = scale => {
  if (warned.has(scale)) return
  warned.add(scale)
  console.warn(`Audio: unknown port scale '${scale}', treating as linear`)
}


export default class BufferEngine {
  constructor(ctx) {
    this.voices = ctx.voices
    this.log    = new LogScaler
    this.lin    = new LinearScaler
    this.plan   = null    // built on demand; see invalidate()
  }


  // The graph's shape changed, so the plan no longer describes it.  Deferred
  // rather than rebuilt here: one edit is often several commands (deleting a
  // component takes its connections with it), and this way they cost one
  // compile between them, on the block that needs it.
  invalidate() {this.plan = null}


  // Lower the graph to a flat, ordered list of steps.  Everything that follows
  // from the shape alone -- the order, which buffer feeds which port, the
  // transfer each connection needs -- is settled here once, instead of being
  // re-derived 375 times a second.  A knob move or a data edit changes none of
  // it, so neither invalidates the plan.
  compile(sinks, components, ctx) {
    this.components = components
    const visited   = new Set()
    const steps     = []

    // Put every aliased input back before deciding again: the previous plan may
    // have pointed one at an upstream output, and this one may not.
    for (const comp of components.values()) Object.assign(comp.inputs, comp.owned)

    const visit = comp => {
      if (!comp || visited.has(comp.id)) return
      visited.add(comp.id)
      comp.visitDeps(dep => visit(components.get(dep)))
      steps.push(this._step(comp, ctx))
    }

    for (const comp of sinks)
      if (!comp.disabled) visit(comp)

    return this.plan = steps
  }


  // sinks/components are passed rather than held, so an array replaced upstream
  // (onDelComponent rebuilds `sinks`) can never leave a stale reference here.
  process(sinks, components, ctx) {
    const plan = this.plan ?? this.compile(sinks, components, ctx)
    for (let i = 0; i < plan.length; i++) plan[i](ctx)
  }


  // One component's work with its ports already resolved.  The closure holds no
  // decision that the graph could have made for it.
  _step(comp, ctx) {
    const ins      = comp.inputs
    const outs     = comp.outputs
    const cfg      = comp.config
    const pool     = comp.pool || ctx.mono
    const disabled = comp.disabled
    const xfers    = []

    // A disabled component's outputs hold their own port values -- except where
    // an input bypasses into one, which the transfers below overwrite.
    const fills = disabled
      ? Object.keys(outs).map(p => [outs[p], cfg.outputs[p]]) : []

    for (const port of Object.keys(ins)) {
      let dst    = ins[port]
      let dstCfg = cfg.inputs[port]

      if (disabled) {
        if (!dstCfg.bypass) continue
        dst    = outs[dstCfg.bypass]
        dstCfg = cfg.outputs[dstCfg.bypass]
      }

      const xfer = this._transfer(comp, port, dst, dstCfg, pool, !disabled)
      if (xfer) xfers.push(xfer)
    }

    return ctx => {
      // Scope processing to this component's voice domain
      this.voices   = pool.voices
      ctx.voices    = pool.voices
      ctx.voicesOut = pool.voicesOut
      // `current`, not `lastVoice`: a stacked pool has no allocation of its own
      // and follows its parent's (see VoicePool.current)
      ctx.lastVoice = pool.current
      ctx.nVoices   = pool.nVoices
      ctx.stack     = pool.stack   // 1 unless a Voice Stack widened this domain

      for (let i = 0; i < fills.length; i++)
        this._fill(fills[i][0], fills[i][1])

      for (let i = 0; i < xfers.length; i++) xfers[i]()

      // No write-back: `lastVoice` is the pool's own record of what it
      // allocated, and no component sets ctx.lastVoice -- copying it out again
      // was a round trip, and for a stacked pool it would overwrite a value
      // that is derived rather than owned.
      if (!disabled) comp.process(ins, outs, ctx)

      if (ctx.debug) this._check(comp, disabled)
    }
  }


  // What one input port does each block.  Null when there is nothing left to do
  // once the shape is known.
  _transfer(comp, port, dst, dstCfg, pool, canAlias) {
    const ins = comp.inputs
    const {con, outBuf: src, outCfg: srcCfg} = comp.sources.get(port) || {}

    const srcType = srcCfg?.type
    const srcComp = con && this.components.get(con.srcID)

    // Where each of this component's voices reads from in the source's.  Null
    // means the same index -- one pool, so the buffers line up and an audio
    // input can simply BE the source's.  See VoicePool.voiceMap.
    const map = srcComp ? voiceMap(srcComp.pool, pool) : null

    // A pulse is cleared the block after it arrives, whatever the port does
    const pulse = () => {
      if (dstCfg._pulse) {
        dstCfg._pulse = false
        dstCfg.value  = 0
      }
    }

    // An enum is not a buffer: it is resolved into ins[port] as a plain value
    if (dstCfg.type == 'enum') {
      const tmp = {connected: con != null}

      return () => {
        this._acc(tmp, dstCfg, src, srcType, map)
        ins[port] = tmp.value
        pulse()
      }
    }

    // Whether a port is wired is a fact about the graph, not about this block
    dst.connected = con != null

    // Same shape, one voice domain, no curve to apply: the destination can
    // simply BE the source's buffer.  No component writes to an input (checked
    // across src/audio), so there is nothing a copy would protect.
    //
    // Not when disabled: there the target is the bypass OUTPUT, which downstream
    // components already hold by reference, so it has to be written into.
    if (canAlias && src && !map &&
        srcType == 'audio' && dstCfg.type == 'audio') {
      ins[port]     = src
      src.connected = true
      return pulse
    }

    // Which accumulate this port needs follows from the two port types, so pick
    // it here rather than dispatching on type strings every block.
    if (!src) return () => {this._fill(dst, dstCfg); pulse()}

    if (dstCfg.type == 'audio')
      return () => {this._accAudio(dst, src, srcType, map); pulse()}

    if (dstCfg.type == 'signal')
      return () => {
        this._accSignal(dst, src, srcType, dstCfg, map)
        pulse()
      }

    return () => {
      this._accScalar(dst, src, srcType, dstCfg, map)
      pulse()
    }
  }


  // Debug only, and off by default.  Checks every port rather than interleaving
  // with the transfers, so a bad input reports after all of them rather than at
  // the first -- the same faults, in a different order.
  _check(comp, disabled) {
    // A disabled component's inputs are never transferred into: the plan writes
    // its OUTPUTS instead, from each port's own value or through a bypass.  So
    // those are what there is to check, and its inputs still hold whatever they
    // held -- for an enum, nothing at all, since the value the transfer would
    // have resolved is the whole of it.
    if (!disabled)
      for (const port in comp.inputs)
        this._checkBuffer(comp.id, port, 'input', comp.config.inputs[port],
          comp.inputs[port])

    for (const port in comp.outputs)
      this._checkBuffer(comp.id, port, 'output', comp.config.outputs[port],
        comp.outputs[port])
  }


  _isBadBuffer(cfg, buf) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue

      switch (cfg.type) {
      case 'enum': return typeof buf != 'string'

      case 'scalar':
        if (isNaN(buf[vo])) return true
        break

      case 'signal':
        if (isNaN(buf?.[vo][0])) return true
        break

      case 'audio':
        for (let ch = 0; ch < _CHS_; ch++)
          if (isNaN(buf?.[vo]?.[ch]?.[0])) return true
        break

      default: return true
      }
    }

    return false
  }


  _checkBuffer(id, port, type, cfg, buf) {
    if (this._isBadBuffer(cfg, buf)) {
      console.debug(id, port, {cfg, buf})
      throw TypeError(`Bad ${type} buffer`)
    }
  }


  _fill(buf, cfg) {
    const val = cfg.value ?? cfg.default ?? 0

    if (cfg.type == 'enum') buf.value = val ?? cfg.default
    else
      for (let vo = 0; vo < this.voices.length; vo++) {
        if (!this.voices[vo].active) continue

        if (cfg.type == 'audio')
          for (let ch = 0; ch < _CHS_; ch++)
            buf[vo][ch].fill(val)

        else if (cfg.type == 'signal') buf[vo].fill(val)
        else buf[vo] = val
      }

    if (cfg._subscribed) cfg._actual = val
  }


  _acc(dst, cfg, src, srcType, map) {
    if (!src) return this._fill(dst, cfg)

    if      (cfg.type == 'enum')   this._accEnum  (dst, src, srcType, cfg)
    else if (cfg.type == 'audio')  this._accAudio (dst, src, srcType, map)
    else if (cfg.type == 'signal') this._accSignal(dst, src, srcType, cfg, map)
    else                           this._accScalar(dst, src, srcType, cfg, map)
  }


  _accEnum(dst, src, srcType, cfg) {
    if (srcType == 'enum') return dst.value = src

    let s
    if      (srcType == 'scalar') s = src[0]
    else if (srcType == 'signal') s = src[0][0]
    else if (srcType == 'audio')  s = src[0][0][0]

    const n   = cfg.choices.length
    const idx = Math.max(0, Math.min(n - 1, Math.floor(s * n)))
    dst.value = cfg.choices[idx] ?? null
  }


  _accAudio(dst, src, srcType, map) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = map ? map[vo] : vo

      for (let ch = 0; ch < _CHS_; ch++)
        if      (srcType == 'scalar') dst[vo][ch].fill(src[sv])
        else if (srcType == 'signal') dst[vo][ch].set(src[sv])
        else                          dst[vo][ch].set(src[sv][ch])
    }
  }


  // How a port scales depends only on its config, which moves when the user
  // edits something -- not per sample, which is how often it used to be
  // decided.  Pick the shape once and hand back a closure with the range and
  // curve bound in, so a block costs one lookup instead of a branch chain per
  // sample.  The key is exactly the five fields the closure binds -- `value` and
  // `mod` move on a knob drag, and while a port's range and curve are fixed
  // today, keying on them costs nothing and cannot go stale if that changes.
  _scaler(cfg) {
    if (cfg._scaleFn && cfg._sMod === cfg.mod && cfg._sVal === cfg.value &&
      cfg._sMin === cfg.min && cfg._sMax === cfg.max &&
      cfg._sScale === cfg.scale)
      return cfg._scaleFn

    cfg._sMod   = cfg.mod
    cfg._sVal   = cfg.value
    cfg._sMin   = cfg.min
    cfg._sMax   = cfg.max
    cfg._sScale = cfg.scale

    return cfg._scaleFn = this._buildScaler(cfg)
  }


  // The curve a port maps its modulation over.  These have to agree with
  // portScale.js, which maps the same curves for the controls -- a control and
  // the DSP disagreeing means the knob lies about what you will hear.
  _buildScaler(cfg) {
    // Unmodulated: the wire passes through, clamped to whatever range exists
    if (cfg.mod == undefined) {
      const lo = cfg.min
      const hi = cfg.max

      if (lo == undefined && hi == undefined) return x => x
      if (lo == undefined) return x => hi < x ? hi : x
      if (hi == undefined) return x => x < lo ? lo : x
      return x => x < lo ? lo : (hi < x ? hi : x)
    }

    const mod = cfg.mod

    // A degenerate range leaves exactly one value, whatever the modulation
    // says.  Checked before any curve because every one of them divides by the
    // span: NaN here would poison the whole graph downstream, and with
    // ctx.debug off nothing would trip on it.
    if (!(cfg.min < cfg.max)) {
      const v = isFinite(cfg.min) ? cfg.min : 0
      return x => v
    }

    if (!isLinear(cfg.scale) && cfg.scale != 'log' && cfg.scale != 'ratio')
      warnScale(cfg.scale)

    // The curve comes from portCurve, the same place the control gets it, so a
    // knob cannot promise one mapping while this applies another.  `pos` is
    // deliberately not clamped: LogScaler clamps `pos + signal * mod` itself, so
    // a value outside its range can still be modulated back into it.
    const c   = curve(cfg)
    const pos = posOf(c, cfg.value)
    const min = c.min
    const max = c.max

    if (c.geo) {
      const log = this.log
      const off = c.off
      const oct = c.oct

      return x =>
        log.scale(x < -1 ? -1 : (1 < x ? 1 : x), pos, mod, min, max, oct) - off
    }

    const lin = this.lin

    return x => lin.scale(x < -1 ? -1 : (1 < x ? 1 : x), pos, mod, min, max)
  }


  _accSignal(dst, src, srcType, cfg, map) {
    const scale = this._scaler(cfg)

    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = map ? map[vo] : vo

      if (srcType == 'scalar') dst[vo].fill(scale(src[sv]))
      else {
        // An audio source drives a signal input from its left channel
        const s = srcType == 'audio' ? src[sv][0] : src[sv]
        const d = dst[vo]

        for (let i = 0; i < _BLOCK_; i++) d[i] = scale(s[i])
      }
    }

    if (cfg._subscribed) {
      let s = dst[0][0]

      // 1-pole low-pass at ~10Hz
      if (cfg._actual != undefined) s = cfg._actual + 0.15 * (s - cfg._actual)
      cfg._actual = s
    }
  }


  _accScalar(dst, src, srcType, cfg, map) {
    const scale = this._scaler(cfg)

    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = map ? map[vo] : vo

      let x
      if      (srcType == 'audio')  x = src[sv][0][0]
      else if (srcType == 'signal') x = src[sv][0]
      else                          x = src[sv]
      dst[vo] = scale(x)
    }

    if (cfg._subscribed) cfg._actual = dst[0]
  }
}
