const DENORM = 1e-15   // bipolar dither keeping IIR states out of denormals
const SMOOTH = 3e-4    // param-smoothing time constant (s); short = FM-ready


// Butterworth 2-pole section Q-factors for a given order (shared with the UI's
// response display so the drawn curve matches the DSP)
export function butterQ(order) {
  const Q = []
  for (let k = 1; k <= Math.floor(order / 2); k++) {
    const theta = Math.PI * (2 * k - 1) / (2 * order) + Math.PI / 2
    Q.push(-0.5 / Math.cos(theta))
  }
  return Q
}


// Topology-preserving-transform state-variable filter (cytomic form, verified
// against the canonical SVF).  Resonant modes (lp/hp/bp/notch) run through
// cascaded 2-pole TPT sections at 1x; higher-order lp/hp use Butterworth
// per-section Q (res scales the last section, so res=1 is maximally flat).  A
// post-filter tanh drive (locally 2x-oversampled) crossfades in above drive=1,
// so the filter is transparent at default and has no switching discontinuity.
// Shelf/bell are linear RBJ biquads (no drive).
export default class SVF {
  constructor() {
    this.ic1   = new Float32Array(_CHS_ * 2)   // 2-pole section states
    this.ic2   = new Float32Array(_CHS_ * 2)
    this.op    = new Float32Array(_CHS_)        // one-pole state (odd orders)
    this.bq    = new Float32Array(_CHS_ * 4)    // EQ biquad DF-I state
    this.zPrev = new Float32Array(_CHS_)        // drive-OS upsampler state
    this.sPrev = new Float32Array(_CHS_)        // drive-OS decimator state
    this._order = -1
    this.first  = true
  }


  reset() {
    this.ic1.fill(0)
    this.ic2.fill(0)
    this.op.fill(0)
    this.bq.fill(0)
    this.zPrev.fill(0)
    this.sPrev.fill(0)
    this.first = true
  }


  // Butterworth section Q-factors for the current order, cached
  butter(order) {
    if (this._order == order) return
    this._order = order
    this._Q = butterQ(order)
  }


  process(input, output, base, order, fA, rA, dA, gA, rate) {
    if (this.first) {
      this.first = false
      this.freq  = fA[0]
      this.res   = rA[0]
      this.drive = dA[0]
      this.gain  = gA[0]
    }

    if (base == 'ls' || base == 'hs' || base == 'bell')
      return this.processEQ(input, output, base, fA, rA, gA, rate)

    const resAsQ  = base == 'bp' || base == 'notch'
    const canDrv  = base == 'lp' || base == 'hp' || base == 'bp'
    let nSec, onePole

    if (resAsQ) {nSec = 1; onePole = false}
    else {this.butter(order); nSec = this._Q.length; onePole = (order & 1) == 1}

    const sm = 1 - Math.exp(-1 / (rate * SMOOTH))

    for (let i = 0; i < _BLOCK_; i++) {
      this.freq  += (fA[i] - this.freq) * sm
      this.res    = Math.max(0.05, this.res + (rA[i] - this.res) * sm)
      this.drive += (dA[i] - this.drive) * sm

      const g   = Math.tan(Math.PI * Math.min(this.freq, rate * 0.49) / rate)
      const wgt = canDrv ? Math.min(1, Math.max(0, this.drive - 1)) : 0
      const dn  = (i & 1) ? DENORM : -DENORM

      for (let ch = 0; ch < _CHS_; ch++) {
        let s = input[ch][i] + dn

        for (let sec = 0; sec < nSec; sec++) {
          const Q  = resAsQ ? this.res
            : (sec == nSec - 1 ? this._Q[sec] * this.res : this._Q[sec])
          const k  = 1 / Q
          const a1 = 1 / (1 + g * (g + k))
          const a2 = g * a1
          const a3 = g * a2
          const j  = ch * 2 + sec
          const c1 = this.ic1[j]
          const c2 = this.ic2[j]
          const v3 = s - c2
          const v1 = a1 * c1 + a2 * v3
          const v2 = c2 + a2 * c1 + a3 * v3
          this.ic1[j] = 2 * v1 - c1
          this.ic2[j] = 2 * v2 - c2
          // bp uses the unity-peak output (k*v1) so res sets width, not level
          s = base == 'lp' ? v2 : base == 'hp' ? s - k * v1 - v2
            : base == 'bp' ? k * v1 : s - k * v1
        }

        if (onePole) {
          const G  = g / (1 + g)
          const v  = (s - this.op[ch]) * G
          const lp = v + this.op[ch]
          this.op[ch] = lp + v
          s = base == 'hp' ? s - lp : lp
        }

        // Post-filter saturation, 2x-oversampled, crossfaded by drive (>1).
        // Below drive=1 the crossfade discards it entirely, so skip the four
        // tanh per sample it costs.  The states carry `dry` forward: `wgt`
        // lifts off zero gradually (drive is smoothed), and at that point
        // drive is ~1 where tanh(x*drive) ~ x, so the handover is continuous.
        const dry = s
        if (!wgt) {
          this.zPrev[ch] = this.sPrev[ch] = dry
          output[ch][i]  = dry
          continue
        }

        const mid = (dry + this.zPrev[ch]) * 0.5
        this.zPrev[ch] = dry
        const a   = Math.tanh(mid * this.drive)
        const b   = Math.tanh(dry * this.drive)
        const wet = (a + this.sPrev[ch]) * 0.5
        this.sPrev[ch] = b
        output[ch][i] = dry + (wet - dry) * wgt
      }
    }
  }


