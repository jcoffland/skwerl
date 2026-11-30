// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {slotsFor} from '../../algo/noteSched.js'
import {isSteps, stepsToEvents} from '../seqSteps.js'
import {NoteKind} from './NoteKind.js'
import {itemsIn} from '../setFile.js'

// A sequence: what a Beat Seq holds -- a one-row piano roll's pattern.  Events
// with a velocity, a length, a pressure, a chance and a range, and no pitch at
// all, placed anywhere and as long as they like (see docs/Clip_Kinds.md).
//
//   {notes: [{t, dur, vel, pres, chance, range}], play: {from, bars}}
//
// A note pattern less the note, so everything a pattern is -- its loop, its
// length, its repeats written out -- is NoteKind's.  It feeds the note port,
// because a trigger and a velocity IS a note as far as the wire is concerned:
// on voice 0 alone, the rest of the lane's width at rest, and the freq lane at
// 0, which a drum reads as no pitch at all (see engine/note.laneOr).
export class SeqKind extends NoteKind {
  static kind  = 'seq'
  static media = 'seq'
  static label = 'Sequence'
  static poly  = false        // voice 0 alone, see prepare

  // Its voices, its rests and its audition are the note port's, whichever of
  // the two kinds a clip on that lane is
  static get port() {return NoteKind}

  static blank({bars = 1} = {}) {return {notes: [], play: {from: 0, bars}}}


  // One voice, and no pitch: an event starting inside another cuts it short,
  // which is the overlap being the later one's (see noteSched.slotsFor)
  static prepare(clip, {beats}) {
    const {from, len} = NoteKind.loop(clip, beats)
    const notes = (clip.notes ?? []).filter(n => from < n.t + n.dur)
      .map(n => ({...n, t: n.t - from}))

    return {slots: slotsFor(notes, len, 1, false), len}
  }


  // As a note pattern, but a pass over the loop is an ONSET whatever the event
  // under the head (see noteSched.NoteVoices.repass).  The pass counts the
  // lane's own time round as well, or a clip played once a time round would
  // come back at the same one.
  static play(e, at, out, s, st, c) {
    st.voices.repass(c.pass[s] * 65536 +
      Math.floor((c.x[s] - e.clip.at) / e.bars))

    NoteKind.play(e, at, out, s, st, c)
  }


  // A `.skwerl-seq` file's sequences, each one whole and safe to play: events,
  // or a row of steps as a Beat Seq used to hold them, read as the events it
  // plays (see engine/seqSteps.js).  A set (see engine/setFile.js) -- or,
  // written before that, `{patterns}`, or one bare sequence.  `beats` is the
  // song's bar, which a row of steps needs to say how many bars it loops over.
  static patternsOf(file, beats = 4) {
    const list = itemsIn(file, f => Array.isArray(f?.patterns) ? f.patterns
      : 0 < f?.steps || Array.isArray(f?.notes) ? [f] : [])

    return list.map(p => SeqKind.clean(isSteps(p)
      ? stepsToEvents({div: file?.div, ...p}, beats) : p))
  }


  // A pattern whatever it was handed: finite times, lengths and values, and a
  // loop of a bar where it had none.  Its name kept, where it has one: a
  // bank's, through its file.
  static clean(p) {
    const num = (v, d) => Number.isFinite(+v) ? +v : d
    const unit = (v, d) => Math.max(0, Math.min(1, num(v, d)))

    return {
      ...typeof p?.name == 'string' && {name: p.name},
      notes: (Array.isArray(p?.notes) ? p.notes : [])
        .filter(n => 0 <= num(n?.t, -1) && 0 < num(n?.dur, 0))
        .map(n => {
          const out = {t: +n.t, dur: +n.dur, vel: unit(n.vel, 0.8)}
          for (const k of ['pres', 'chance', 'range'])
            if (n[k] != undefined) out[k] = unit(n[k], 0)
          return out
        }),
      play: {from: Math.max(0, num(p?.play?.from, 0)),
        bars: 0 < p?.play?.bars ? +p.play.bars : 1},
    }
  }
}
