// Musical note-division → beats-per-cycle (a whole note = 4 quarter-note
// beats).  Suffix D = dotted (x1.5), T = triplet (x2/3).  Dotted/triplet
// variants are provided up to a whole note; longer values are plain only.
const BASE = [
  ['1/512', 1 / 128], ['1/256', 1 / 64], ['1/128', 1 / 32], ['1/64', 1 / 16],
  ['1/32', 0.125], ['1/16', 0.25], ['1/8', 0.5], ['1/4', 1], ['1/2', 2],
  ['1/1',  4], ['2/1', 8], ['4/1', 16], ['8/1', 32], ['16/1', 64],
  ['32/1', 128],
]

export const DIV_BEATS  = {}
export const DIVISIONS  = []

for (const [name, beats] of BASE) {
  DIV_BEATS[name] = beats
  DIVISIONS.push(name)
  if (0.125 <= beats && beats <= 4) {
    DIV_BEATS[name + 'D'] = beats * 1.5
    DIV_BEATS[name + 'T'] = beats * 2 / 3
    DIVISIONS.push(name + 'D', name + 'T')
  }
}


// Beats per cycle for a division name, or undefined for non-note modes
export const beatsFor = div => DIV_BEATS[div]

// Transport tempo limits, shared by the worker (which clamps the tempo it
// runs at) and the title bar (which sets it).
export const MIN_BPM = 1
export const MAX_BPM = 1000000

// Longest song that can be given an end, whichever unit it is set in.  Around a
// day either way, so they bound a typo rather than any real arrangement.
export const MAX_BARS    = 65536
export const MAX_SECONDS = 86400

// A num:denom step division (see BeatSeq): its modifiers, and the powers of
// two 1..1024 either side of the colon.
export const MODS = {Straight: 1, Dotted: 1.5, Triplet: 2 / 3}
export const POW2 = Array.from({length: 11}, (_, i) => 1 << i)