  // Linear RBJ shelf/bell (no drive, no oversampling)
  processEQ(input, output, base, fA, rA, gA, rate) {
    const sm = 1 - Math.exp(-1 / (rate * SMOOTH))

    for (let i = 0; i < _BLOCK_; i++) {
      this.freq += (fA[i] - this.freq) * sm
      this.res   = Math.max(0.05, this.res + (rA[i] - this.res) * sm)
      this.gain += (gA[i] - this.gain) * sm

      const w  = 2 * Math.PI * Math.min(this.freq, rate * 0.49) / rate
      const cw = Math.cos(w)
      const sw = Math.sin(w)
      const A  = Math.pow(10, this.gain / 40)
      let b0, b1, b2, a0, a1, a2

      if (base == 'bell') {
        const alpha = sw / (2 * this.res)
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A
        a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A

      } else {
        const sq    = Math.sqrt(A)
        const alpha = (sw / 2) *
          Math.sqrt(Math.max(0, (A + 1 / A) * (1 / this.res - 1) + 2))

        if (base == 'ls') {
          b0 = A * ((A + 1) - (A - 1) * cw + 2 * sq * alpha)
          b1 = 2 * A * ((A - 1) - (A + 1) * cw)
          b2 = A * ((A + 1) - (A - 1) * cw - 2 * sq * alpha)
          a0 = (A + 1) + (A - 1) * cw + 2 * sq * alpha
          a1 = -2 * ((A - 1) + (A + 1) * cw)
          a2 = (A + 1) + (A - 1) * cw - 2 * sq * alpha

        } else {
          b0 = A * ((A + 1) + (A - 1) * cw + 2 * sq * alpha)
          b1 = -2 * A * ((A - 1) + (A + 1) * cw)
          b2 = A * ((A + 1) + (A - 1) * cw - 2 * sq * alpha)
          a0 = (A + 1) - (A - 1) * cw + 2 * sq * alpha
          a1 = 2 * ((A - 1) - (A + 1) * cw)
          a2 = (A + 1) - (A - 1) * cw - 2 * sq * alpha
        }
      }

      const dn = (i & 1) ? DENORM : -DENORM
      for (let ch = 0; ch < _CHS_; ch++) {
        const o = ch * 4
        const x = input[ch][i] + dn
        const y = (b0 * x + b1 * this.bq[o] + b2 * this.bq[o + 1] -
          a1 * this.bq[o + 2] - a2 * this.bq[o + 3]) / a0
        this.bq[o + 1] = this.bq[o]
        this.bq[o]     = x
        this.bq[o + 3] = this.bq[o + 2]
        this.bq[o + 2] = y
        output[ch][i]  = y
      }
    }
  }
}
