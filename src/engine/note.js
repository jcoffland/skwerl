// Shared definition of the polyphonic note signals passed between note sources,
// processors and instruments -- one port each.  `key` was dropped -- the note
// number is derived from `freq` where needed (see freqToNote).
export const NOTE = ['gate', 'freq', 'vel', 'pres']

// Fractional MIDI note number for a frequency (A4 = 69 = 440 Hz), and back.
export const freqToNote = freq => 69 + 12 * Math.log2(freq / 440)
export const noteToFreq = note => 440 * Math.pow(2, (note - 69) / 12)

// Tolerance, in semitones, when matching a freq-derived note to a target.
export const NOTE_MATCH_DELTA = 0.1

// A MIDI channel as a port: 1-16 on the face, 0-15 on the wire.  A scalar not
// an enum so it can be wired -- on a MIDI Out a per-voice channel splits a poly
// part across channels.  `omni` adds 0, meaning any channel, which only an
// input has a use for.
export const channelInput = omni => ({
  type: 'scalar', min: omni ? 0 : 1, max: 16, step: 1, default: omni ? 0 : 1,
  format: 'uint',
  help: omni ? 'Channel to listen on, 0 for any' : 'Channel to send on',
})

// Port value to wire value.  Omni's 0 comes back as -1, which matches nothing.
export const toChannel = v => (Math.round(v) | 0) - 1

// Pitch classes.  Shared by the piano roll's keyboard and its scale controls,
// which a component declares in its config (so they live outside the UI).
export const NOTE_NAMES = [
  'C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

export const SCALES = {
  Chromatic:        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  Major:            [0, 2, 4, 5, 7, 9, 11],
  Minor:            [0, 2, 3, 5, 7, 8, 10],
  Dorian:           [0, 2, 3, 5, 7, 9, 10],
  Mixolydian:       [0, 2, 4, 5, 7, 9, 10],
  'Harmonic Minor': [0, 2, 3, 5, 7, 8, 11],
  'Melodic Minor':  [0, 2, 3, 5, 7, 9, 11],
  'Pentatonic Maj': [0, 2, 4, 7, 9],
  'Pentatonic Min': [0, 3, 5, 7, 10],
  Blues:            [0, 3, 5, 6, 7, 10],
  'Whole Tone':     [0, 2, 4, 6, 8, 10],
}
