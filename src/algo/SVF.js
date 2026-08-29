import {shelfExp, shelfSlope} from './rbj.js'

const DENORM = 1e-15   // bipolar dither keeping IIR states out of denormals
const SMOOTH = 3e-4    // param-smoothing time constant (s); short = FM-ready

// Modes as numbers: the cascade picks its output per sample, and a string
// compare there costs more than the arithmetic around it
const LP = 0, HP = 1, BP = 2, NOTCH = 3, BELL = 4, LS = 5, HS = 6
const MODE = {lp: LP, hp: HP, bp: BP, notch: NOTCH, bell: BELL, ls: LS, hs: HS}

// Block scratch, shared by every instance: the audio thread runs one process()
// at a time and none of this outlives the call.  f64 throughout, because these
// hold values the sample loop used to carry in a register.
const G  = new Float64Array(_BLOCK_)       // tan(pi f / rate) per sample
const RS = new Float64Array(_BLOCK_)       // smoothed res
const DR = new Float64Array(_BLOCK_)       // smoothed drive
const CF = new Float64Array(_BLOCK_ * 4)   // k, a1, a2, a3 per sample
const EC = new Float64Array(_BLOCK_ * 6)   // b0, b1, b2, a0, a1, a2 per sample
const SC = []                              // one stage's output to the next
for (let ch = 0; ch < _CHS_; ch++) SC.push(new Float64Array(_BLOCK_))


// Is the smoother at its fixed point?  There the update rounds to nothing, so
// every sample of a block with a constant target gives the same coefficients --
// computing one set is then not an approximation but the same arithmetic done
// once.  Reached ~4 blocks after a parameter moves.
const atRest = (v, target, sm, lo = -Infinity) =>
  Math.max(lo, v + (target - v) * sm) == v


// tan and tanh from tables rather than Math: both run per sample, both are
// smooth, and linear interpolation over enough entries lands well under what
// the f32 output keeps.  Built here rather than with util's `LUT`, which holds
// f32 -- tan is steep enough at the top of the range to want the f64.  One
// entry past the end so the top of the range interpolates in bounds.
function table(fn, top, n) {
  const t = new Float64Array(n + 2)
  for (let i = 0; i < t.length; i++) t[i] = fn(i * top / n)
  return t
}

const TAN_N  = 8192
const TAN_K  = TAN_N / 0.49            // f / rate -> table position
const TAN    = table(Math.tan, Math.PI * 0.49, TAN_N)
const TANH_TOP = 9                     // where tanh is 1 to within 3.0e-8
const TANH_N   = 8192
const TANH_K   = TANH_N / TANH_TOP
const TANH     = table(Math.tanh, TANH_TOP, TANH_N)


// The TPT frequency warp.  Also used on the block-constant path, which is the
// point: the two must agree, or a filter would shift cutoff a hair every time
// its smoother settled.  Error is 8.9e-6 relative at the top of the range,
// where tan is steepest, and 3.5e-8 below 16 kHz.
const warp = (f, rate) => {
  const p = Math.min(f, rate * 0.49) * TAN_K / rate
  const i = p | 0
  return TAN[i] + (TAN[i + 1] - TAN[i]) * (p - i)
}


