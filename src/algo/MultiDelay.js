const makeF32Arrays =
  (count, size) => Array.from({length: count}, () => new Float32Array(size))


export default class MultiDelay {
  constructor(maxDelay, rate, chs = 2, taps = 3) {
    this.rate = rate                     // Sample rate
    this.chs  = chs                      // Channel count
    this.taps = taps                     // Read heads

    const len = Math.pow(2, Math.ceil(Math.log2(maxDelay * rate)))
    this.buf  = makeF32Arrays(chs, len)  // Audio
    this.sDly = new Float32Array(taps)   // Slew-limited delay times
    this.last = makeF32Arrays(taps, chs) // Allpass state
    this.mask = len - 1                  // Fast wrap mask
    this.wIdx = 0                        // Write head pointer
  }


  reset() {
    for (let c = 0; c < this.chs; c++) {
      this.buf[c].fill(0)

      for (let t = 0; t < this.taps; t++)
        this.last[t][c] = 0
    }

    this.sDly.fill(0)
  }


  _read(ch, tap, readPos, mode) {
    const b    = this.buf[ch]
    const mask = this.mask
    const i1   = Math.floor(readPos) & mask
    const i2   = (i1 + 1) & mask
    const frac = readPos - Math.floor(readPos)
    const s1   = b[i1]
    const s2   = b[i2]

    switch (mode) {
      case 'linear': return s1 + frac * (s2 - s1)

      case 'allpass': { // High-end energy preservation for feedback
        const a   = (1 - frac) / (1 + frac)
        const out = a * s2 + s1 - a * this.last[tap][ch]
        this.last[tap][ch] = out
        return out
      }

      case 'cubic': { // 3rd-order Hermite reconstruction
        const i0 = (i1 - 1) & mask
        const i3 = (i2 + 1) & mask
        const v1 = 0.5 * (s2 - b[i0])
        const v2 = b[i0] - 2.5 * s1 + 2 * s2 - 0.5 * b[i3]
        const v3 = 0.5 * (b[i3] - b[i0]) + 1.5 * (s1 - s2)
        return ((v3 * frac + v2) * frac + v1) * frac + s1
      }

      case 'lagrange': { // 4th-order, no modulation noise
        const i0 = (i1 - 1) & mask, i3 = (i2 + 1) & mask
        const s0 = b[i0], s3 = b[i3]
        const f1 = frac - 1
        const f2 = frac - 2
        const f3 = frac + 1
        const l0 = frac * f1    * f2 / -6
        const l1 = f3   * f1    * f2 /  2
        const l2 = f3   * frac  * f2 / -2
        const l3 = f3   * frac  * f1 /  6

        return s0 * l0 + s1 * l1 + s2 * l2 + s3 * l3
      }

      default: throw TypeError(`Invalid delay mode ${mode}`)
    }
  }


  process(inputs, outputs, delays, mode = 'cubic', smooth = 0.5) {
    const mask = this.mask
    const w    = this.wIdx
    const len  = mask + 1
    const f    = Math.pow(10, -2 + (smooth * -3))

    for (let s = 0; s < 128; s++) {
      const currW = (w + s) & mask

      // Record input (plus denormal protection)
      for (let ch = 0; ch < this.chs; ch++)
        this.buf[ch][currW] = inputs[ch][s] + 1e-18

      // Sample-accurate tap reconstruction
      for (let tap = 0; tap < this.taps; tap++) {
        const target = delays[tap][s] * this.rate
        const diff   = target - this.sDly[tap]

        // Limit read head movement speed
        this.sDly[tap] += diff * f

        // Output
        const p = currW - this.sDly[tap]
        const readPos = (Math.floor(p) & mask) + (p - Math.floor(p))
        for (let ch = 0; ch < this.chs; ch++)
          outputs[tap][ch][s] = this._read(ch, tap, readPos, mode)
      }
    }

    this.wIdx = (w + 128) & mask
  }
}
