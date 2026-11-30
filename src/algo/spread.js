// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {mix32} from './seed.js'

// What a Voice Spread gives each voice.
//
// A mode is one series, defined 0..1 over the voices it spreads across;
// bipolar is that same series mapped onto -1..1.  One definition per mode
// whatever the range, which is what collapses the usual "0 to +1" / "-1 to +1"
// and "Rand+" / "Rand-" pairs into a single entry each.
//
// The audio node and its face both compute from here, so what is drawn is what
// is heard.  Only the mode, the polarity and a seed are stored: a fixed mode
// answers for whatever voice count it is asked about, so gaining or losing
// voices needs no edit at all.  `free` is the exception and keeps an array.

export const MODES = [
  {key: 'free',     label: 'Free'},
  {key: 'even',     label: 'Even'},        // 0, 1/3, 2/3, 1 ...
  {key: 'octaves',  label: 'Octaves'},     // 1, 1/2, 1/4, 1/8 ...
  {key: 'harmonic', label: 'Harmonic'},    // 1, 1/2, 1/3, 1/4 ...
  {key: 'primes',   label: 'Primes'},      // 1, 1/2, 1/3, 1/5, 1/7 ...
  {key: 'golden',   label: 'Golden'},      // 1, 1/2, 1/3, 1/5, 1/8 ...
  {key: 'random',   label: 'Random'},
  {key: 'stretch',  label: 'Random Wide'}, // random, pulled out to the ends
]

export const MODE_LABELS =
  Object.fromEntries(MODES.map(m => [m.key, m.label]))

// The component's config.data, and what the face falls back to for a project
// written before the Voice Spread had any.  A function, so no two instances end
// up sharing one `values` array.
export const defaults = () =>
  ({mode: 'even', bipolar: true, seed: 1, values: []})

export const isRandom = mode => mode == 'random' || mode == 'stretch'

// The voices a per-voice difference is spread across: the stack it sits in, and
// nothing without one -- a poly voice index is the slot a note was allocated,
// not anything musical, so spreading across those would offset a note by where
// it happened to land.  Takes a ctx or a pool -- they agree on `stack`.
export const groupSize = ({stack}) => 1 < stack ? stack : 1

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Voice i takes 1/d[i]: the descending series differ only in their denominators
const DENOMS = {
  octaves:  (i, d) => 2 * d[i - 1],
  harmonic: i      => i + 1,
  golden:   (i, d) => i < 2 ? 2 : d[i - 1] + d[i - 2],
  primes:   (i, d) => nextPrime(d[i - 1]),
}


function isPrime(q) {
  for (let f = 2; f <= q / f; f++)
    if (!(q % f)) return false

  return true
}


function nextPrime(p) {
  for (let q = p + 1; ; q++)
    if (isPrime(q)) return q
}


// One draw per voice, from the seed alone -- not a stream, so the face and the
// audio node get the same numbers with nothing to keep in step
const rand = (seed, i) => mix32(seed ^ mix32(i + 1)) / 4294967296


// Pulled out so the extremes land on the ends of the range, whatever was drawn
function widen(v) {
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  if (hi - lo < 1e-9) return v.fill(0.5)

  return v.map(x => (x - lo) / (hi - lo))
}


// A mode's series over n voices, 0..1.  One voice sits in the middle rather
// than at an end: a patch with no stack should read as no offset at all.
function series(mode, n, seed) {
  const v = new Array(n)

  if (isRandom(mode)) {
    for (let i = 0; i < n; i++) v[i] = rand(seed, i)
    return mode == 'stretch' ? widen(v) : v
  }

  if (!DENOMS[mode]) {
    for (let i = 0; i < n; i++) v[i] = n < 2 ? 0.5 : i / (n - 1)
    return v
  }

  const d = [1]
  for (let i = 1; i < n; i++) d.push(DENOMS[mode](i, d))
  for (let i = 0; i < n; i++) v[i] = 1 / d[i]

  return v
}


// The n values `data` gives, in its own range
export function spreadValues(data, n) {
  const {mode, bipolar, seed, values} = {...defaults(), ...data}
  const lo = bipolar ? -1 : 0

  if (mode == 'free') {
    const v = new Array(n)
    for (let i = 0; i < n; i++) v[i] = clamp(values?.[i] ?? 0, lo, 1)
    return v
  }

  const v = series(mode, n, seed)
  return bipolar ? v.map(x => 2 * x - 1) : v
}
