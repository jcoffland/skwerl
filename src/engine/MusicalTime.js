// Musical note-division → beats-per-cycle (a whole note = 4 quarter-note
// beats).  Suffix D = dotted (x1.5), T = triplet (x2/3).  Dotted/triplet
// variants are provided up to a whole note; longer values are plain only.
const BASE = [
  ['1/32', 0.125], ['1/16', 0.25], ['1/8', 0.5], ['1/4', 1], ['1/2', 2],
  ['1/1',  4], ['2/1', 8], ['4/1', 16], ['8/1', 32], ['16/1', 64],
]

export const DIV_BEATS = {}
export const DIVISIONS  = []

for (const [name, beats] of BASE) {
  DIV_BEATS[name] = beats
  DIVISIONS.push(name)
  if (beats <= 4) {
    DIV_BEATS[name + 'D'] = beats * 1.5
    DIV_BEATS[name + 'T'] = beats * 2 / 3
    DIVISIONS.push(name + 'D', name + 'T')
  }
}


// Beats per cycle for a division name, or undefined for non-note modes
export const beatsFor = div => DIV_BEATS[div]
