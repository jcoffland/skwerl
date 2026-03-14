import LogScaler    from './LogScaler.js'
import LinearScaler from './LinearScaler.js'


export default class BufferEngine {
  constructor(voices) {
    this.voices = voices
    this.log    = new LogScaler
    this.lin    = new LinearScaler
  }


  // startNodes: iterable of component objects to begin DFS from
  // components: Map<id, comp>
  process(startNodes, components, ctx) {
    const visited = new Set()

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
    for (let vo = 0; vo < this.voices; vo++)
      switch (cfg.type) {
      case 'enum': return typeof buf != 'string'

      case 'scalar':
        if (!isFinite(buf[vo])) return true
        break

      case 'signal':
        if (!isFinite(buf?.[vo][0])) return true
        break

      case 'audio':
        for (let ch = 0; ch < _CHS_; ch++)
          if (!isFinite(buf?.[vo]?.[ch]?.[0])) return true
        break

      default: return true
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

      dst.connected = con != null
      this._acc(dst, dstCfg, src, srcCfg?.type)

      if (dstCfg.type == 'enum') ins[port] = dst.value

      if (dstCfg._pulse) {
        dstCfg._pulse = false
        dstCfg.value  = 0
      }

      if (ctx.debug)
        this._checkBuffer(comp.id, port, 'input', dstCfg, ins[port])
    }

    if (!comp.disabled) comp.process(ins, outs, ctx)

    if (ctx.debug)
      for (const [port, buf] of Object.entries(outs)) {
        const cfg = comp.config.outputs[port]
        this._checkBuffer(comp.id, port, 'output', cfg, buf)
      }
  }


  _fill(buf, cfg) {
    const val = cfg.value ?? cfg.default ?? 0

    if (cfg.type == 'enum') buf.value = val || cfg.choices[0]
    else
      for (let vo = 0; vo < this.voices; vo++) {
        if (cfg.type == 'audio')
          for (let ch = 0; ch < _CHS_; ch++)
            buf[vo][ch].fill(val)

        else if (cfg.type == 'signal') buf[vo].fill(val)
        else buf[vo] = val
      }

    if (cfg._subscribed) cfg._max = val
  }


  _acc(dst, cfg, src, srcType) {
    if (!src) return this._fill(dst, cfg)

    if      (cfg.type == 'enum')   this._accEnum  (dst, src, srcType, cfg)
    else if (cfg.type == 'audio')  this._accAudio (dst, src, srcType)
    else if (cfg.type == 'signal') this._accSignal(dst, src, srcType, cfg)
    else                           this._accScalar(dst, src, srcType, cfg)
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


  _accAudio(dst, src, srcType) {
    for (let vo = 0; vo < this.voices; vo++)
      for (let ch = 0; ch < _CHS_; ch++)
        if      (srcType == 'scalar') dst[vo][ch].fill(src[vo])
        else if (srcType == 'signal') dst[vo][ch].set(src[vo])
        else                          dst[vo][ch].set(src[vo][ch])
  }


  _scale(x, cfg) {
    if (cfg.value == undefined) return x

    const value = (cfg.value - cfg.min) / (cfg.max - cfg.min)
    const mod   = cfg.mod ?? 0

    if (cfg.scale == 'log')
      return this.log.scale(x, value, mod, cfg.min, cfg.max, cfg._octaves) + 1
    return this.lin.scale(x, value, mod, cfg.min, cfg.max)
  }


  _accSignal(dst, src, srcType, cfg) {
    let max
    let sign

    for (let vo = 0; vo < this.voices; vo++)
      if (srcType == 'scalar') dst[vo].fill(this._scale(src[vo], cfg))
      else
        for (let i = 0; i < _BLOCK_; i++) {
          let x = (srcType == 'audio' ? src[vo][0][i] : src[vo][i])
          const s = dst[vo][i] = this._scale(x, cfg)

          if (max == undefined || max < Math.abs(s)) {
            max  = Math.abs(s)
            sign = Math.sign(s)
          }
        }

    if (cfg._subscribed && max != undefined) {
      max *= sign
      // 1-pole low-pass at ~10Hz
      if (cfg._max != undefined) max = cfg._max + 0.15 * (max - cfg._max)
      cfg._max = max
    }
  }


  _accScalar(dst, src, srcType, cfg) {
    for (let vo = 0; vo < this.voices; vo++) {
      let x
      if      (srcType == 'audio')  x = src[vo][0][0]
      else if (srcType == 'signal') x = src[vo][0]
      else                          x = src[vo]
      dst[vo] = this._scale(x, cfg)
    }

    if (cfg._subscribed) cfg._max = dst[0]
  }
}
