// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {mix32} from './seed.js'

const DENORM = 1e-15   // bipolar dither, as SVF's -- see process()

// Phase-scatter decorrelator: a cascade of first-order all-pass sections.
//
// Magnitude is exactly flat at every setting.  What it moves is PHASE, and a
// phase difference that varies with frequency is the cue the ear reads as
// width below ~1.5kHz -- so this widens without touching the spectrum.
//
// Crossfading to an all-passed copy is the obvious version and it is not flat:
// mixing a signal with a phase-rotated copy of itself is a comb.  So `depth`
// moves the sections' break frequencies instead, and the chain is all-pass
// wherever the knob happens to be.
//
//   H(z) = (-p + z^-1) / (1 - p z^-1)      y = -p*x + x1 + p*y1
//
// which is flat at 0 degrees at DC, crosses -90 at the break frequency, and
// reaches -180 above it.  `p` runs from -1, where the pole and the zero
// cancel and the section is identity, to +1, where the break is at DC.
//
// The OTHER way round of the same section -- (a + z^-1)/(1 + a z^-1), which is
// the form a phaser is usually written in -- is identity across the whole of
// that range instead: measured, a break set to 60Hz gives -0.0 degrees at
// 60Hz, -0.0 at 1k and -0.3 at 9k.  It is the version that looks right and
// does nothing.
//
// The break frequency is what `depth` moves, and it moves it towards NYQUIST:
// at depth 0 every section sits at Nyquist, where it is transparent, and full
// depth is the spread below.  Log-interpolated, frequency being the domain a
// break belongs in.  Nyquist exactly would put a pole on the unit circle,
// where nothing decays and one rounding error rings for ever, so A_MAX holds
// the sections just inside it.
const A_MAX = 0.999

// The longest a JUMP in depth is spread over, in seconds -- see setDepth()
const SLEW = 0.05

export const STAGES = 12

// The band the breaks spread over at full depth.  Log-spaced and then
// JITTERED, the way Wavetable's phase offsets are: evenly spaced breaks give
// the cascade a regular phase ramp, and what decorrelates is scatter.  Fixed,
// so full depth is the same sound every time.
const F_LO = 60
const F_HI = 9000

export const BREAKS = new Float64Array(STAGES)

{
  let s = 0x9e3779b9
  const next = () => (s = mix32(s)) / 4294967296

  for (let u = 0; u < STAGES; u++) {
    const t  = STAGES < 2 ? 0.5 : u / (STAGES - 1)
    const j  = (next() - 0.5) / Math.max(1, STAGES - 1)
    const at = t + j < 0 ? 0 : (1 < t + j ? 1 : t + j)

    BREAKS[u] = F_LO * Math.pow(F_HI / F_LO, at)
  }
}


// Section coefficients at `depth`, into `p`.  Shared with the view that draws
// the phase they make (see phaseAt), which is the only way the picture is the
// filter that runs.
export function coefs(p, depth, rate) {
  const d   = 0 < depth ? (1 < depth ? 1 : depth) : 0
  const nyq = rate * 0.5

  for (let u = 0; u < STAGES; u++) {
    const fb = nyq * Math.pow(BREAKS[u] / nyq, d)
    const t  = Math.tan(Math.PI * Math.min(fb, nyq * 0.999) / rate)
    const c  = (1 - t) / (1 + t)

    p[u] = c < -A_MAX ? -A_MAX : (A_MAX < c ? A_MAX : c)
  }

  return p
}


// The cascade's phase at f, in radians -- one section being the argument of
// its numerator less that of its denominator.  Unwrapped, so a full-depth
// chain reads several rotations rather than folding back on itself.
export function phaseAt(p, f, rate) {
  const w = 2 * Math.PI * f / rate
  const c = Math.cos(w)
  const s = Math.sin(w)
  let ph  = 0

  for (let u = 0; u < p.length; u++)
    ph += Math.atan2(-s, c - p[u]) - Math.atan2(p[u] * s, 1 - p[u] * c)

  return ph
}


export default class Decorrelate {
  constructor() {
    this.p     = new Float64Array(STAGES)
    this.pc    = new Float64Array(STAGES)   // where the ramp in process() is
    this.x1    = new Float64Array(STAGES)
    this.y1    = new Float64Array(STAGES)
    this.depth = -1

    coefs(this.p, 0, 48000)
    this.pc.set(this.p)
  }


  // Per BLOCK, not per sample: a break frequency is a control, and twelve
  // tan() a sample is not worth a phase step nobody can hear.  What this sets
  // is a TARGET, which process() walks the sections onto a sample at a time.
  //
  // Slew limited rather than smoothed, so an ordinary knob move still lands
  // exactly where it is put and only a JUMP -- a preset, an automation step, a
  // typed value -- is spread out, which is the only case that needs it.  A
  // jump to depth 0 is the one that has to be caught: it parks twelve poles
  // 0.3% inside the unit circle at Nyquist (see A_MAX) with the chain's stored
  // energy still in them, and that rings out as a tick.  Measured, a 1 -> 0
  // step read 350x the material's own break in slope, and slewed, 1.3x.
  setDepth(depth, rate) {
    if (depth == this.depth) return

    const max = _BLOCK_ / (rate * SLEW)
    const d   = this.depth < 0 ? depth
      : Math.max(this.depth - max, Math.min(this.depth + max, depth))

    this.depth = d
    coefs(this.p, d, rate)
  }


  // In place, a stage at a time over the whole block rather than a block at a
  // time through the stages: twelve passes over 128 samples, each holding its
  // own two states in locals.
  //
  // The coefficients RAMP across the block, from where the last one left them
  // to what setDepth asked for, because a step in `p` is a step in the output.
  // `depth` moves p fastest exactly where a knob is most likely to be: the
  // mapping is log in frequency, so dp/ddepth is 19 at depth 0 against 1.7 at
  // depth 1, and one block of a one-second sweep moves a section by 0.045 down
  // there.  Stepped, a drag to zero measured 141x the material's own break in
  // slope; a sample at a time it is 1.6x, which is the measurement's floor.
  //
  // The dither is SVF's, and for the same reason -- a section sitting at
  // A_MAX decays far too slowly to leave a denormal on its own.
  process(buf) {
    for (let u = 0; u < STAGES; u++) {
      const dp = (this.p[u] - this.pc[u]) / (_BLOCK_ - 1)
      let p   = this.pc[u]
      let px  = this.x1[u]
      let py  = this.y1[u]

      for (let i = 0; i < _BLOCK_; i++) {
        const x = buf[i] + ((i & 1) ? DENORM : -DENORM)
        const y = px - p * (x - py)

        p     += dp
        px     = x
        py     = y
        buf[i] = y
      }

      this.pc[u] = this.p[u]
      this.x1[u] = px
      this.y1[u] = py
    }

    return buf
  }
}
