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

export const CUSTOM        = 'Custom'
export const SCALE_CHOICES = [...Object.keys(SCALES), CUSTOM]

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
