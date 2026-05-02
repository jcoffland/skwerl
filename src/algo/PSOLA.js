import FastResample from './FastResample.js'
import LUT          from './LUT.js'


export default class PSOLA {
  constructor(size, heads, anaSize, anaHop, minPeriod = 48, maxPeriod = 800) {
    this.size      = size
    this.heads     = heads
    this.anaSize   = anaSize
    this.anaHop    = anaHop
    this.minPeriod = minPeriod
    this.maxPeriod = maxPeriod

    this.resamp    = new FastResample(size)
    this.buf       = new Float32Array(size)
    this.ptr       = 0
    this.phase     = 0
    this.period    = 0
    this.anaBuf    = new Float32Array(anaSize)
    this.anaPtr    = 0
    this.winLUT    = new LUT(
      x => 0.5 * (1 - Math.cos(x / size * 2 * Math.PI)), 0, size)
  }


  detectPeriod(buf, len) {
    const min = this.minPeriod
    const max = Math.min(this.maxPeriod, len >> 1)

    let r0 = 0
    for (let i = 0; i < len; i++)
      r0 += buf[i] * buf[i]

    if (r0 < 1e-8) return 0

    let crossed = false
    let bestLag = 0
    let bestVal = 0

    for (let lag = min; lag <= max; lag++) {
      let sum = 0
      for (let i = 0; i < len - lag; i++)
        sum += buf[i] * buf[i + lag]

      if (!crossed && sum < 0) crossed = true

      if (crossed && bestVal < sum) {
        bestVal = sum
        bestLag = lag
      }

      if (crossed && 0 < bestLag && sum < bestVal * 0.9) break
    }

    return bestVal < r0 * 0.3 ? 0 : bestLag
  }


  process(input, output, pitch) {
    const size = this.size
    const mask = this.resamp.mask

    for (let s = 0; s < _BLOCK_; s++) {
      this.anaBuf[this.anaPtr++] = input[s]

      if (this.anaSize <= this.anaPtr) {
        this.period = this.detectPeriod(this.anaBuf, this.anaSize)
        this.anaBuf.copyWithin(0, this.anaHop)
        this.anaPtr = this.anaSize - this.anaHop
      }

      this.buf[this.ptr] = input[s]

      // Use detected period for spacing, or fall back to fixed
      const period  = this.period || 0
      const spacing = period ? period : (size / this.heads)

      let out    = 0
      let winSum = 0
      for (let h = 0; h < this.heads; h++) {
        let phase = this.phase + h * spacing
        if (size <= phase) phase -= size

        let ptr = this.ptr - phase + size
        if (size <= ptr) ptr -= size

        const win  = this.winLUT.get(phase)
        const samp = this.resamp.cubic(this.buf, ptr)
        out       += win * samp
        winSum    += win
      }

      output[s] = out / (1e-8 < winSum ? winSum : 1)

      const rate  = 1 - Math.pow(2, pitch[s] / 12)
      this.phase += rate + size
      while (size <= this.phase) this.phase -= size
      this.ptr = (this.ptr + 1) & mask
    }
  }
}