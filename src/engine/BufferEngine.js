const BLOCK = 128


export default class BufferEngine {
  constructor(voices, channels) {
    this.voices   = voices
    this.channels = channels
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
        if (!isFinite(buf[vo])) return false
        break

      case 'signal':
        if (!isFinite(buf?.[vo][0])) return false
        break

      case 'audio':
        for (let ch = 0; ch < this.channels; ch++)
          if (!isFinite(buf?.[vo]?.[ch][0])) return true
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

      if (inCfg.type == 'enum') ins[port] = this._enumIn(con, inCfg)
      else {
        ins[port].connected = con != null

        let val = inCfg.value ?? inCfg.default ?? 0
        if (!isFinite(val)) val = 0

        if (con) this._acc(inBuf, inCfg, outBuf, outCfg.type, con.mod, val)
        else this._fill(inBuf, inCfg, val)

        ins[port] = inBuf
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


  _enumIn(con, cfg) {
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


  _fill(buf, cfg, val) {
    const {voices, channels} = this
    const min = cfg.min ?? -Infinity
    const max = cfg.max ?? Infinity
    const v   = val < min ? min : max < val ? max : val

    if (cfg.type == 'audio')
      for (let vo = 0; vo < voices; vo++)
        for (let ch = 0; ch < channels; ch++)
          buf[vo][ch].fill(v)

    else if (cfg.type == 'signal')
      for (let vo = 0; vo < voices; vo++)
        buf[vo].fill(v)

    else buf.fill(v)
  }


  _acc(dst, cfg, src, srcType, mod, val) {
    if (!src) return this._fill(dst, cfg, val)

    const {type: dstType, min: _min, max: _max} = cfg
    const min   = _min ?? -Infinity
    const max   = _max ?? Infinity
    const clamp = _min != null || _max != null

    if (dstType == 'audio') this._accAudio(dst, src, srcType)
    else if (dstType == 'signal')
      this._accSignal(dst, src, srcType, mod, val, min, max, clamp)
    else this._accScalar(dst, src, srcType, mod, val, min, max, clamp)
  }


  _clamp(x, min, max) {return x = x < min ? min : max < x ? max : x}


  _modClampVal(x, mod, clamp, min, max, val) {
    if (mod != undefined) x = this._clamp(x, -1, 1) * mod
    if (clamp) x = this._clamp(x, min, max)
    return x + val
  }


  _accAudio(dst, src, srcType) {
    for (let vo = 0; vo < this.voices; vo++)
      for (let ch = 0; ch < this.channels; ch++)
        if      (srcType == 'scalar') dst[vo][ch].fill(src[vo])
        else if (srcType == 'signal') dst[vo][ch].set(src[vo])
        else                          dst[vo][ch].set(src[vo][ch])
  }


  _accSignal(dst, src, srcType, mod, val, min, max, clamp) {
    for (let vo = 0; vo < this.voices; vo++)
      if (srcType == 'scalar')
        dst[vo].fill(this._modClampVal(src[vo], mod, clamp, min, max, val))

      else
        for (let i = 0; i < BLOCK; i++) {
          let x = (srcType == 'audio' ? src[vo][0][i] : src[vo][i])
          dst[vo][i] = this._modClampVal(x, mod, clamp, min, max, val)
        }
  }


  _accScalar(dst, src, srcType, mod, val, min, max, clamp) {
    for (let vo = 0; vo < this.voices; vo++) {
      let x
      if      (srcType == 'audio')  x = src[vo][0][0]
      else if (srcType == 'signal') x = src[vo][0]
      else                          x = src[vo]

      x = this._modulate(x, mod) + val
      dst[vo] = this._modClampVal(x, mod, clamp, min, max, val)
    }
  }
}