// tanh is odd, and flat enough past the top of the table to stop there
const tanh = x => {
  const a = x < 0 ? -x : x
  const p = TANH_TOP < a ? TANH_N : a * TANH_K
  const i = p | 0
  const y = TANH[i] + (TANH[i + 1] - TANH[i]) * (p - i)
  return x < 0 ? -y : y
}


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
//
// A block runs as one pass per stage rather than one pass per sample, so the
// filter states stay in registers and the coefficients are built once for both
// channels instead of once per channel per sample.  Stages hand off through SC
// in f64 and the states round to f32 where they are stored, which is where the
// per-sample form rounded them too -- so the output is unchanged.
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


  // `constIn` says which of the caller's freq/res/drive/gain hold one value
  // for the whole block, per port -- which, with the smoother at its fixed
  // point, is what lets a coefficient term be built once.  See atRest.
  process(input, output, base, order, fA, rA, dA, gA, rate, constIn) {
    if (this.first) {
      this.first = false
      this.freq  = fA[0]
      this.res   = rA[0]
      this.drive = dA[0]
      this.gain  = gA[0]
    }

    if (base == 'ls' || base == 'hs' || base == 'bell')
      return this.processEQ(input, output, base, fA, rA, gA, rate, constIn)

    const resAsQ = base == 'bp' || base == 'notch'
    const canDrv = base == 'lp' || base == 'hp' || base == 'bp'
    const mode   = MODE[base]
    let nSec, onePole

    if (resAsQ) {nSec = 1; onePole = false}
    else {this.butter(order); nSec = this._Q.length; onePole = (order & 1) == 1}

    const sm    = 1 - Math.exp(-1 / (rate * SMOOTH))
    const restF = constIn.freq  && atRest(this.freq, fA[0], sm)
    const restR = constIn.res   && atRest(this.res, rA[0], sm, 0.05)
    const restD = constIn.drive && atRest(this.drive, dA[0], sm)
    let drv

    // A loop each, because the three settle separately: a swept cutoff over an
    // untouched drive knob still decides the drive once.  A settled parameter
    // fills index 0 alone and its readers take a stride of zero.  The smoothed
    // value is a local across the loop -- it is read and written every sample,
    // and a property store there is not free.
    if (restF) G[0] = warp(this.freq, rate)
    else {
      let f = this.freq

      for (let i = 0; i < _BLOCK_; i++) {
        f += (fA[i] - f) * sm
        G[i] = warp(f, rate)
      }

      this.freq = f
    }

    if (restR) RS[0] = this.res
    else {
      let r = this.res

      for (let i = 0; i < _BLOCK_; i++) {
        r = Math.max(0.05, r + (rA[i] - r) * sm)
        RS[i] = r
      }

      this.res = r
    }

    if (restD) {
      DR[0] = this.drive
      drv   = canDrv && 1 < this.drive

    } else {
      let d = this.drive
      let hot = false

      for (let i = 0; i < _BLOCK_; i++) {
        d += (dA[i] - d) * sm
        DR[i] = d
        if (1 < d) hot = true
      }

      this.drive = d
      drv = canDrv && hot
    }

    // Which pass writes the output: everything before the last one hands off
    // through SC, so no intermediate is rounded to f32
    const once   = restF && restR   // one coefficient set for the whole block
    const nStage = nSec + (onePole ? 1 : 0) + (drv ? 1 : 0)
    let stage = 0

    for (let sec = 0; sec < nSec; sec++) {
      this.coefs(sec, nSec, resAsQ, restF, restR)
      const first = !stage
      this.section(input, output, sec, mode, once, first, ++stage == nStage)
    }

    if (onePole) {
      const first = !stage
      this.pole(input, output, mode, restF, first, ++stage == nStage)
    }

    if (drv) this.saturate(output, restD)
    else for (let ch = 0; ch < _CHS_; ch++)
      this.zPrev[ch] = this.sPrev[ch] = output[ch][_BLOCK_ - 1]
  }


  // One section's coefficients.  A settled parameter reads at stride zero, so
  // this builds one set when both have settled and 128 otherwise.
  coefs(sec, nSec, resAsQ, restF, restR) {
    const Qb   = resAsQ ? 0 : this._Q[sec]
    const last = sec == nSec - 1
    const fS   = restF ? 0 : 1
    const rS   = restR ? 0 : 1
    const n    = restF && restR ? 1 : _BLOCK_

    for (let i = 0; i < n; i++) {
      const res = RS[i * rS]
      const Q  = resAsQ ? res : (last ? Qb * res : Qb)
      const k  = 1 / Q
      const g  = G[i * fS]
      const a1 = 1 / (1 + g * (g + k))
      const a2 = g * a1
      const o  = i * 4
      CF[o]     = k
      CF[o + 1] = a1
      CF[o + 2] = a2
      CF[o + 3] = g * a2
    }
  }


  // One 2-pole TPT section over the block, both channels
  section(input, output, sec, mode, once, first, last) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const src = first ? input[ch] : SC[ch]
      const dst = last ? output[ch] : SC[ch]
      const j   = ch * 2 + sec
      let c1 = this.ic1[j]
      let c2 = this.ic2[j]

      for (let i = 0; i < _BLOCK_; i++) {
        const s  = first ? src[i] + ((i & 1) ? DENORM : -DENORM) : src[i]
        const o  = once ? 0 : i * 4
        const k  = CF[o]
        const a1 = CF[o + 1]
        const a2 = CF[o + 2]
        const a3 = CF[o + 3]
        const v3 = s - c2
        const v1 = a1 * c1 + a2 * v3
        const v2 = c2 + a2 * c1 + a3 * v3
        // The states live in an f32 array, so they round here as they did there
        c1 = Math.fround(2 * v1 - c1)
        c2 = Math.fround(2 * v2 - c2)
        // bp uses the unity-peak output (k*v1) so res sets width, not level
        dst[i] = mode == LP ? v2 : mode == HP ? s - k * v1 - v2
          : mode == BP ? k * v1 : s - k * v1
      }

      this.ic1[j] = c1
      this.ic2[j] = c2
    }
  }


  // The extra one-pole an odd order needs
  pole(input, output, mode, restF, first, last) {
    const cg = restF ? G[0] / (1 + G[0]) : 0

    for (let ch = 0; ch < _CHS_; ch++) {
      const src = first ? input[ch] : SC[ch]
      const dst = last ? output[ch] : SC[ch]
      let op = this.op[ch]

      for (let i = 0; i < _BLOCK_; i++) {
        const s  = first ? src[i] + ((i & 1) ? DENORM : -DENORM) : src[i]
        const g  = restF ? cg : G[i] / (1 + G[i])
        const v  = (s - op) * g
        const lp = v + op
        op = Math.fround(lp + v)
        dst[i] = mode == HP ? s - lp : lp
      }

      this.op[ch] = op
    }
  }


  // Post-filter saturation, 2x-oversampled, crossfaded by drive (>1).  Below
  // drive=1 the crossfade discards it entirely, so the whole pass is skipped
  // and the states are left carrying `dry`: `wgt` lifts off zero gradually
  // (drive is smoothed), and at that point drive is ~1 where tanh(x*drive) ~ x,
  // so the handover is continuous.  Every mode that can drive has a stage
  // before it, so this one always reads SC.
  saturate(output, restD) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const src = SC[ch]
      const dst = output[ch]
      let z  = this.zPrev[ch]
      let sp = this.sPrev[ch]

      for (let i = 0; i < _BLOCK_; i++) {
        const dry   = src[i]
        const drive = restD ? DR[0] : DR[i]
        const wgt   = Math.min(1, Math.max(0, drive - 1))

        if (!wgt) {
          z = sp = Math.fround(dry)
          dst[i] = dry
          continue
        }

        const mid = (dry + z) * 0.5
        z = Math.fround(dry)
        const a   = tanh(mid * drive)
        const b   = tanh(dry * drive)
        const wet = (a + sp) * 0.5
        sp = Math.fround(b)
        dst[i] = dry + (wet - dry) * wgt
      }

      this.zPrev[ch] = z
      this.sPrev[ch] = sp
    }
  }


  // Linear RBJ shelf/bell (no drive, no oversampling).  cos/sin follow freq
  // alone and pow/sqrt follow gain alone, so each is lifted out of the loop as
  // soon as its own parameter settles: a swept cutoff over an untouched gain
  // knob pays for the trig and nothing else.
  processEQ(input, output, base, fA, rA, gA, rate, constIn) {
    const sm   = 1 - Math.exp(-1 / (rate * SMOOTH))
    const mode = MODE[base]
    const bell = mode == BELL

    if (!(constIn.gain && atRest(this.gain, gA[0], sm)))
      return this.eqMoving(mode, input, output, fA, rA, gA, rate, sm)

    // Gain has settled, so A and the shelf slope are the block's; what is left
    // is the trig, and that goes too once freq has settled
    const restF = constIn.freq && atRest(this.freq, fA[0], sm)
    const restR = constIn.res  && atRest(this.res, rA[0], sm, 0.05)
    const once  = restF && restR
    const fixed = restR && !bell

    let f  = this.freq
    let r  = this.res
    let cw = 0, sw = 0, slope = 0
    const A  = Math.pow(10, this.gain / 40)
    const sq = bell ? 0 : Math.sqrt(A)
    const k  = bell ? 0 : A + 1 / A       // the slope map follows gain alone,
    const e  = bell ? 0 : shelfExp(k)     // which has settled by here

    if (restF) {
      const w = omega(f, rate)
      cw = Math.cos(w)
      sw = Math.sin(w)
    }

    if (fixed) slope = shelfSlope(k, e, r)

    if (once) {
      const alpha = bell ? sw / (2 * r) : (sw / 2) * slope
      eqCoefs(mode, cw, A, sq, alpha, 0)

    } else
      for (let i = 0; i < _BLOCK_; i++) {
        if (!restF) {
          f += (fA[i] - f) * sm
          const w = omega(f, rate)
          cw = Math.cos(w)
          sw = Math.sin(w)
        }

        if (!restR) r = Math.max(0.05, r + (rA[i] - r) * sm)

        const alpha = bell ? sw / (2 * r)
          : (sw / 2) * (fixed ? slope : shelfSlope(k, e, r))
        eqCoefs(mode, cw, A, sq, alpha, i * 6)
      }

    this.freq = f
    this.res  = r          // gain is at its fixed point, so it has not moved
    this.biquad(input, output, once)
  }


  // A block whose gain is still moving drags every other term with it, so
  // there is nothing to lift out and this stays the plain pass it always was.
  // Kept out of processEQ because folding it in there made one function of
  // three shapes, and the compiler served all of them worse for it.
  eqMoving(mode, input, output, fA, rA, gA, rate, sm) {
    let f  = this.freq
    let r  = this.res
    let gn = this.gain

    for (let i = 0; i < _BLOCK_; i++) {
      f += (fA[i] - f) * sm
      r  = Math.max(0.05, r + (rA[i] - r) * sm)
      gn += (gA[i] - gn) * sm
      eqCoefsAll(mode, f, r, gn, rate, i * 6)
    }

    this.freq = f
    this.res  = r
    this.gain = gn
    this.biquad(input, output, false)
  }


  // DF-I biquad over the block, from one coefficient set or from 128
  biquad(input, output, once) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const inb = input[ch]
      const out = output[ch]
      const b   = ch * 4
      let x1 = this.bq[b]
      let x2 = this.bq[b + 1]
      let y1 = this.bq[b + 2]
      let y2 = this.bq[b + 3]

      for (let i = 0; i < _BLOCK_; i++) {
        const o = once ? 0 : i * 6
        const x = inb[i] + ((i & 1) ? DENORM : -DENORM)
        const y = (EC[o] * x + EC[o + 1] * x1 + EC[o + 2] * x2 -
          EC[o + 4] * y1 - EC[o + 5] * y2) / EC[o + 3]
        x2 = x1
        x1 = Math.fround(x)
        y2 = y1
        y1 = Math.fround(y)
        out[i] = y
      }

      this.bq[b]     = x1
      this.bq[b + 1] = x2
      this.bq[b + 2] = y1
      this.bq[b + 3] = y2
    }
  }
}


