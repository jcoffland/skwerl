// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A distortion curve authored as harmonic amplitudes.
//
// T_k(cos t) = cos kt, so a unit sine driven into the Chebyshev polynomial T_k
// comes out as harmonic k and nothing else.  A bag of coefficients therefore IS
// a harmonic spectrum -- bar k is harmonic k, for a 0 dB sine in -- and the
// curve it draws is the sum of them.  Shared by the Distortion component's DSP
// and its bar editor, as CurveShape is shared by Curve and its own.
//
// The basis is defined on -1..1 and nowhere else, so that is the curve's domain.
// Past either end the curve is CONTINUED at its own end slope, capped at unit
// gain -- so the identity is a wire at any level and a clipper still clips (see
// readLut, which is where that matters and why).  Never the polynomial itself,
// which runs away outside the domain.
//
// What a coefficient bag cannot hold is a CORNER.  32 terms ring either side of
// one, by however sharp it is: a moderate clipper by well under a percent, a
// near-square by about ten.  So every curve authored here is a smooth one, and
// `fejer` trades what ripple there is for a softer knee.
//
// Blending is the reason it is worth authoring this way.  A weighted sum of
// curves is a weighted sum of their coefficients -- 32 numbers, not a table --
// and one rendered curve, whatever the lane count.  Composition (a chain of
// stages) is the exception and has no such shortcut.

export const MAX_HARM = 32      // T_1..T_32; T_0 is DC and has its own control
// How far a coefficient may go.  Not 1: a curve bounded by 1 needs coefficients
// past it -- the classic polynomial clipper is 1.125 T1 - 0.125 T3 -- and
// clamping to unity silently rewrote every preset and every analysis into a
// different curve.  So the editor's row is two units tall with a mark at one,
// and one is what "harmonic k at unity" means.
export const MAX_AMP  = 2
// Points across the domain.  A 32nd harmonic at full scale has a curvature of
// about 32^2, so linear interpolation between 1024 points costs 1e-4 of error
// at the very worst -- -80dB, and orders better than that for any curve anyone
// would author.  One of these tables exists per lane and per sounding voice, so
// the size is worth being tight about.
export const LUT      = 1024
const ANALYZE         = 512     // Chebyshev-Gauss nodes, well past MAX_HARM

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// The bag as this module wants it: MAX_HARM signed coefficients.  A stored bag
// may be short, long or absent -- a project written before a change to MAX_HARM
// is the ordinary case -- so it is padded and truncated here rather than
// trusted.  Nothing at all is the identity, `y = x`, so a fresh component and a
// cleared lane are both a no-op.
export function coefsOf(amps, out = new Float32Array(MAX_HARM)) {
  out.fill(0)

  if (!amps?.length) {
    out[0] = 1
    return out
  }

  for (let k = 0; k < MAX_HARM && k < amps.length; k++)
    out[k] = clamp(+amps[k] || 0, -MAX_AMP, MAX_AMP)

  return out
}


export const identity = () => coefsOf(null)

// Whether a bag is the identity, which is what lets a lane at unity be READ
// straight out of its own table instead of blended into a composite
export const isIdentity = c => {
  if (c[0] != 1) return false
  for (let k = 1; k < MAX_HARM; k++) if (c[k]) return false
  return true
}


// x for a table index, and back.  The domain is fixed, so both are one line and
// every reader agrees on where a sample sits.
export const xAt = (i, n = LUT) => 2 * i / (n - 1) - 1


// The curve the coefficients draw, sampled across the domain.  The recurrence
// (T_0 = 1, T_1 = x, T_k = 2x T_(k-1) - T_(k-2)) is stable for |x| <= 1, which
// is the only place this is evaluated.
export function render(coefs, out = new Float32Array(LUT)) {
  const n = out.length

  for (let i = 0; i < n; i++) {
    const x = xAt(i, n)
    let t0  = 1
    let t1  = x
    let y   = 0

    for (let k = 0; k < MAX_HARM; k++) {
      y += (coefs[k] || 0) * t1
      const t2 = 2 * x * t1 - t0
      t0 = t1
      t1 = t2
    }

    out[i] = y
  }

  return out
}


