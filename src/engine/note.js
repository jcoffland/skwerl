// Shared definition of the polyphonic "note" bundle carried on a single grouped
// port between note sources, processors and instruments.  `key` was dropped --
// the note number is derived from `freq` where needed (see freqToNote).
export const NOTE = ['gate', 'freq', 'vel', 'pres']

// Fractional MIDI note number for a frequency (A4 = 69 = 440 Hz).
export const freqToNote = freq => 69 + 12 * Math.log2(freq / 440)

// Tolerance, in semitones, when matching a freq-derived note to a target.
export const NOTE_MATCH_DELTA = 0.1
