// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {MINDUR} from '../engine/note.js'

// What a SPAN OF TIME does to a pattern of notes, as against what the notes in
// it do -- which is every other command a piano roll has.  Deleting time closes
// the gap up, inserting it opens one, duplicating it repeats what is inside,
// and all three move whatever comes AFTER the range (see
// ui/kinds/note/NoteEditor.vue, which owns the range, the length and the
// undo step; what is here is only the arithmetic).
//
// A note is `{t, dur, note, ...}`: only `t` and `dur` are read, everything else
// is carried through untouched, so velocity, chance and the rest survive.
// Times are in beats and a range is [b0, b1).
//
// The whole difficulty is the note that STRADDLES an edge, and the two are
// inverses on exactly that case: delete trims it, insert stretches it.  Neither
// ever splits one -- a part chopped in half by an edit you made to the bar
// after it is not what anybody meant.


// The range's notes go, and everything after it moves back by its length.  A
// straddling note loses only what fell inside: one straddling the start keeps
// its start, and one straddling the END keeps what ran past it, from where the
// range began -- it was dropped whole, and a range taking the front off one
// event took all of it (Joseph, 2026-10-06).  What is left under MINDUR goes.
export function deleteTime(notes, b0, b1) {
  const by  = b1 - b0
  const out = []

  for (const n of notes) {
    const end = n.t + n.dur
    if (b0 <= n.t && n.t < b1) {                    // began inside
      if (MINDUR <= end - b1) out.push({...n, t: b0, dur: end - b1})
      continue
    }
    if (b1 <= n.t) out.push({...n, t: n.t - by})
    else if (end <= b0) out.push({...n})
    else out.push({...n,
      dur: Math.max(MINDUR, n.dur - (Math.min(end, b1) - b0))})
  }

  return out
}


// ...and the other way: a gap the length of the range opens at its start.  A
// straddling note is stretched across the gap rather than cut in two.
export function insertTime(notes, b0, b1) {
  const by = b1 - b0

  return notes.map(n => {
    if (b0 <= n.t) return {...n, t: n.t + by}
    return n.t + n.dur <= b0 ? {...n} : {...n, dur: n.dur + by}
  })
}


// The range's notes again, one range-length later.  Nothing is pushed aside:
// the copy lands on whatever is there, as duplicating a selection does -- so
// running it twice fills two ranges rather than three.
export function duplicateTime(notes, b0, b1) {
  const by  = b1 - b0
  const out = notes.map(n => ({...n}))

  for (const n of notes)
    if (b0 <= n.t && n.t < b1) out.push({...n, t: n.t + by})

  return out
}