// A rendered curve read at x.  Linear between samples: the table's step is 2mV
// of x, well under what the coefficients can resolve.
//
// Past either end the curve CONTINUES at its own end slope rather than being
// held, and that is not a detail: held, the identity curve is a hard clipper at
// +/-1, so a straight curve at unity gain silently clipped anything louder than
// full scale and aliased doing it.  Continued, the identity is exactly y = x at
// any level -- the table's end difference IS unity, so it is exact and not
// nearly so -- while a clipper still clips, because a clipper's end slope is
// zero.
//
// The slope is capped at unity, which is the whole of what keeps this safe.  A
// Chebyshev sum is bounded by 1 inside the domain but its slope at the very edge
// is not: T_32 leaves x = 1 at a slope of 1024, and continuing at that would
// turn a small overshoot into an explosion.  So an overshoot is never AMPLIFIED,
// which costs a curve with real gain at the edge -- 2x authored as bar 1 at
// amplitude 2 continues at unity instead of at 2, and soft-compresses out there.
//
// Computed from the table rather than stored beside it, and only when x is
// actually out of range: a few loads on a path that a signal inside the domain
// never takes.
export function readLut(lut, x) {
  const n = lut.length

  if (x <= -1) return lut[0] + (x + 1) * edgeSlope(lut, n, false)
  if (1 <= x)  return lut[n - 1] + (x - 1) * edgeSlope(lut, n, true)

  const p = (x + 1) * 0.5 * (n - 1)
  const i = p | 0

  return lut[i] + (lut[i + 1] - lut[i]) * (p - i)
}


// The slope at one end of the table, capped at unit gain either way.
//
// Measured over a WINDOW, and how wide is the whole difficulty.  Too narrow and
// it reads the RIPPLE instead of the shape: a truncated series packs its Gibbs
// ripple against the edge -- the last Chebyshev node of an N-term series sits at
// cos(pi/2N), which for 32 terms is 0.0012 from the end and inside a single step
// of a 1024-point table -- and a one-step difference gave the hard clipper an end
// slope of 0.14 where its shape's own is nothing at all.  Too wide and it stops
// being the edge and becomes a secant across the curve's real bend: at 8% the
// polynomial clipper, whose true end slope is exactly zero, reads 0.22.
//
// Six ripple lobes is past the one and short of the other, and it scales with the
// term count because the lobes do: x = cos(k*pi/2N) puts the sixth node at
// 1 - (6*pi/2N)^2/2, which is 4.3% of the domain for 32 terms.  Measured over the
// twelve shipped curves, that reads the clipper family within 0.004 of flat, the
// identity at exactly 1, and every steep curve at more than unity (so capped).
const LOBES = 6
const EDGE  = Math.pow(LOBES * Math.PI / (2 * MAX_HARM), 2) / 2

function edgeSlope(lut, n, hi) {
  const w  = Math.max(1, (n * EDGE) | 0)
  const dy = hi ? lut[n - 1] - lut[n - 1 - w] : lut[w] - lut[0]
  const m  = dy * (n - 1) / (2 * w)

  return m < -1 ? -1 : (1 < m ? 1 : m)
}


// The curve's slope, sampled the same way -- what a hysteresis model needs of
// its anhysteretic function (see Hysteresis.js).  A central difference over the
// table rather than a second recurrence: the table is what the DSP reads, so
// its slope is the one that matters.
export function derive(lut, out = new Float32Array(lut.length)) {
  const n  = lut.length
  const dx = 2 / (n - 1)

  out[0]     = (lut[1] - lut[0]) / dx
  out[n - 1] = (lut[n - 1] - lut[n - 2]) / dx

  for (let i = 1; i < n - 1; i++)
    out[i] = (lut[i + 1] - lut[i - 1]) / (2 * dx)

  return out
}


// The coefficients of an arbitrary curve: `fn(x)` projected onto the basis at
// the Chebyshev-Gauss nodes, which is a DCT.  This is how any shape becomes
// bars -- an equation, a curve file, a transform of what is already there.
//
// Lossy by construction: what will not fit in MAX_HARM terms is gone, and a
// shape with a corner comes back with ripple.  Every caller is a deliberate
// conversion, never a round trip the user did not ask for.
export function analyze(fn, out = new Float32Array(MAX_HARM)) {
  out.fill(0)

  for (let j = 0; j < ANALYZE; j++) {
    const th = Math.PI * (j + 0.5) / ANALYZE
    const c  = Math.cos(th)
    const y  = fn(c)
    let t0   = 1
    let t1   = c

    for (let k = 0; k < MAX_HARM; k++) {
      out[k] += y * t1
      const t2 = 2 * c * t1 - t0
      t0 = t1
      t1 = t2
    }
  }

  const s = 2 / ANALYZE
  for (let k = 0; k < MAX_HARM; k++)
    out[k] = clamp(out[k] * s, -MAX_AMP, MAX_AMP)

  return out
}


