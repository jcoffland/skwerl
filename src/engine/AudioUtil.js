export default class Util {
  constructor(ctx) {
    this.ctx = ctx
    this.voiceScale = 1 / Math.sqrt(ctx.voices.length)
  }


  arrayOfF32Array(n, m) {
    const l = []
    for (let i = 0; i < n; i++)
      l.push(new Float32Array(m))
    return l
  }


  sumSignals(dst, src, scale = true) {
    dst.fill(0)

    for (let vo = 0; vo < this.ctx.voices.length; vo++)
      if (this.ctx.voices[vo].active)
        for (let s = 0; s < _BLOCK_; s++)
          dst[s] += src[vo][s]

    if (scale)
      for (let s = 0; s < _BLOCK_; s++)
        dst[s] *= this.voiceScale
  }
}