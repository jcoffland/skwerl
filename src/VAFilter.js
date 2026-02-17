export default class VAFilter {
  constructor(chs = 2) {
    this.chs  = chs
    this.cfg  = {}
    this.configure({type: 'lp12', freq: 1000, res: 1, drive: 1, rate: 44100})
  }


  _updateCoeffs() {
    const w     = (2 * Math.PI * this.cfg.freq) / this.cfg.rate
    const cw    = Math.cos(w)
    const sw    = Math.sin(w)
    const alpha = sw / (2 * Math.max(0.01, this.cfg.res))
    let b0, b1, b2, a0, a1, a2

    switch (this.cfg.base) {
    case 'lp':
      b0 = (1 - cw) / 2; b1 = 1 - cw;  b2 = (1 - cw) / 2
      a0 = 1 + alpha;    a1 = -2 * cw; a2 = 1 - alpha
      break

    case 'hp':
      b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2
      a0 = 1 + alpha;    a1 = -2 * cw;   a2 = 1 - alpha
      break

    case 'bp':
      b0 = alpha;     b1 = 0;       b2 = -alpha
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
      break

    case 'notch':
      b0 = 1;         b1 = -2 * cw; b2 = 1
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
      break

    case 'peak':
      b0 = 1 + alpha; b1 = -2 * cw; b2 = 1 - alpha
      a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
      break
    }

    const x = Math.exp(-w)

    this.nextC = {
      b0: b0 / a0,
      b1: b1 / a0,
      b2: b2 / a0,
      a1: a1 / a0,
      a2: a2 / a0,
      oB: 1 - x,
      oA: -x
    }

    if (!this.prevC) this.prevC = this.nextC
  }


  _updateStages() {
    this.nStages = Math.ceil(this.cfg.poles / 2)
    this.stages  = new Float32Array(this.chs * this.nStages * 4)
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
    const updateStages = cfg.type != this.cfg.type

    Object.assign(this.cfg, cfg)

    if (cfg.type) {
      const [base, poles] = this.parseType(cfg.type)
      this.cfg.base  = base
      this.cfg.poles = poles
    }

    if (updateStages) this._updateStages()
    this._updateCoeffs()
  }


  process(input, output) {
    const isOnePole = this.cfg.poles & 1

    for (let i = 0; i < 128; i++) {
      // Interpolate parameter changes
      const r  = i / 128
      const b0 = this.prevC.b0 + (this.nextC.b0 - this.prevC.b0) * r
      const b1 = this.prevC.b1 + (this.nextC.b1 - this.prevC.b1) * r
      const b2 = this.prevC.b2 + (this.nextC.b2 - this.prevC.b2) * r
      const a1 = this.prevC.a1 + (this.nextC.a1 - this.prevC.a1) * r
      const a2 = this.prevC.a2 + (this.nextC.a2 - this.prevC.a2) * r
      const oB = this.prevC.oB + (this.nextC.oB - this.prevC.oB) * r
      const oA = this.prevC.oA + (this.nextC.oA - this.prevC.oA) * r

      for (let ch = 0; ch < this.chs; ch++) {
        let sample = input[ch][i] * this.cfg.drive

        for (let stage = 0; stage < this.nStages; stage++) {
          const off = (ch * this.nStages + stage) * 4
          let y = 0

          if (isOnePole && stage == this.nStages - 1)
            this.stages[off] = y = oB * sample - oA * this.stages[off]

          else {
            const x1 = this.stages[off + 0], x2 = this.stages[off + 1]
            const y1 = this.stages[off + 2], y2 = this.stages[off + 3]
            y   = b0 * sample + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2

            this.stages[off + 0] = sample
            this.stages[off + 1] = x1
            this.stages[off + 2] = y
            this.stages[off + 3] = y1
          }

          sample = Math.tanh(y)
        }

        output[ch][i] = sample
      }
    }

    this.prevC = this.nextC
  }
}
