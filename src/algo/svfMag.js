import {butterQ, svfShape, isEQType} from './SVF.js'
import {shelfExp, shelfSlope} from './rbj.js'

// The display rate the EQ biquads are evaluated at.  A biquad's response is a
// function of f/rate, so a curve drawn at one rate and a filter running at
// another disagree above a few kHz -- which is a display artefact and not worth
// a message from the worker to correct.
const RATE = 48000

// The band a response is drawn over, wherever it is drawn -- a filter's curve,
// an EQ's, and the EQ preview in the library
export const FMIN = 20
export const FMAX = 20000


// The prewarped axis the TPT filter is built on, which is the axis its response
// has to be drawn on.  Plotting r = f/fc instead is the ANALOG prototype, and
// the bilinear transform does not agree with it towards Nyquist: a 1kHz lp12
// measures 4.2dB below that curve at 12kHz, and an lp24 8.4dB.  Same expression
// as SVF.warp, from Math rather than from its table -- this runs per pixel, not
// per sample.
const warp = f => Math.tan(Math.PI * Math.min(f, RATE * 0.49) / RATE)


// One SVF band's magnitude response: the parameters resolved into everything
// the per-pixel evaluation needs, and then |H(f)| off that.
//
// Shared by every view that draws one -- a Filter's response curve, an EQ's
// summed curve and its per-band curves -- so a drawn curve is the filter that
// runs.  lp/hp/bp/notch use the analog prototype, which is what the TPT cascade
// approximates; ls/hs/bell evaluate the exact RBJ biquad the DSP builds.
export function bandParams(type, freq, res, gain) {
  const [base, order] = svfShape(type)

  return {base, order, freq, res, gain, Qs: butterQ(order), wc: warp(freq),
    eq: isEQType(base) ? eqCoefs(base, freq, res, gain) : null}
}


export function bandMag(p, f) {
  if (p.eq) return eqMag(p.eq, f)

  const r = warp(f) / p.wc
  if (p.base == 'bp' || p.base == 'notch') return sect(p.base, r, p.res)

  let m = 1
  const Qs = p.Qs
  for (let i = 0; i < Qs.length; i++)
    m *= sect(p.base, r, i == Qs.length - 1 ? Qs[i] * p.res : Qs[i])
  if (p.order & 1) m *= onePole(p.base, r)

  return m
}


export const bandDb = (p, f) => 20 * Math.log10(Math.max(1e-6, bandMag(p, f)))


// RBJ coefficients for the shelf/bell modes, exactly as SVF.processEQ builds
// them
function eqCoefs(base, freq, res, gain) {
  const w  = 2 * Math.PI * Math.min(freq, RATE * 0.49) / RATE
  const cw = Math.cos(w)
  const sw = Math.sin(w)
  const A  = Math.pow(10, gain / 40)

  if (base == 'bell') {
    const al = sw / (2 * res)
    return {b0: 1 + al * A, b1: -2 * cw, b2: 1 - al * A,
      a0: 1 + al / A, a1: -2 * cw, a2: 1 - al / A}
  }

  const sq = Math.sqrt(A)
  const k  = A + 1 / A
  const al = (sw / 2) * shelfSlope(k, shelfExp(k), res)

  if (base == 'ls') return {
    b0: A * ((A + 1) - (A - 1) * cw + 2 * sq * al),
    b1: 2 * A * ((A - 1) - (A + 1) * cw),
    b2: A * ((A + 1) - (A - 1) * cw - 2 * sq * al),
    a0: (A + 1) + (A - 1) * cw + 2 * sq * al,
    a1: -2 * ((A - 1) + (A + 1) * cw),
    a2: (A + 1) + (A - 1) * cw - 2 * sq * al}

  return {
    b0: A * ((A + 1) + (A - 1) * cw + 2 * sq * al),
    b1: -2 * A * ((A - 1) + (A + 1) * cw),
    b2: A * ((A + 1) + (A - 1) * cw - 2 * sq * al),
    a0: (A + 1) - (A - 1) * cw + 2 * sq * al,
    a1: 2 * ((A - 1) - (A + 1) * cw),
    a2: (A + 1) - (A - 1) * cw - 2 * sq * al}
}


function eqMag(c, f) {
  const w  = 2 * Math.PI * f / RATE
  const nr = c.b0 + c.b1 * Math.cos(w) + c.b2 * Math.cos(2 * w)
  const ni = -(c.b1 * Math.sin(w) + c.b2 * Math.sin(2 * w))
  const dr = c.a0 + c.a1 * Math.cos(w) + c.a2 * Math.cos(2 * w)
  const di = -(c.a1 * Math.sin(w) + c.a2 * Math.sin(2 * w))

  return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
}


// Analog 2-pole section magnitude, r = f/fc
function sect(base, r, Q) {
  const rr = r * r
  const d  = Math.sqrt((1 - rr) * (1 - rr) + (r / Q) * (r / Q))
  if (base == 'lp') return 1 / d
  if (base == 'hp') return rr / d
  if (base == 'bp') return (r / Q) / d
  return Math.abs(1 - rr) / d          // notch
}


// The extra one-pole an odd order carries
function onePole(base, r) {
  const d = Math.sqrt(1 + r * r)
  return base == 'hp' ? r / d : 1 / d
}
