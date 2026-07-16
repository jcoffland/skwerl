import LogScaler    from './LogScaler.js'
import LinearScaler from './LinearScaler.js'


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


  _scale(x, cfg) {
    if (cfg.mod == undefined) {
      if (cfg.min != undefined) x = Math.max(cfg.min, x)
      if (cfg.max != undefined) x = Math.min(cfg.max, x)
      return x
    }

    x = Math.max(-1, Math.min(1, x))
    const mod = cfg.mod ?? 0

    if (cfg.scale == 'log') {
      // Cache logValue
      if (cfg._lastValue != cfg.value) {
        cfg._lastValue = cfg.value
        cfg._logValue  = (Math.log2(cfg.value + 1) - Math.log2(cfg.min + 1)) /
          Math.log2((cfg.max + 1) / (cfg.min + 1))
      }

      // Cache octaves
      if (cfg._octaves == undefined)
        cfg._octaves = Math.log2((1 + cfg.max) / (1 + cfg.min))

      return this.log.scale(
        x, cfg._logValue, mod, cfg.min + 1, cfg.max + 1, cfg._octaves) - 1
    }

    const value = (cfg.value - cfg.min) / (cfg.max - cfg.min)
    return this.lin.scale(x, value, mod, cfg.min, cfg.max)
  }


  _accSignal(dst, src, srcType, cfg, srcMono) {
    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = srcMono ? 0 : vo

      if (srcType == 'scalar') dst[vo].fill(this._scale(src[sv], cfg))
      else
        for (let i = 0; i < _BLOCK_; i++) {
          let x = (srcType == 'audio' ? src[sv][0][i] : src[sv][i])
          dst[vo][i] = this._scale(x, cfg)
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
    for (let vo = 0; vo < this.voices.length; vo++) {
      if (!this.voices[vo].active) continue
      const sv = srcMono ? 0 : vo

      let x
      if      (srcType == 'audio')  x = src[sv][0][0]
      else if (srcType == 'signal') x = src[sv][0]
      else                          x = src[sv]
      dst[vo] = this._scale(x, cfg)
    }

    if (cfg._subscribed) cfg._actual = dst[0]
  }
}
