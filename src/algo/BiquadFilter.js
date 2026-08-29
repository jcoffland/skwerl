export default class BiquadFilter {
  constructor() {
    this.lastIn = new Float32Array(_CHS_)
    this.stages = new Float32Array(_CHS_ * 16)
    this.fir    = new Float32Array(_CHS_ * 2)
    this.first  = true
  }


  reset() {
    this.lastIn.fill(0)
    this.stages.fill(0)
    this.fir.fill(0)
    this.first = true
  }


  process(input, output, mode, poles, freq, res, drive, gain, rate) {
    if (this.first) {
      this.first = false
      this.freq  = freq[0]
      this.drive = drive[0]
      this.res   = res[0]
      this.gain  = gain[0]
    }

    let a0, a1, a2, b0, b1, b2, alpha, x
    const osRate    = rate * 2
    const isOnePole = poles & 1
    const nStages   = Math.ceil(poles / 2)

    // Process samples
    for (let i = 0; i < _BLOCK_; i++) {
      // Interpolate parameters, log slew for freq
      const slew   = 0.0005
      const fRatio = freq[i] / this.freq
      if (1 + slew < fRatio)      this.freq *= 1 + slew // Glide up
      else if (fRatio < 1 - slew) this.freq *= 1 - slew // Glide down
      else                        this.freq = freq[i]

      const r = 0.99
      this.drive = this.drive * r + drive[i] * (1 - r)
      this.res   = Math.max(0.01, this.res * r + res[i] * (1 - r))
      this.gain  = this.gain  * r + gain[i]  * (1 - r)

      // Gain compensation: boosts signal as poles/resonance increase
      const comp = 1 + (this.res * 0.1 * nStages)

      // Calculate coefficients once per sample
      const w  = (2 * Math.PI * this.freq) / osRate
      const cw = Math.cos(w)
      const sw = Math.sin(w)
      const A  = Math.pow(10, this.gain / 40)

      if (mode == 'ls' || mode == 'hs') {
        const sqrtA = Math.sqrt(A)
        // `res` is a shelf slope here, and past the steepest the corner goes
        // the argument turns negative -- NaN coefficients, which latch.  It is
        // reachable: above res 1.9 at +/-24dB of gain (see FilterView, which
        // draws the same clamp)
        alpha = (sw / 2) *
          Math.sqrt(Math.max(0, (A + 1 / A) * (1 / this.res - 1) + 2))

        switch (mode) {
        case 'ls':
          b0 = A * ((A + 1) - (A - 1) * cw + 2 * sqrtA * alpha)
          b1 = 2 * A * ((A - 1) - (A + 1) * cw)
          b2 = A * ((A + 1) - (A - 1) * cw - 2 * sqrtA * alpha)
          a0 = (A + 1) + (A - 1) * cw + 2 * sqrtA * alpha
          a1 = -2 * ((A - 1) + (A + 1) * cw)
          a2 = (A + 1) + (A - 1) * cw - 2 * sqrtA * alpha
          break

        case 'hs':
          b0 = A * ((A + 1) + (A - 1) * cw + 2 * sqrtA * alpha)
          b1 = -2 * A * ((A - 1) + (A + 1) * cw)
          b2 = A * ((A + 1) + (A - 1) * cw - 2 * sqrtA * alpha)
          a0 = (A + 1) - (A - 1) * cw + 2 * sqrtA * alpha
          a1 = 2 * ((A - 1) - (A + 1) * cw)
          a2 = (A + 1) - (A - 1) * cw - 2 * sqrtA * alpha
          break
        }

      } else { // Not a shelf or bell
        if (isOnePole) x = Math.exp(-w)
        alpha = sw / (2 * this.res)
        a0    = 1 + alpha
        a1    = -2 * cw
        a2    = 1 - alpha

        switch (mode) {
        case 'lp': b0 = (1 - cw) / 2; b1 = 1 - cw;  b2 = (1 - cw) / 2; break
        case 'hp': b0 = (1 + cw) / 2; b1 = -1 - cw; b2 = (1 + cw) / 2; break
        case 'bp': b0 = alpha;        b1 = 0;       b2 = -alpha;       break
        case 'notch': b0 = 1;         b1 = -2 * cw; b2 = 1;            break
        case 'bell':
          b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A
          a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A
          break
        }
      }

      // Process channels
      for (let ch = 0; ch < _CHS_; ch++) {
        const curIn = input[ch][i]
        const midIn = (curIn + this.lastIn[ch]) * 0.5 // midpoint sample
        this.lastIn[ch] = curIn

        const samples = [midIn, curIn]

        // Oversample
        for (let sIdx = 0; sIdx < 2; sIdx++) {
          let sample = samples[sIdx] * this.drive * comp

          // Compute stages
          for (let stage = 0; stage < nStages; stage++) {
            const off = (ch * nStages + stage) * 4
            let y     = 0

            // The odd pole, which only a low- or high-pass has: a band-pass
            // needs its pair (see Filter.parseType)
            if (isOnePole && stage == nStages - 1) {
              const lp = (1 - x) * sample + x * this.stages[off]
              this.stages[off] = lp
              y = mode == 'hp' ? sample - lp : lp

            } else {
              y  = (
                  b0 * sample +
                  b1 * this.stages[off + 0] +
                  b2 * this.stages[off + 1] -
                  a1 * this.stages[off + 2] -
                  a2 * this.stages[off + 3]
                ) / a0

              this.stages[off + 1] = this.stages[off + 0]
              this.stages[off + 0] = sample
              this.stages[off + 3] = this.stages[off + 2]
              this.stages[off + 2] = y
            }

            sample = y
          }

          // FIR decimation (3-tap half-band)
          const sat = Math.tanh(sample)
          const f0  = this.fir[ch * 2]
          const f1  = this.fir[ch * 2 + 1]
          if (sIdx) output[ch][i] = 0.25 * f0 + 0.5 * f1 + 0.25 * sat

          // Shift FIR state
          this.fir[ch * 2]     = f1
          this.fir[ch * 2 + 1] = sat
        }
      }
    }

    // Check for NaN
    if (isNaN(output[0][0])) this.reset()
  }
}