// The EQ's angular frequency.  The shelf's slope term is in algo/rbj.js, since
// the biquad filter and the view that draws both of them need the same answer.
const omega = (f, rate) => 2 * Math.PI * Math.min(f, rate * 0.49) / rate


// Every term derived from scratch: the shape for a block whose gain is still
// moving, since the others all follow it
function eqCoefsAll(mode, freq, res, gain, rate, o) {
  const w    = omega(freq, rate)
  const sw   = Math.sin(w)
  const A    = Math.pow(10, gain / 40)
  const bell = mode == BELL
  const k    = A + 1 / A
  const alpha = bell ? sw / (2 * res)
    : (sw / 2) * shelfSlope(k, shelfExp(k), res)
  eqCoefs(mode, Math.cos(w), A, bell ? 0 : Math.sqrt(A), alpha, o)
}


// RBJ coefficients from terms the caller derived, into EC at `o`.  Split that
// way because each of them follows a different parameter -- see processEQ.
function eqCoefs(mode, cw, A, sq, alpha, o) {
  let b0, b1, b2, a0, a1, a2

  if (mode == BELL) {
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A
    a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A

  } else if (mode == LS) {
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

  EC[o]     = b0
  EC[o + 1] = b1
  EC[o + 2] = b2
  EC[o + 3] = a0
  EC[o + 4] = a1
  EC[o + 5] = a2
}