// --- transforms -------------------------------------------------------------
// Each is a closed form in the coefficients, so none of them costs an analysis
// and none of them loses anything.

// Fejer smoothing: the tail weighted down, which is what kills the ripple a
// truncated series has at a corner.  `amount` 0 leaves the bag alone; 1 is the
// full Fejer window, a visibly softer knee.
export function fejer(coefs, amount, out = new Float32Array(MAX_HARM)) {
  for (let k = 0; k < MAX_HARM; k++)
    out[k] = coefs[k] * (1 - amount * (k + 1) / (MAX_HARM + 1))

  return out
}


// y -> -y.  Every term flips.
export const flipY = (coefs, out = new Float32Array(MAX_HARM)) => {
  for (let k = 0; k < MAX_HARM; k++) out[k] = -coefs[k]
  return out
}


// x -> -x.  T_k(-x) = (-1)^k T_k(x), so the ODD harmonics flip and the even ones
// do not -- which is what turns an asymmetric curve round.
export const flipX = (coefs, out = new Float32Array(MAX_HARM)) => {
  // Index k holds harmonic k+1, so the sign flips where k is even
  for (let k = 0; k < MAX_HARM; k++) out[k] = k & 1 ? coefs[k] : -coefs[k]
  return out
}


// Odd terms only, which is the symmetric curve nearest what is there -- and so
// the one with no even harmonics and no DC to block.  `evenOnly` is its
// complement, kept because seeing what the asymmetry alone sounds like is how
// the two get told apart.
export const oddOnly = (coefs, out = new Float32Array(MAX_HARM)) => {
  for (let k = 0; k < MAX_HARM; k++) out[k] = k & 1 ? 0 : coefs[k]
  return out
}


export const evenOnly = (coefs, out = new Float32Array(MAX_HARM)) => {
  for (let k = 0; k < MAX_HARM; k++) out[k] = k & 1 ? coefs[k] : 0
  return out
}


// The curve squeezed toward one end of the domain: `k` past 1 pulls the bend
// toward -1, under 1 toward +1.  A warp of x, so this one does go through an
// analysis -- there is no closed form for a composition.
export function stretch(coefs, k, out = new Float32Array(MAX_HARM)) {
  const lut  = render(coefs)
  const p    = Math.max(0.05, k)
  const warp = x => x < 0 ? -Math.pow(-x, p) : Math.pow(x, p)

  return analyze(x => readLut(lut, warp(x)), out)
}


// --- presets ----------------------------------------------------------------
// Classic shapes as the functions they are, analyzed on demand: a preset is a
// curve, and turning one into bars is the same conversion an equation takes.
// Named for what they sound like rather than for their maths.
export const PRESETS = {
  'Clean':      x => x,
  'Soft Clip':  x => Math.tanh(3 * x) / Math.tanh(3),
  'Overdrive':  x => Math.tanh(6 * x) / Math.tanh(6),
  'Polynomial': x => 1.5 * x - 0.5 * x * x * x,
  'Hard Clip':  x => clamp(2 * x, -1, 1),
  'Wavefolder': x => Math.sin(1.5 * Math.PI * x),
  'Tube':       x => x < 0 ? Math.tanh(2 * x) * 0.7 : Math.tanh(4 * x),
  'Rectify':    x => Math.abs(x) * 2 - 1,
  'Octave':     x => 2 * x * x - 1,
  'Fifth':      x => 4 * x * x * x - 3 * x,
  'Crossover':  x => x * (1 - Math.exp(-8 * Math.abs(x))),
  'Fuzz':       x => Math.tanh(12 * x) / Math.tanh(12),
}


// A preset's bars.  Analyzed rather than stored: the shape is the truth and the
// 32 numbers are what fits of it, so a change to MAX_HARM needs no table
// rewritten anywhere.
export const presetCoefs = name => {
  const fn = PRESETS[name]
  return fn ? [...analyze(fn)] : null
}
