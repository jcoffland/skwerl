export default class BiquadFilter {
  constructor(chs = 2) {
    this.chs = chs
    this.cfg = {}
    this.tgt = {}
    this.configure({type: 'lp12', freq: 1000, res: 1, drive: 1, rate: 44100})
  }


  parseType(type) {
    switch (type) {
      case 'lp6':   return ['lp',    1]
      case 'lp12':  return ['lp',    2]
      case 'lp18':  return ['lp',    3]
      case 'lp24':  return ['lp',    4]
      case 'hp6':   return ['hp',    1]
      case 'hp12':  return ['hp',    2]
      case 'hp18':  return ['hp',    3]
      case 'hp24':  return ['hp',    4]
      case 'bp6':   return ['bp',    1]
      case 'bp12':  return ['bp',    2]
      case 'bp18':  return ['bp',    3]
      case 'bp24':  return ['bp',    4]
      case 'notch': return ['notch', 2]
      case 'peak':  return ['peak',  2]
      default: throw TypeError(`Invalid filter type ${type}`)
    }
  }


  configure(cfg) {
    for (const key of ['freq', 'res', 'drive'])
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
      this.stages    = new Float32Array(this.chs * this.nStages * 4)
    }
  }


  process(input, output) {
    let a0, a1, a2, b0, b1, b2, alpha, x
    const isOnePole = this.cfg.poles & 1

    const fStep = 1 //20000 / (this.rate * 1) // 20kHz sweep in 200ms

    for (let i = 0; i < 128; i++) {
      // Interpolate parameters, log slew for freq
      const slew = 0.0001
      const fRatio = this.tgt.freq / this.cfg.freq
      if (1 + slew < fRatio)      this.cfg.freq *= 1 + slew // Glide up
      else if (fRatio < 1 - slew) this.cfg.freq *= 1 - slew // Glide down
      else                        this.cfg.freq = this.tgt.freq

      const r = 0.99
      const drive = this.cfg.drive * r + this.tgt.drive * (1 - r)
      const res   = this.cfg.res   * r + this.tgt.res   * (1 - r)

      const freq = this.cfg.freq
      this.cfg.drive = drive
      this.cfg.res   = res

      // Gain compensation: boosts signal as poles/resonance increase
      const comp  = 1 + (res * 0.1 * this.nStages)

      // Calculate coefficients once per sample
      const w  = (2 * Math.PI * freq) / this.cfg.rate
      const cw = Math.cos(w)
      const sw = Math.sin(w)

      if (isOnePole && stage == this.nStages - 1) x = Math.exp(-w)
      else {
        alpha = sw / (2 * Math.max(0.01, res))
        a0    = 1 + alpha
        a1    = -2 * cw
        a2    = 1 - alpha

        switch (this.cfg.base) {
        case 'lp': b0 = (1 - cw) / 2; b1 = 1 - cw;  b2 = (1 - cw) / 2; break
        case 'hp': b0 = (1 + cw) / 2; b1 = -1 - cw; b2 = (1 + cw) / 2; break
        case 'bp': b0 = alpha;        b1 = 0;       b2 = -alpha;       break
        case 'notch': b0 = 1;         b1 = -2 * cw; b2 = 1;            break
        case 'peak': b0 = 1 + alpha;  b1 = -2 * cw; b2 = 1 - alpha;    break
        }
      }

      for (let ch = 0; ch < this.chs; ch++) {
        let sample  = input[ch][i] * drive * comp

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

          sample = Math.tanh(y)
        }

        output[ch][i] = sample
      }
    }
  }
}
