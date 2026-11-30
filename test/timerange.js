// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a span of time does to a pattern of notes (see algo/timeRange.js).
//
// The piano roll's Time tool is the only edit in the app that moves TIME rather
// than notes, and every case that matters is a note the range only partly
// covers: one that begins before it, one that ends inside it, one that spans it
// end to end.  Those are the three the arithmetic gets wrong, they are
// invisible until a part is played back, and a wrong one silently rewrites
// material the user did not select.
//
//   node test/timerange.js
import {deleteTime, insertTime, duplicateTime} from '../src/algo/timeRange.js'
import {MINDUR} from '../src/engine/note.js'
import {check, same, done} from './lib/check.js'

// A pattern laid out so that every relation to the range [4, 8) is in it once.
// `vel` rides along on one of them: what a time op must NOT do is drop the
// fields it does not understand.
const PAT = [
  {t: 0,   dur: 2,   note: 60, vel: 0.5},    // wholly before
  {t: 3,   dur: 2,   note: 62},              // straddles the start
  {t: 4,   dur: 1,   note: 64},              // wholly inside, at the edge
  {t: 6,   dur: 4,   note: 65},              // begins inside, ends after
  {t: 2,   dur: 10,  note: 67},              // spans the whole range
  {t: 8,   dur: 1,   note: 69},              // at the far edge: after
  {t: 12,  dur: 2,   note: 71},              // wholly after
]

const at = (list, note) => list.find(n => n.note == note)
const span = n => n && [n.t, +n.dur.toFixed(6)]


console.log('delete time [4, 8)')
{
  const out = deleteTime(PAT, 4, 8)

  same('what lies inside the range is gone',
    out.map(n => n.note).sort((a, b) => a - b), [60, 62, 65, 67, 69, 71])
  same('one that begins inside keeps what ran past it, from the range\'s start',
    span(at(out, 65)), [4, 2])

  same('...before it, untouched',            span(at(out, 60)), [0, 2])
  same('a note straddling the start is trimmed to the edge',
    span(at(out, 62)), [3, 1])
  same('one that spans the range loses exactly its length',
    span(at(out, 67)), [2, 6])
  same('what came after moves back by it',   span(at(out, 69)), [4, 1])
  same('...however far after',               span(at(out, 71)), [8, 2])

  check('fields it knows nothing about ride along', at(out, 60).vel == 0.5)
  check('the notes are copies, not the originals', at(out, 60) != PAT[0])
  same('the pattern it was given is untouched', span(PAT[5]), [8, 1])
}


console.log('...and the trim has a floor')
{
  // A note whose tail is all but inside the range: the leftover is a click
  // with a pitch, which is what MINDUR exists to stop
  const out = deleteTime([{t: 3.999, dur: 4, note: 60}], 4, 8)
  check(`a hair of a note is held at MINDUR, not ${at(out, 60).dur}`,
    at(out, 60).dur == MINDUR)
}


console.log('insert time [4, 8)')
{
  const out = insertTime(PAT, 4, 8)

  same('nothing is added or dropped', out.length, PAT.length)
  same('before the gap, untouched',            span(at(out, 60)), [0, 2])
  same('a note straddling the start STRETCHES, it does not split',
    span(at(out, 62)), [3, 6])
  same('one that spans the range stretches too', span(at(out, 67)), [2, 14])
  same('at the gap exactly, it moves',          span(at(out, 64)), [8, 1])
  same('...and so does everything after',       span(at(out, 69)), [12, 1])
}


console.log('the two are inverses')
{
  // Everything but the notes that BEGAN inside, which a delete threw away and
  // nothing can bring back -- so the round trip is run the other way round
  const back = deleteTime(insertTime(PAT, 4, 8), 4, 8)

  same('insert then delete is the pattern it started as',
    back.map(n => [n.note, n.t, n.dur]).sort(),
    PAT.map(n => [n.note, n.t, n.dur]).sort())
}


console.log('duplicate time [4, 8)')
{
  const out = duplicateTime(PAT, 4, 8)

  same('the two that begin inside it are written again', out.length,
    PAT.length + 2)

  const copies = out.slice(PAT.length)
  same('...one range-length later', copies.map(n => [n.note, n.t]),
    [[64, 8], [65, 10]])
  same('nothing already there is moved out of the way', span(at(out, 69)),
    [8, 1])

  // Run again from the range it leaves behind (the editor moves it on): the
  // copies must be of what is in the NEW range, not of the originals again
  // ...which means the copies themselves, and whatever else began in there
  const twice = duplicateTime(out, 8, 12)
  same('running it on the copy fills the next span',
    twice.slice(out.length).map(n => [n.note, n.t]),
    [[69, 12], [64, 12], [65, 14]])
}


done('timerange')
