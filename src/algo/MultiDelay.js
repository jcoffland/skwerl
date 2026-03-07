const makeF32Arrays =
  (count, size) => Array.from({length: count}, () => new Float32Array(size))


export default class MultiDelay {
  constructor(maxDelay, rate, chs = 2, taps = 3) {
    this.rate    = rate                     // Sample rate
    this.chs     = chs                      // Channel count
    this.taps    = taps                     // Read heads

    const len    = Math.pow(2, Math.ceil(Math.log2(maxDelay * rate)))
    this.buf     = makeF32Arrays(chs, len)  // Audio
    this.sDly    = makeF32Arrays(taps, chs) // Slew-limited delay times
    this.fbkSums = new Float32Array(chs)    // Feedback sums
    this.lpf     = new Float32Array(chs)    // Feedback low-pass
    this.dc      = new Float32Array(chs)    // Feedback DC offset removal
    this.last    = makeF32Arrays(taps, chs) // Allpass state
    this.mask    = len - 1                  // Fast wrap mask
    this.wr      = 0                        // Write head pointer
    this.first   = true

    this.lutSize = 1024
    this.sqrtLut = new Float32Array(this.lutSize + 1)
    for (let i = 0; i <= this.lutSize; i++)
      this.sqrtLut[i] = Math.sqrt(i / this.lutSize)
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
        const i0 = (i1 - 1) & mask
        const i3 = (i2 + 1) & mask
        const s0 = b[i0]
        const s3 = b[i3]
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


  reset() {
    for (let ch = 0; ch < this.chs; ch++) {
      this.buf[ch].fill(0)
      this.fbkSums[ch] = 0

      for (let tap = 0; tap < this.taps; tap++) {
        this.last[tap][ch] = 0
        this.sDly[tap][ch] = 0
      }
    }

    this.first = true
  }


  process(inputs, outputs, delays, feedbacks, pongs = [], mode = 'cubic',
      smooth = 0.5, damp = 15000, fbFX = true, sat = 'softclip') {
    const mask = this.mask
    const wr   = this.wr

    if (this.smooth !== smooth) {
      this.smooth = smooth
      this.sF = Math.pow(10, -2 + (smooth * -3))
    }

    if (this.damp !== damp) {
      this.damp = damp
      this.dF = 1 - Math.exp(-6.28318530718 * (damp / this.rate))
    }

    if (this.first) {
      this.first  = false
      this.smooth = undefined
      this.sF = 1.0
    }

    for (let s = 0; s < _BLOCK_; s++) {
      const curWr = (wr + s) & mask

      // Record input, feedback and denormal protection
      for (let ch = 0; ch < this.chs; ch++) {
        let fb = this.fbkSums[ch]

        // Per-sample feedback conditioning
        if (fbFX) {
          // One-pole Low Pass (Damping)
          this.lpf[ch] += (fb - this.lpf[ch]) * this.dF
          fb = this.lpf[ch]

          // Saturation
          if (sat == 'softclip') {
            fb = 1 < fb ? 1 : (fb < -1 ? -1 : fb)
            fb -= (fb * fb * fb) * 0.333

          } else if (sat == 'softsign') fb = fb / (1 + Math.abs(fb))
          else if (sat == 'tanh')
            fb *= (27 + fb * fb) / (27 + 9 * fb * fb) // approx

          // DC offset removal
          fb -= this.dc[ch]
          this.dc[ch] += fb * 0.001
        }

        this.buf[ch][curWr] = inputs[ch][s] + fb + 1e-18
        this.fbkSums[ch] = 0
      }

      // Sample-accurate tap reconstruction
      for (let tap = 0; tap < this.taps; tap++)  {
        // Initialize gains per tap
        let same = 1, cross = 0
        const tapPong = pongs[tap]

        if (tapPong) {
          const p   = tapPong[s]
          const idx = (p * this.lutSize) | 0
          same  = this.sqrtLut[this.lutSize - idx]
          cross = this.sqrtLut[idx]
        }

        for (let ch = 0; ch < this.chs; ch++) {
          const target = delays[tap][ch][s] * this.rate
          const diff   = target - this.sDly[tap][ch]

          // Limit read head movement speed
          this.sDly[tap][ch] += diff * this.sF

          // Output
          const p   = curWr - this.sDly[tap][ch]
          const rd  = (Math.floor(p) & mask) + (p - Math.floor(p))
          const sig = this._read(ch, tap, rd, mode)
          outputs[tap][ch][s] = sig

          // Accumulate feedback with pong crossfade
          const fbk     = feedbacks[tap][ch][s] * sig
          const otherCh = ch == this.chs - 1 ? 0 : (ch + 1)
          this.fbkSums[ch]      += fbk * same
          this.fbkSums[otherCh] += fbk * cross
        }
      }
    }

    this.wr = (wr + _BLOCK_) & mask
  }
}
