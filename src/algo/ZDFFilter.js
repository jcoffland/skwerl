export default class ZDFFilter {
  constructor(chs = 2) {
    this.chs    = chs
    this.cfg    = {}
    this.tgt    = {}
    this.s1     = new Float32Array(chs * 4)
    this.s2     = new Float32Array(chs * 4)
    this.lastIn = new Float32Array(chs)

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
      this.nStages   = Math.ceil(poles / 2)
    }
  }


  process(input, output) {
    const rate   = this.cfg.rate * 2 // Internal 2x rate
    const isOneP = this.cfg.poles & 1

    for (let i = 0; i < _BLOCK_; i++) {
      // Smooth parameters
      this.cfg.freq  = this.cfg.freq  * 0.99 + this.tgt.freq  * 0.01
      this.cfg.res   = this.cfg.res   * 0.99 + this.tgt.res   * 0.01
      this.cfg.drive = this.cfg.drive * 0.99 + this.tgt.drive * 0.01

      // TPT Coefficients for 2x rate
      const g  = Math.tan(Math.PI * this.cfg.freq / rate)
      const k  = 1 / Math.max(0.1, this.cfg.res)
      const a1 = 1 / (1 + g * (g + k))
      const a2 = g * a1
      const a3 = g * a2

      // Automatic Gain Compensation
      const agc = Math.pow(0.33, this.cfg.poles)

      for (let ch = 0; ch < this.chs; ch++) {
        const curIn = input[ch][i] * this.cfg.drive * agc
        const midIn = (curIn + this.lastIn[ch]) * 0.5
        let outSum  = 0

        // Process two sub-samples (Oversampling loop)
        for (const smp of [midIn, curIn]) {
          let s = smp

          for (let st = 0; st < this.nStages; st++) {
            const idx = ch * this.nStages + st
            let y = 0

            if (isOneP && st === this.nStages - 1) {
              const G  = g / (1 + g)
              const v  = (s - this.s1[idx]) * G
              const lp = v + this.s1[idx]

              this.s1[idx] = lp + v
              y = this.cfg.base == 'hp' ? s - lp : lp

            } else {
              const v1 = a1 * this.s1[idx] + a2 * s - a3 * this.s2[idx]
              const v2 = this.s2[idx] + g * v1
              this.s1[idx] = 2 * v1 - this.s1[idx]
              this.s2[idx] = 2 * v2 - this.s2[idx]

              switch (this.cfg.base) {
              case 'lp':    y = v2;                     break
              case 'hp':    y = s - k * v1 - v2;        break
              case 'bp':    y = v1;                     break
              case 'notch': y = s - k * v1;             break
              case 'peak':  y = v2 - (s - k * v1 - v2); break
              }
            }

            s = y
          }

          outSum += Math.tanh(s) * 0.8
        }

        this.lastIn[ch] = curIn
        output[ch][i]   = outSum * 0.5 // Decimate
      }
    }
  }
}
