// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {presetCoefs, coefsOf, render, readLut, analyze, MAX_HARM}
  from '../algo/Chebyshev.js'

// The Harmonic Distortion's built-in settings, in the shape a setting takes (see
// distSetting.js).
//
// An entry says only what it CHANGES: it is landed over the component's own
// defaults (see distMerge), so a control it leaves out goes back to where the
// class puts it rather than carrying over from whatever was set before.  That
// is what makes picking one predictable.
//
// `Init` is therefore the empty entry: the defaults alone, read off the ports,
// so it cannot fall behind a change to them.
//
// A frame's curve is named rather than written out.  The classic shapes are
// functions and the 32 coefficients are what fits of them (see Chebyshev
// PRESETS), so nothing here holds a table that a change to MAX_HARM would
// leave stale -- and an entry reads as what it sounds like.
//
// Every entry is a thunk: analyzing a curve is a few hundred thousand
// multiplies, and doing that for a dozen presets nobody has picked yet would be
// on the app's startup path.

const bars  = name => coefsOf(presetCoefs(name))
const frame = amps => ({kind: 'harm', basis: 'cheb', amps: [...amps]})

// Curves in PARALLEL are one frame, not several.  Rendering is linear in the
// coefficients, so a static mix is itself a point in the same space -- which is
// why there are no per-frame levels and no blend mode to need them (see
// docs/Wavetable_Editor.md).
const mixed = (...pairs) => {
  const out = new Float32Array(MAX_HARM)

  for (const [name, w] of pairs) {
    const c = bars(name)
    for (let k = 0; k < MAX_HARM; k++) out[k] += w * c[k]
  }

  return frame(out)
}


// A stage's input gain, baked into its curve: f(g*x).  A series chain has no
// per-stage gain because it does not need one -- a frame's bars are not
// normalized, unlike an additive oscillator's, so how hard a stage is driven is
// part of its shape.
const driven = (name, g) => {
  const lut = render(bars(name))
  return frame(analyze(x => readLut(lut, g * x)))
}


// The same expression on every frame.  `m` is where a frame sits in the
// document, 0..1, so one line of maths across eight frames is one knob walking
// from a hint to a wall -- BDD's morphing equation, and still editable as the
// expression it is (see frameDoc.renderFrame).
const swept = (src, n) =>
  Array.from({length: n}, () => ({kind: 'equation', src}))


const preset = (globals, frames) => ({...globals, frames})


export const INIT = 'Init'

const PRESETS = {
  [INIT]: null,

  'Soft Saturation': () => preset({drive: 6, trim: -3, os: '2'},
    [frame(bars('Soft Clip'))]),

  // Asymmetric on purpose: bias is what makes the even harmonics, and the DC
  // blocker is what makes that usable
  'Tube Warmth': () => preset({drive: 8, trim: -4, bias: 0.15, os: '4'},
    [frame(bars('Tube'))]),

  // The tape idea: a gentle curve is nothing much on its own, and the memory is
  // where the sound comes from.  4x, which is the floor the model is stable at.
  'Tape': () => preset({drive: 4, trim: -2, hyst: 0.7, coerce: 0.35, os: '4'},
    [frame(bars('Soft Clip'))]),

  'Fuzz Box': () => preset({drive: 20, trim: -14, os: '8'},
    [frame(bars('Fuzz'))]),

  'Hard Clipper': () => preset({drive: 10, trim: -8, os: '8'},
    [frame(bars('Hard Clip'))]),

  'Wavefolder': () => preset({drive: 12, trim: -9, os: '8'},
    [frame(bars('Wavefolder'))]),

  // The exciter: the fundamental left alone and one harmonic added over it,
  // which is what `norm` exists for -- the harmonic then arrives at the same
  // level whatever the dynamics.  One frame, because a parallel mix is one.
  'Octave Exciter': () => preset({drive: 0, mix: 0.5, norm: 1, os: '4'},
    [mixed(['Clean', 1], ['Octave', 0.3])]),

  'Fifth Exciter': () => preset({drive: 0, mix: 0.5, norm: 1, os: '4'},
    [mixed(['Clean', 1], ['Fifth', 0.3])]),

  // Scan: `index` sweeps the frames in order, so one knob walks from clean to
  // ruined -- the same port and the same gesture as a wavetable's position
  'Morph Sweep': () => preset({mode: 'scan', drive: 6, trim: -4, os: '4'},
    [frame(bars('Clean')), frame(bars('Soft Clip')),
      frame(bars('Overdrive')), frame(bars('Fuzz'))]),

  // ...and the same sweep as one expression rather than four shapes, which is
  // what makes it editable: change the 20 and the whole sweep changes
  'Morph Equation': () => preset({mode: 'scan', drive: 0, trim: -4, os: '4'},
    swept('tanh((1 + 20*m)*x) / tanh(1 + 20*m)', 8)),

  // Series: a row of pedals, each stage's drive baked into its own curve
  'Pedal Chain': () => preset({mode: 'series', drive: 12, trim: -12, os: '8'},
    [frame(bars('Soft Clip')), driven('Overdrive', 0.8),
      driven('Hard Clip', 0.7)]),

  // Crossover distortion is a fault in a real amplifier: nothing at all until
  // the signal leaves the middle.  `norm` keeps it in the part that bites.
  'Crossover Grit': () => preset({drive: 6, trim: -3, norm: 1, os: '4'},
    [frame(bars('Crossover'))]),

  // The rectifier doubles the frequency and leaves a large offset behind, so
  // this one is the DC blocker's demonstration
  'Ring Rectifier': () => preset({drive: 3, mix: 0.7, os: '8'},
    [frame(bars('Rectify'))]),
}


export default PRESETS


// One entry's settings, or null for Init -- which means "the defaults", and the
// defaults are the component's to state
export const presetSettings = name => {
  const entry = PRESETS[name]
  return typeof entry == 'function' ? entry() : null
}
