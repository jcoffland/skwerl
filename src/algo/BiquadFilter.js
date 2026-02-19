export default class BiquadFilter {
  constructor(chs = 2) {
    this.chs    = chs
    this.cfg    = {}
    this.tgt    = {}
    this.lastIn = new Float32Array(chs)
    this.stages = new Float32Array(this.chs * 16)
    this.fir    = new Float32Array(this.chs * 2)

    this.configure({type: 'lp12', freq: 1000, res: 1, drive: 1, rate: 44100,
      width: 0, gain: 0})
  }


  parseType(type) {
    switch (type) {
      case 'lp6':    return ['lp',     1]
      case 'lp12':   return ['lp',     2]
      case 'lp18':   return ['lp',     3]
      case 'lp24':   return ['lp',     4]
      case 'hp6':    return ['hp',     1]
      case 'hp12':   return ['hp',     2]
      case 'hp18':   return ['hp',     3]
      case 'hp24':   return ['hp',     4]
      case 'bp6':    return ['bp',     1]
      case 'bp12':   return ['bp',     2]
      case 'bp18':   return ['bp',     3]
      case 'bp24':   return ['bp',     4]
      case 'notch':  return ['notch',  2]
      case 'ls':     return ['ls',     2]
      case 'hs':     return ['hs',     2]
      case 'bell':   return ['bell',   2]
      case 'bypass': return ['bypass', 0]
      default: throw TypeError(`Invalid filter type ${type}`)
    }
  }


  configure(cfg) {
    for (const key of ['freq', 'res', 'drive', 'gain'])
      if (cfg[key] != undefined) {
        this.tgt[key] = cfg[key]
        if (this.cfg[key] == undefined) this.cfg[key] = cfg[key]
      }

    this.cfg.rate = cfg.rate

    if (cfg.type != this.cfg.type) {
      const [base, poles] = this.parseType(cfg.type)
      this.cfg.type  = cfg.type
      this.cfg.base  = base
      this.cfg.poles = poles
      this.nStages   = Math.ceil(this.cfg.poles / 2)
    }
  }


  process(input, output) {
    const base = this.cfg.base

    if (base == 'bypass') {
      for (let ch = 0; ch < this.chs; ch++)
        output[ch].set(input[ch])
      return
    }

    let a0, a1, a2, b0, b1, b2, alpha, x
    const osRate = this.cfg.rate * 2
    const isOnePole = this.cfg.poles & 1

    for (let i = 0; i < 128; i++) {
      // Interpolate parameters, log slew for freq
      const slew = 0.0005
      const fRatio = this.tgt.freq / this.cfg.freq
      if (1 + slew < fRatio)      this.cfg.freq *= 1 + slew // Glide up
      else if (fRatio < 1 - slew) this.cfg.freq *= 1 - slew // Glide down
      else                        this.cfg.freq = this.tgt.freq

      const r = 0.99
      const drive = this.cfg.drive * r + this.tgt.drive * (1 - r)
      const gain  = this.cfg.gain  * r + this.tgt.gain  * (1 - r)
      const res   = Math.max(0.01, this.cfg.res * r + this.tgt.res * (1 - r))

      this.cfg.drive = drive
      this.cfg.res   = res
      this.cfg.gain  = gain

      // Gain compensation: boosts signal as poles/resonance increase
      const comp = 1 + (res * 0.1 * this.nStages)

      // Calculate coefficients once per sample
      const w  = (2 * Math.PI * this.cfg.freq) / osRate
      const cw = Math.cos(w)
      const sw = Math.sin(w)
      const A  = Math.pow(10, this.cfg.gain / 40)

      if (base == 'ls' || base == 'hs') {
        const sqrtA = Math.sqrt(A)
        alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / res - 1) + 2)

        switch (base) {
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
        alpha = sw / (2 * res)
        a0    = 1 + alpha
        a1    = -2 * cw
        a2    = 1 - alpha

        switch (base) {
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

      for (let ch = 0; ch < this.chs; ch++) {
        const curIn = input[ch][i]
        const midIn = (curIn + this.lastIn[ch]) * 0.5 // midpoint sample
        this.lastIn[ch] = curIn

        const samples = [midIn, curIn]

        // Oversample
        for (let sIdx = 0; sIdx < 2; sIdx++) {
          let sample = samples[sIdx] * drive * comp

          // Compute stages
          for (let stage = 0; stage < this.nStages; stage++) {
            const off = (ch * this.nStages + stage) * 4
            let y     = 0

            if (isOnePole && stage == this.nStages - 1) {
              const lp = (1 - x) * sample + x * this.stages[off]
              this.stages[off] = lp
              y = this.cfg.base == 'hp' ? sample - lp : lp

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

          // FIR Decimation (3-tap Half-band)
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
    if (isNaN(output[0][0])) {
      this.stages.fill(0)
      this.fir.fill(0)
    }
  }
}
