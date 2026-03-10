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

    for (const comp of startNodes) visit(comp)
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

    for (const [port, inBuf] of Object.entries(comp.inputs)) {
      const {con, outBuf, outCfg} = comp.sources.get(port) || {}
      const inCfg = comp.config.inputs[port]

      if (inCfg.type == 'enum') ins[port] = this._enumIn(comp, con, inCfg)
      else {
        this._acc(inBuf, inCfg, outBuf, outCfg?.type)
        ins[port].connected = con != null
        ins[port] = inBuf
      }

      if (inCfg._pulse) {
        inCfg._pulse = false
        inCfg.value = 0
      }

      if (ctx.debug)
        this._checkBuffer(comp.id, port, 'input', inCfg, ins[port])
    }

    comp.process(ins, outs, ctx)

    if (ctx.debug)
      for (const [port, buf] of Object.entries(outs)) {
        const cfg = comp.config.outputs[port]
        this._checkBuffer(comp.id, port, 'output', cfg, buf)
      }
  }


  _enumIn(comp, con, cfg) {
    if (con) {
      const {buf: outBuf, cfg: outCfg} = comp.outputs[con.srcPort]

      if (outCfg.type == 'enum') return outBuf.value

      const n   = (cfg.choices ?? []).length
      const s   = outBuf[0] // voice 0, sample 0 (or voice 0 for scalar)
      const idx = Math.max(0, Math.min(n - 1, Math.floor(s * n)))
      return cfg.choices[idx] ?? null
    }

    return cfg.value ?? cfg.default ?? cfg.choices[0]
  }


  _fill(buf, cfg) {
    const val = cfg.value ?? cfg.default ?? 0

    if (cfg.type == 'audio')
      for (let vo = 0; vo < this.voices; vo++)
        for (let ch = 0; ch < _CHS_; ch++)
          buf[vo][ch].fill(val)

    else if (cfg.type == 'signal')
      for (let vo = 0; vo < this.voices; vo++)
        buf[vo].fill(val)

    else buf.fill(val)
  }


  _acc(dst, cfg, src, srcType) {
    if (!src) return this._fill(dst, cfg)

    if      (cfg.type == 'audio')  this._accAudio (dst, src, srcType)
    else if (cfg.type == 'signal') this._accSignal(dst, src, srcType, cfg)
    else                           this._accScalar(dst, src, srcType, cfg)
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
    for (let vo = 0; vo < this.voices; vo++)
      if (srcType == 'scalar') dst[vo].fill(this._scale(src[vo], cfg))
      else
        for (let i = 0; i < _BLOCK_; i++) {
          let x = (srcType == 'audio' ? src[vo][0][i] : src[vo][i])
          dst[vo][i] = this._scale(x, cfg)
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
  }
}
