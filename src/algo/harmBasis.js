// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {coefsOf, render as renderCheb, analyze as analyzeCheb, readLut,
  oddOnly, evenOnly, fejer, MAX_HARM} from './Chebyshev.js'

// The two harmonic bases a frame may be authored in: render a bag of
// coefficients across the axis, and analyze a table back into one.
//
// Both live on the SAME axis -- `n` samples, uniform, over -1..1 -- and that is
// the whole of the design.  A consumer maps axis position its own way: a
// distortion reads it as `x`, an oscillator reads it as phase, and the
// oscillator's map is LINEAR because an imported .wav frame IS samples uniform
// in phase and reading those through `x = cos t` would mangle every table Serum
// ever wrote (see docs/Wavetable_Editor.md, "Which axis a Fourier frame is on").
//
// So `T_k(cos t) = cos kt` is the reason a bar editor IS a harmonic editor, and
// not a numerical equivalence between the two readings: a `cheb` frame read as a
// waveform is the polynomial `T_k(2u - 1)` and not `cos kt`.  Which puts the two
// bases where they belong --
//
//   cheb   y = sum a_k T_(k+1)(x)                       a transfer curve
//   four   y = sum a_k sin(2 pi ((k+1) u + p_k))        a wavetable frame
//
// -- index k holding harmonic k+1 in both, as Chebyshev.js already does (T_0 is
// DC and has a control of its own), with `basis` saying which of the two a bag
// is and neither READING written down anywhere.
//
// `four` is sine with phase in TURNS, which is the convention the additive
// oscillator already uses (see algo/Harmonics.js): phase 0 is a sine, 0.25 a
// cosine, and a negative amplitude is a half turn.  What it does NOT copy is
// that module's peak normalization -- a frame's coefficients are absolute here,
// the same way Chebyshev bars are, because a stage's own amplitude is part of
// its shape (see docs/Wavetable_Editor.md, No strips).

export const BASES = ['cheb', 'four']

// What each is called on screen.  Beside the bases, as the kinds' labels are
// beside the kinds, so one added is named once.
export const BASIS_LABEL = {cheb: 'cheb', four: 'fourier'}

export const basisOf = b => BASES.includes(b) ? b : null

const TAU = Math.PI * 2


// A phase row as the format wants it: MAX_HARM turns, wrapped into 0..1.  A
// stored bag may be short, long or absent -- a cosine-only basis stores none at
// all -- so it is padded here rather than trusted, exactly as `coefsOf` pads the
// amplitudes.
export function phasesOf(phases, out = new Float32Array(MAX_HARM)) {
  out.fill(0)

  for (let k = 0; k < MAX_HARM && k < (phases?.length ?? 0); k++) {
    const p = (+phases[k] || 0) % 1
    out[k] = p < 0 ? p + 1 : p
  }

  return out
}


// The curve a bag draws, sampled across the axis.
//
// The Fourier walk is a complex rotation rather than a `sin` per harmonic per
// sample: two trig calls a sample and six flops a harmonic, where the direct
// form is 32 transcendentals a sample -- which for a 48-row waterfall is the
// difference between a preview and a stall.  Drift over 32 rotations is far
// below the axis's own resolution.
export function renderBasis(basis, amps, phases, out) {
  if (basis != 'four') return renderCheb(coefsOf(amps), out)

  const a  = coefsOf(amps)
  const p  = phasesOf(phases)
  const n  = out.length
  const re = new Float32Array(MAX_HARM)   // a_k cos(2 pi p_k)
  const im = new Float32Array(MAX_HARM)   // a_k sin(2 pi p_k)

  for (let k = 0; k < MAX_HARM; k++) {
    re[k] = a[k] * Math.cos(TAU * p[k])
    im[k] = a[k] * Math.sin(TAU * p[k])
  }

  for (let i = 0; i < n; i++) {
    // The axis is inclusive of both ends, so the last sample of a `four` frame
    // repeats the first.  That is what the rest of the document does -- a `raw`
    // frame is resampled end to end the same way -- and one sample in 2048 of
    // phase is far below what a table read costs anyway.
    const th = TAU * (n < 2 ? 0 : i / (n - 1))
    const c  = Math.cos(th)
    const s  = Math.sin(th)
    let cr = 1, ci = 0                    // cos(k th), sin(k th) at k = 0
    let y  = 0

    for (let k = 0; k < MAX_HARM; k++) {
      const nr = cr * c - ci * s
      ci = cr * s + ci * c
      cr = nr
      // sin(2 pi (k+1) u + 2 pi p_k), expanded so the phase costs no trig here
      y += im[k] * cr + re[k] * ci
    }

    out[i] = y
  }

  return out
}


// ...and the bag a table comes to, which is a CONVERSION wherever the table was
// not drawn by that bag in the first place: what will not fit in MAX_HARM
// harmonics is gone, and a corner comes back with ripple.
//
// The Fourier half is a plain DFT over the axis rather than an FFT: 32 harmonics
// over 1024 points is 65k multiply-adds, which is nothing beside the render
// above, and it takes any axis length rather than a power of two.  Summed over
// `n - 1` points, since the axis repeats its first sample at the end and a
// periodic transform must not count it twice.
export function analyzeBasis(basis, lut) {
  const amps   = new Float32Array(MAX_HARM)
  const phases = new Float32Array(MAX_HARM)

  if (basis != 'four') {
    analyzeCheb(x => readLut(lut, x), amps)
    return {basis: 'cheb', amps, phases}
  }

  const N = Math.max(1, lut.length - 1)

  for (let k = 0; k < MAX_HARM; k++) {
    let c = 0, s = 0

    for (let i = 0; i < N; i++) {
      const th = TAU * (k + 1) * i / N
      c += lut[i] * Math.cos(th)
      s += lut[i] * Math.sin(th)
    }

    c *= 2 / N
    s *= 2 / N

    // y = a sin(th + 2 pi p) = a cos(2 pi p) sin(th) + a sin(2 pi p) cos(th),
    // so the sine correlation carries the cosine of the phase and vice versa
    amps[k] = Math.hypot(s, c)
    const p = Math.atan2(c, s) / TAU
    phases[k] = p < 0 ? p + 1 : p
  }

  return {basis: 'four', amps, phases}
}


// --- Fourier transforms ------------------------------------------------------
// Five of the bar row's transforms on a Fourier frame, exact as those are (see
// algo/Chebyshev.js).  Bin k is harmonic k + 1, as a Chebyshev coefficient is,
// so odd, even and soften are the same arithmetic on the amplitudes.  Flipping
// and mirroring are phase: y -> -y is half a turn, and u -> 1 - u takes
// sin(2 pi (k+1) u + 2 pi p) to the same with p -> 1/2 - p.  Bend has no
// counterpart here: a warp of the cycle is phase distortion, and lossy
// (Joseph, 2026-10-01).
//
// Plain arrays out, as a frame stores them: a typed array goes into a config as
// an object with no length, and reads back as no bins at all.
const turn = p => p - Math.floor(p)
const amps = b => coefsOf(b.amps)
const phs  = b => phasesOf(b.phases)
const bins = (a, p) => ({amps: [...a], phases: [...p]})

export const FOUR_OPS = {
  flipY:  b => bins(amps(b), phs(b).map(p => turn(p + 0.5))),
  flipX:  b => bins(amps(b), phs(b).map(p => turn(0.5 - p))),
  odd:    b => bins(oddOnly(amps(b)), phs(b)),
  even:   b => bins(evenOnly(amps(b)), phs(b)),
  smooth: b => bins(fejer(amps(b), 0.5), phs(b)),
}
