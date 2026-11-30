// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import WaveTable from './WaveTable.js'

// Additive single-cycle synthesis from harmonic bins: one amplitude and one
// phase per harmonic, which is the pair of rows Serum's harmonic editor shows.
// Shared by the Harmonics component's DSP and its editor UI, the way CurveShape
// is shared by the Curve component and its own.
//
// Phase alignment is not cosmetic.  The same harmonics with their phases
// scattered peak higher than they do lined up, for no extra harmonic content --
// so a sub built from misaligned bins spends headroom on nothing.  Lining them
// up is what turns a lumpy squiggle into a saturated sine.
//
// The band-limited pyramid is built straight from the bins rather than by
// FFT-truncating a finished cycle (WaveTable.build): level k carries the
// harmonics that fit its length and simply omits the rest, which is the same
// brick wall the FFT route gives for a fraction of the work.  Cheap enough to
// run on the audio thread when an edit arrives, which is what lets the bins be
// ordinary undoable `data` rather than media pushed in from the main thread.

export const MAX_HARM = 32
export const SIZE     = 512    // cycle length; 32 harmonics sit well inside it
const MIN_LEVEL       = 4      // shortest level, as WaveTable builds them
const LUT             = 4096   // sine table; sets phase resolution (0.09 deg)
const TAU             = Math.PI * 2

const sine = new Float32Array(LUT)
for (let i = 0; i < LUT; i++) sine[i] = Math.sin(TAU * i / LUT)


// The bins as this module wants them: MAX_HARM entries each, amplitude in 0..1
// and phase in turns.  A stored bag may be short, long or absent -- a project
// predating a change to MAX_HARM is the ordinary case -- so it is padded and
// truncated here rather than trusted.
export function binsOf(data) {
  const amps   = new Float32Array(MAX_HARM)
  const phases = new Float32Array(MAX_HARM)
  const a = data?.amps
  const p = data?.phases

  if (Array.isArray(a) || a instanceof Float32Array)
    for (let h = 0; h < MAX_HARM && h < a.length; h++) amps[h] = a[h] || 0
  else amps[0] = 1                       // no bins at all is a plain sine

  if (Array.isArray(p) || p instanceof Float32Array)
    for (let h = 0; h < MAX_HARM && h < p.length; h++) phases[h] = p[h] || 0

  return {amps, phases}
}


// One level of the pyramid, `L` samples long, carrying the harmonics that fit.
// Level k holds L/4 of them -- half of its own Nyquist, the 2x oversampling
// read() relies on (see WaveTable) -- and the rest are dropped, which is
// exactly what makes the level alias free.
//
// The walk is integer: a harmonic advances a fixed stride through the sine
// table, so no trig runs per sample and a phase offset is just where the walk
// starts.  `h <= L >> 2` bounds the stride below LUT, which is what lets the
// wrap be one subtract.
function level(amps, phases, L, out) {
  const k    = Math.log2(SIZE / L)
  const step = LUT / SIZE                // table samples per cycle sample
  const most = Math.max(1, L >> 2)

  out.fill(0)

  for (let h = 1; h <= most && h <= MAX_HARM; h++) {
    const a = amps[h - 1]
    if (!a) continue

    const stride = h * step << k
    let ph = phases[h - 1] % 1
    if (ph < 0) ph += 1
    let j = Math.round(ph * LUT) % LUT

    for (let i = 0; i < L; i++) {
      out[i] += sine[j] * a
      j += stride
      if (LUT <= j) j -= LUT
    }
  }
}


// One cycle at full length, for a view that only has to draw the shape
export function cycle(amps, phases, out = new Float32Array(SIZE)) {
  level(amps, phases, out.length, out)
  normalize([out])
  return out
}


// Peak-normalize to unity, one gain across every level so they stay level with
// each other.  Always applied: the bins are relative, and a sub whose loudness
// tracked how many harmonics were switched on would be unmixable.  Returns
// false for silence, which has no peak to normalize to.
function normalize(levels) {
  let peak = 0
  for (const v of levels[0]) {
    const a = v < 0 ? -v : v
    if (peak < a) peak = a
  }

  if (!peak) return false

  const g = 1 / peak
  for (const l of levels)
    for (let i = 0; i < l.length; i++) l[i] *= g

  return true
}


// A WaveTable of one frame, band limited from the bins.  The reader is then the
// ordinary wavetable one -- level selection off the phase increment, Niemitalo
// interpolation, a crossfade between neighbouring levels -- with a single frame
// to read, so nothing here reimplements any of it.
export function tableOf(data) {
  const {amps, phases} = binsOf(data)
  const levels = []

  for (let L = SIZE; MIN_LEVEL <= L; L >>= 1) {
    const buf = new Float32Array(L)
    level(amps, phases, L, buf)
    levels.push(buf)
  }

  normalize(levels)
  return WaveTable.fromLevels(levels, SIZE)
}


// Starting points, as `{amps, phases}` of plain arrays -- what an editor button
// writes into config.data.  Every phase is 0, which is the aligned case: the
// classic series are defined that way and it is where a sub wants to start.
export const PRESETS = {
  sine:     () => series(1, 1, k => k == 1 ? 1 : 0),
  sub:      () => series(1, 2, k => 5 < k ? 0 : 1 / k),
  square:   () => series(1, 2, k => 1 / k),
  saw:      () => series(1, 1, k => 1 / k),
  triangle: () => series(1, 2, k => 1 / (k * k), true),
  clear:    () => series(1, 1, () => 0),
}


// `[first, step]` picks which harmonics are present, `amp(k)` how loud, and
// `alt` alternates the sign of successive terms -- a triangle's series.  A
// negative amplitude is a half-cycle of phase, so it goes in the phase row
// where an editor can see it rather than as a sign an amplitude bar cannot show.
function series(first, step, amp, alt = false) {
  const amps   = new Array(MAX_HARM).fill(0)
  const phases = new Array(MAX_HARM).fill(0)

  for (let k = first, n = 0; k <= MAX_HARM; k += step, n++) {
    const a = amp(k) * (alt && n & 1 ? -1 : 1)
    amps[k - 1]   = a < 0 ? -a : a
    phases[k - 1] = a < 0 ? 0.5 : 0
  }

  return {amps, phases}
}
