// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The chord a Harmonizer builds: a level per semitone offset from the note
// being sung.  The audio node and its face both read from here, so what is
// drawn is what is heard.
//
// An offset rather than a note, because the singer decides the note.  0 is the
// sung pitch itself -- a unison copy, which is how the lead is put back
// through the same processing as the harmony rather than sitting outside it.

// An octave below the sung note to two above.  This range IS the limit on how
// many notes can sound: every one costs its own grain pipeline per audio voice
// -- 0.045ms a block, so the whole span drawn is 63% of one -- and the editor
// cannot offer more than it has bars.  Nothing is capped below that: a note
// drawn and not heard is worse than a cost the CPU meter shows and an undo
// takes back.
export const LO   = -12
export const HI   =  24
export const SPAN = HI - LO + 1

export const semisAt = i => LO + i
export const indexOf = semis => semis - LO

// The component's config.data.  A function, so no two instances share one
// array.  A plain unison, so a fresh one passes the voice through and the
// first bar drawn is an addition to something audible rather than to silence.
// Semitones -> the stored shape, which is keyed by bar index and sparse: a
// chord is a handful of notes out of SPAN, and what is kept should say so.
export const bagOf = semis => Object.fromEntries(
  Object.entries(semis).map(([s, v]) => [indexOf(+s), v]))


// Chords worth starting from, in semitones from the sung note.  Named for what
// they sound like rather than for their theory -- a preset is for getting
// somewhere audible in one click and drawing on it from there.
//
// `Choir` is the one that is not a plain chord: octaves either side pulled back
// under the middle, which is how a stack reads as several people rather than as
// one voice multiplied.
const CHORDS = {
  'Unison':      {0: 1},
  'Major 3rd':   {0: 1, 4: 1},
  'Minor 3rd':   {0: 1, 3: 1},
  'Fifth':       {0: 1, 7: 1},
  'Octave Up':   {0: 1, 12: 1},
  'Octave Down': {'-12': 1, 0: 1},
  'Major':       {0: 1, 4: 1, 7: 1},
  'Minor':       {0: 1, 3: 1, 7: 1},
  'Choir':       {'-12': 0.7, 0: 1, 4: 0.8, 7: 0.8, 12: 0.5},
}

export const PRESETS = Object.fromEntries(
  Object.entries(CHORDS).map(([name, c]) => [name, () => bagOf(c)]))

export const PRESET_NAMES = Object.keys(CHORDS)

export const defaults = () => ({notes: PRESETS['Unison']()})


// What is ON, low to high: `{semis, level}` per sounding note
export function chordOf(data) {
  const notes = data?.notes ?? {}
  const out   = []

  for (let i = 0; i < SPAN; i++) {
    const level = notes[i] ?? 0
    if (0 < level) out.push({semis: semisAt(i), level})
  }

  return out
}


// What the editor draws: one value per semitone, dense
export function barsOf(data) {
  const notes = data?.notes ?? {}
  return Array.from({length: SPAN}, (_, i) => notes[i] ?? 0)
}
