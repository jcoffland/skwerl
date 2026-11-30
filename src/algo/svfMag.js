// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {butterQ, svfShape, isEQType} from './SVF.js'
import {ladderMix, ladderMode, clampK} from './Ladder.js'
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


// One band's magnitude response: the parameters resolved into everything the
// per-pixel evaluation needs, and then |H(f)| off that.
//
// Shared by every view that draws one -- a Filter's response curve, an EQ's
// summed curve and its per-band curves -- so a drawn curve is the filter that
// runs.  lp/hp/bp/notch use the analog prototype, which is what the TPT cascade
// approximates; ls/hs/bell evaluate the exact RBJ biquad the DSP builds.
//
// A LADDER is a family of its own (see ladderMag), and `mode` is what says so
// -- FilterMoog has that port and nothing else does.  Not the type, which a
// ladder and an SVF may both answer to: an `lp24` is an lp24 whoever is asked,
// and only the circuit behind it differs.
export function bandParams(type, freq, res, gain, mode) {
  // What the DSP runs: k clamped as Ladder clamps it, the four stage cutoffs a
  // spread mode warps separately, and the compensation as the gain it is
  if (mode != undefined) {
    const m = ladderMode(mode)
    const k = clampK(res)

    return {mix: ladderMix(type), freq, res: k, dc: m.dc, gain: 1 + m.comp * k,
      wc: (m.sp ?? [1, 1, 1, 1]).map(s => warp(freq * s))}
  }

  const [base, order] = svfShape(type)

  // The floor the DSP applies to its own res (see SVF.process): a section with
  // no Q at all is not a filter, and the curve has to be the one running
  res = Math.max(0.05, res)

  return {base, order, freq, res, gain, Qs: butterQ(order), wc: warp(freq),
    eq: isEQType(base) ? eqCoefs(base, freq, res, gain) : null}
}


export function bandMag(p, f) {
  if (p.mix) return ladderMag(p, f)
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


// A ladder's magnitude.  `res` IS the feedback gain k, and what comes out is a
// weighted sum of the cascade's five nodes -- the same weights the DSP mixes
// with (see Ladder.SHAPES).  The feedback is always from the fourth stage, so
// every shape shares one denominator:
//
//   H = g * SUM c_n * PROD_{i<=n} Hi / (1 + k * H1*H2*H3*H4),
//   Hi = 1 / (1 + j*r_i)
//
// Evaluated as complex partial products, since the four stages need not share
// a cutoff: with A_n = PROD_{i<=n} (1 + j*r_i), the numerator is SUM c_n * A4 /
// A_n and the denominator |A4 + k|, so one pass carrying A_n and the running
// sum answers whatever the weights are.
//
// EXACT on this axis rather than an approximation of the analog prototype, as
// the SVF's sections are: the DSP resolves its feedback with no delay, so the
// filter that runs is the bilinear image of the ladder this evaluates (see
// algo/Ladder.js).
//
// `g` is the loop's own compensation, 1 + comp*k.  It and the spread come from
// the mode table, so a mode tuned there moves this curve with it; what CANNOT
// reach here is a saturator, since a magnitude response is the small-signal
// behaviour and every saturator in Ladder has slope 1 there.
//
// At r = 0 a lowpass is (1+comp*k)/(1+k) -- the thinning a ladder has, as much
// of it as the mode leaves -- and a highpass is exactly zero, its weights
// summing to nothing where every node is worth the same.  Where the
// denominator reaches zero the filter oscillates, drawn as the infinity it is.
function ladderMag(p, f) {
  const w = warp(f)
  const c = p.mix
  let ar = 1, ai = 0             // A_n, the partial product
  let nr = c[0], ni = 0          // the numerator, as SUM c_n * A4 / A_n

  for (let i = 0; i < 4; i++) {
    const r  = w / p.wc[i]
    const re = ar - ai * r       // A_n *= (1 + j*r)
    ai = ai + ar * r
    ar = re
    // ...and every term already summed picks up that one stage's factor with
    // it, which is what leaves each divided by its own A_n at the end
    const mr = nr - ni * r
    const mi = ni + nr * r
    nr = mr + c[i + 1]
    ni = mi
  }

  // Carried to A4 as A4/A4 = 1, so the last term needs no product of its own
  const dr = ar + p.res
  const m  = p.gain * Math.sqrt((nr * nr + ni * ni) / (dr * dr + ai * ai))

  return p.dc ? m * dcMag(p.dc, f) : m
}


// The DC blocker an asymmetric model carries, y = x - x1 + R*y1: a zero at DC
// and a pole just inside it.  Evaluated as the discrete filter it is, at the
// display rate the EQ biquads use -- the droop it puts on the bottom of the
// drawn range is real, and at 5Hz it is -0.27dB at 20Hz.
function dcMag(fc, f) {
  const R  = 1 - 2 * Math.PI * fc / RATE
  const w  = 2 * Math.PI * f / RATE
  const cw = Math.cos(w)
  const sw = Math.sin(w)
  const nr = 1 - cw
  const dr = 1 - R * cw

  return Math.sqrt((nr * nr + sw * sw) / (dr * dr + R * R * sw * sw))
}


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
