// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Shared definition of the polyphonic note signals passed between note sources,
// processors and instruments.  `key` was dropped -- the note number is derived
// from `freq` where needed (see freqToNote).
//
// These are the LANES of the `note` port type, in this order, and the order is
// the wire format: a note buffer is `buf[vo][lane]` exactly as an audio one is
// `buf[vo][ch]` (see engine/portTypes/note.js).  They are still four separate
// signal ports wherever a component has not been moved over yet, and the same
// names serve both.
export const NOTE = ['gate', 'freq', 'vel', 'pres']
export const GATE = 0, FREQ = 1, VEL = 2, PRES = 3

// A lane by name, for the `note:` key a port declares to say which one it takes
// from a note wired into it (see portTypes/note.js).
export const NOTE_LANE = Object.fromEntries(NOTE.map((n, i) => [n, i]))


// The four lanes as separate signal ports, each tagged with the lane it IS.
// Only the two converters declare these -- `NoteSplit` one way and `NoteJoin`
// the other -- since everything else deals in the bundle or in a single lane.
// `vel` rests at FULL rather than at 0, because a note built by hand without
// one is a note you meant to hear: 0 there is silence, and the old separate
// ports rested at whatever the leaf's own default was (unity, for a level).
export const noteLanes = () => Object.fromEntries(
  NOTE.map(m => [m, m == 'vel'
    ? {type: 'signal', note: m, min: 0, max: 1, default: 1}
    : {type: 'signal', note: m}]))


// A component that deals in ONE lane keeps that lane as its port rather than a
// bundle it would ignore: an envelope has a `gate` and nothing else.  The tag
// is what lets a note wired into it pick the right lane, and what names the
// lane when it drives a note port the other way (see portTypes/note.js).
export const lanePort = (lane, extra = {}) =>
  ({type: 'signal', note: lane, ...extra})


// Every lane through unchanged.  A processor copies the bundle and then writes
// whichever lanes it computes over the top -- one memcpy a lane, against having
// to remember which of the other three it did not touch.  A lane nothing writes
// holds what it held last block, which is a note that has already ended.
export const copyNote = (src, dst) => {
  for (let l = 0; l < NOTE.length; l++) dst[l].set(src[l])
}


// The lane a component reads, or its own setting where the note does not carry
// one.  An instrument whose pitch is also a control -- a string's tuning, a
// sampler's -- has to ask which of the two it is being given.
//
// The question is whether the LANE is driven, not whether the port is: a Beat
// Seq lane is a gate and a velocity and has no pitch to give, so a drum wired
// from one has a connected note whose freq rests at 0 -- and 0 Hz is not a
// pitch, it is the absence of one.  Asking `connected` handed a sampler 0 Hz
// and it played nothing, which is how a kit wired to a Beat Seq went silent.
//
// At rest and not merely zero-at-this-sample: a note that has ended holds its
// pitch (see PianoRoll, VoicePool), so a lane that is 0 for a WHOLE block is
// one nothing ever wrote.  One pass over a block of a voice, against the
// alternative of every note source declaring which lanes it fills -- which a
// Note Join cannot answer, since its lanes are whichever ones were wired.
export const laneOr = (inputs, lane, port, vo) =>
  inputs.note.connected && !atRest(inputs.note[vo][lane])
    ? inputs.note[vo][lane] : inputs[port][vo]

const atRest = buf => {
  for (let s = 0; s < buf.length; s++) if (buf[s] != 0) return false
  return true
}

// Fractional MIDI note number for a frequency (A4 = 69 = 440 Hz), and back.
export const freqToNote = freq => 69 + 12 * Math.log2(freq / 440)
export const noteToFreq = note => 440 * Math.pow(2, (note - 69) / 12)

// Tolerance, in semitones, when matching a freq-derived note to a target.
export const NOTE_MATCH_DELTA = 0.1

// The shortest a written note is allowed to get, in beats: what an Alt-resize
// stops at, and the floor every edit that trims one respects (see
// algo/timeRange.js and ui/kinds/note/NoteEditor.vue).  Shorter than this it
// is a click with a pitch, not a note.
export const MINDUR = 1 / 64

// Velocity is 0..1 on every wire in the app -- a Piano Roll, a Beat Seq and a
// MIDI file all speak it -- while MIDI itself carries a byte.  The conversion
// belongs at the edges that speak MIDI (MIDIHandler in and out, MIDIFile) and
// nowhere else: raw bytes on the wire used to make an instrument scaled by
// `vel` 127 times too loud from a keyboard and silent from a sequencer.
export const velFromMIDI = byte => byte / 127
export const velToMIDI = vel =>
  Math.max(0, Math.min(127, Math.round(vel * 127)))

// A MIDI channel as a port: 1-16 on the face, 0-15 on the wire.  A scalar not
// an enum so it can be wired -- on a MIDI Out a per-voice channel splits a poly
// part across channels.
export const channelInput = () => ({
  type: 'scalar', min: 1, max: 16, step: 1, default: 1, format: 'uint',
})

// A channel to listen on, as a setting: 0 is any of them (see engine/enums.js)
export const CHANNEL_LABELS = {0: 'Omni'}
for (let c = 1; c <= 16; c++) CHANNEL_LABELS[c] = 'Ch' + c

// Port or setting value to wire value.  Omni's 0 comes back as -1, which
// matches nothing.
export const toChannel = v => (Math.round(v) | 0) - 1

// Pitch classes.  Shared by the piano roll's keyboard and its scale controls,
// which a component declares in its config (so they live outside the UI).
export const NOTE_NAMES = [
  'C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

// The same by number, which is how a pitch class is carried: a root is a value
// 0..11 on a port or in a data setting, and this is what it reads as.  What the
// values ARE, so it belongs on the spec that holds them and not on the widget
// over it (see engine/enums.js and components/uiElement.js).
export const NOTE_LABELS =
  Object.fromEntries(NOTE_NAMES.map((n, i) => [i, n]))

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
