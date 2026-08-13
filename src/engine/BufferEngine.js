import LogScaler    from './LogScaler.js'
import LinearScaler from './LinearScaler.js'


// The scale names that mean "linear".  `lin` is what the face editor stores
// (see its SCALES), components declare `linear`.
const LINEAR = new Set(['linear', 'lin'])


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
  }


  // startNodes: iterable of component objects to begin DFS from
  // components: Map<id, comp>
  process(startNodes, components, ctx) {
    const visited   = new Set()
    this.components = components

    const visit = comp => {
      if (visited.has(comp.id)) return
      visited.add(comp.id)
      comp.visitDeps(dep => visit(components.get(dep)))
      this._comp(comp, ctx)
    }

    for (const comp of startNodes)
      if (!comp.disabled) visit(comp)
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


  _comp(comp, ctx) {
    const ins  = comp.inputs
    const outs = comp.outputs

    // Scope processing to this component's voice domain
    const pool    = comp.pool || ctx.pool
    this.voices   = pool.voices
    ctx.voices    = pool.voices
    ctx.voicesOut = pool.voicesOut
    ctx.lastVoice = pool.lastVoice
    ctx.nVoices   = pool.nVoices

    if (comp.disabled)
      for (let [port, buf] of Object.entries(outs)) {
        const cfg = comp.config.outputs[port]
        this._fill(buf, cfg)
      }

    for (let [port, dst] of Object.entries(ins)) {
      let dstCfg = comp.config.inputs[port]
      const {con, outBuf: src, outCfg: srcCfg} = comp.sources.get(port) || {}

      if (comp.disabled) {
        if (!dstCfg.bypass) continue
        dst    = comp.outputs[dstCfg.bypass]
        dstCfg = comp.config.outputs[dstCfg.bypass]
      }

      if (dstCfg.type == 'enum') dst = {}

      const srcComp = con && this.components.get(con.srcID)
      const srcMono = srcComp && srcComp.pool !== pool

      dst.connected = con != null
      this._acc(dst, dstCfg, src, srcCfg?.type, srcMono)

      if (dstCfg.type == 'enum') ins[port] = dst.value

      if (dstCfg._pulse) {
        dstCfg._pulse = false
        dstCfg.value  = 0
      }

      if (ctx.debug)
        this._checkBuffer(comp.id, port, 'input', dstCfg, ins[port])
    }

    if (!comp.disabled) comp.process(ins, outs, ctx)
    pool.lastVoice = ctx.lastVoice

    if (ctx.debug)
      for (const [port, buf] of Object.entries(outs)) {
        const cfg = comp.config.outputs[port]
        this._checkBuffer(comp.id, port, 'output', cfg, buf)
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


  _acc(dst, cfg, src, srcType, srcMono) {
    if (!src) return this._fill(dst, cfg)

    if      (cfg.type == 'enum')   this._accEnum  (dst, src, srcType, cfg)
    else if (cfg.type == 'audio')  this._accAudio (dst, src, srcType, srcMono)
    else if (cfg.type == 'signal') this._accSignal(dst, src, srcType, cfg, srcMono)
    else                           this._accScalar(dst, src, srcType, cfg, srcMono)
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


  _accAudio(dst, src, srcType, srcMono) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = srcMono ? 0 : vo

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

    // `log` and `ratio` are one geometric curve differing only by an offset of
    // 1, which `log` carries so that a min of 0 still leaves a ratio to work
    // with.  A `ratio` port whose min gives no ratio takes the shifted form
    // too: it disagrees with the control there, but a control that cannot map
    // its own range is the bug to fix, and this at least stays finite.
    if (cfg.scale == 'log' || cfg.scale == 'ratio') {
      const log = this.log
      const off = cfg.scale == 'log' || cfg.min <= 0 ? 1 : 0
      const min = cfg.min + off
      const max = cfg.max + off
      const oct = Math.log2(max / min)

      // Backstop: a shifted min of 0 still gives an infinite span
      if (0 < oct && isFinite(oct)) {
        const val = Math.log2((cfg.value + off) / min) / oct

        return x =>
          log.scale(x < -1 ? -1 : (1 < x ? 1 : x), val, mod, min, max, oct) - off
      }

    } else if (cfg.scale != undefined && !LINEAR.has(cfg.scale))
      warnScale(cfg.scale)

    const lin = this.lin
    const min = cfg.min
    const max = cfg.max
    const val = (cfg.value - min) / (max - min)

    return x => lin.scale(x < -1 ? -1 : (1 < x ? 1 : x), val, mod, min, max)
  }


  _accSignal(dst, src, srcType, cfg, srcMono) {
    const scale = this._scaler(cfg)

    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = srcMono ? 0 : vo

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


  _accScalar(dst, src, srcType, cfg, srcMono) {
    const scale = this._scaler(cfg)

    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = srcMono ? 0 : vo

      let x
      if      (srcType == 'audio')  x = src[sv][0][0]
      else if (srcType == 'signal') x = src[sv][0]
      else                          x = src[sv]
      dst[vo] = scale(x)
    }

    if (cfg._subscribed) cfg._actual = dst[0]
  }
}
