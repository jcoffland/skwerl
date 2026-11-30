// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {SCALES} from '../engine/note.js'

// What a Note Quantize snaps to.
//
// A scale is a set of degrees measured from the root, not a set of pitch
// classes, so moving the root transposes the whole set -- which is what a key
// change is, and what makes the root worth a port.  Only `Custom` carries flags
// of its own; every other choice answers from SCALES, so picking one stores
// nothing and coming back to it gets the same notes again.
//
// The audio node and its face both read from here, so the keys that are lit are
// the notes that sound.

// The set that carries its own flags, which a component offers on top of the
// named scales: `choices: ['<scales>', CUSTOM]` (see engine/enums.js)
export const CUSTOM = 'Custom'

// A degree's third state, for the components that have something to bypass: in
// the scale, so pitches still snap to it, but left uncorrected when they land
// there -- which is what keeps a blue note in a tuned line.  Anything truthy is
// in the scale (see noteFlags), so a project written before this reads back the
// same way.
export const BYPASS = 2

// The names too long to read in a select the width of three grid cells.  The
// two pentatonics are why: clipped, both say `Pentatonic M`.  Anything absent
// here shows its own name.
export const SCALE_LABELS = {
  'Harmonic Minor': 'Harm Minor',
  'Melodic Minor':  'Mel Minor',
  'Pentatonic Maj': 'Pent Maj',
  'Pentatonic Min': 'Pent Min',
}


// A flag per degree, 0 = the root.  A custom set the face has never written
// falls back to chromatic, which passes notes through rather than eating them.
export function noteFlags(scale, notes) {
  if (scale == CUSTOM)
    return Array.from({length: 12}, (_, d) => !!(notes?.[d] ?? true))

  const degs = SCALES[scale] ?? SCALES.Chromatic
  return Array.from({length: 12}, (_, d) => degs.includes(d))
}


// Which degrees are bypassed.  Only a custom set carries them, exactly as the
// flags do: a named scale answers from its own degrees and has nothing to say
// about a third state.
export const bypassFlags = (scale, notes) =>
  Array.from({length: 12},
    (_, d) => scale == CUSTOM && notes?.[d] == BYPASS)


// The enabled degrees, as the offsets snapOffset searches
export const degreeList = flags =>
  flags.map((on, d) => on ? d : -1).filter(d => 0 <= d)


// A tie is decided upwards, so it has to survive the dust a round trip through
// a float32 frequency leaves on a note number -- about a millionth of a
// semitone, and it moves the two candidates apart by twice that.  A ten
// thousandth of a semitone is well clear of it and a fiftieth of a cent, so
// nothing a musical difference could hide behind.
const TIE = 1e-4

// Semitones from `note` to the nearest enabled degree, taking the shorter way
// round the octave: a C with only B enabled falls to the B below rather than
// climbing eleven semitones to the one above, so an octave boundary is not a
// leap and nothing ever moves further than a tritone.  Nothing enabled snaps
// nowhere.
//
// Exact ties are the common case, not a corner one -- every chromatic note
// outside a diatonic scale sits a semitone from two of its degrees -- so which
// way they go is settled here rather than by whichever candidate rounding noise
// happened to make the smaller.  They go up, as Math.round does.
export function snapOffset(note, root, degs) {
  let best = 0, dist = Infinity

  for (let i = 0; i < degs.length; i++) {
    // This degree's nearest image, wrapped into -6..6
    let off = degs[i] - (note - root)
    off -= 12 * Math.round(off / 12)

    const d = off < 0 ? -off : off
    if (dist - TIE <= d && !(d < dist + TIE && best < off)) continue

    dist = d
    best = off
  }

  return best
}


// How far `note` is from the nearest enabled degree on ONE side of it: above
// when `up`, below otherwise.  With snapOffset's distance that gives the width
// of the gap the note is sitting in, which is what a drift has to be measured
// against -- a chromatic scale's walls are a semitone apart and a pentatonic's
// three or four, and only a position normalized to the gap reads the same in
// both.
//
// A degree whose wrapped image is on the wrong side is taken an octave along
// instead, so a scale of one note answers 12 rather than its own distance.
export function degreeGap(note, root, degs, up) {
  let gap = 12

  for (let i = 0; i < degs.length; i++) {
    let o = degs[i] - (note - root)
    o -= 12 * Math.round(o / 12)
    if (!o) continue                       // the note is on this degree
    if (up ? o < 0 : 0 < o) o += up ? 12 : -12

    const d = o < 0 ? -o : o
    if (d < gap) gap = d
  }

  return gap
}
