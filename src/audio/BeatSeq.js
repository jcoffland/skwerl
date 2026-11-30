// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {GATE, FREQ, VEL, PRES} from '../engine/note.js'
import PlayHead, {playInput, PlayClock} from '../algo/PlayHead.js'
import {NoteVoices} from '../algo/noteSched.js'
import Random  from '../algo/Random.js'
import {bankAt} from '../algo/util.js'
import {SeqKind} from '../engine/kinds/SeqKind.js'
import {NoteKind} from '../engine/kinds/NoteKind.js'


// A beat sequencer: one row of events, each with a velocity, a length, a
// pressure, a chance and a range, and no pitch at all -- a one-row piano roll
// (see docs/Clip_Kinds.md).  It is exactly what a seq clip on a Lanes lane
// holds; a stack of them is a Lanes.
//
// The pattern on show plays, over its own loop, or the one a wired `bank` picks;
// the patterns are banks, as a Piano Roll's are, and each is laid out and
// played the same way -- one voice,
// its freq lane at 0 (see engine/kinds/SeqKind.js).  An event starting inside
// another cuts it short, and a pass over the loop is an onset whatever is under
// the head, so a pattern of one event that fills its loop still retriggers.
//
// `gate` starts it and `play` says what follows.  With no gate wired the
// looping modes free-run against the song's own beat count, so every pattern
// lands on the transport's grid whatever its length and whenever it was added.
export default class BeatSeq {
  constructor(ctx) {
    this.head  = new PlayHead
    this.clock = new PlayClock              // beats, from a wired phase input
    // The one voice's note lanes, before they are copied to every voice there
    // is (see process)
    this.out   = [[GATE, FREQ, VEL, PRES].map(() => new Float32Array(_BLOCK_))]
    // A stream of its own for the chance and the range (see PianoRoll)
    this.rand  = new Random(ctx.nextSeed?.() ?? 1)
    this.bar   = ctx.barBeats || 4
    this.pats  = [SeqKind.blank()]          // the banks, from onEdit()
    this.shown = 0                          // the bank on show
    this.on    = 0                          // ...and the one playing
    // Where the head is and which bank is playing, for the roll (see update)
    this.msg      = new Float32Array(2)
    this.msgBytes = new Uint8Array(this.msg.buffer)
    this.wired    = false               // whether anything picks the bank
    this.layout(this.bar)
    this.pick(0)
    this.reset()
  }


  static get config() {
    return {
      // No voice of its own: a pattern is one decision however many notes are
      // held, so a wired gate must not drag it -- and everything downstream of
      // it -- into running once per voice.
      voiceless: true,

      inputs: {
        phase: {type: 'signal'},       // clock; the internal groove if unwired
        gate:  {type: 'signal', note: 'gate'},       // rising edge = play from the top
        play:  playInput('loop'),
        bank:  {type: 'signal'},       // [0, 1] across the banks
      },

      // A pattern IS a note -- when it fires and how hard -- so it leaves as
      // one, and a drum takes it on a single wire (see engine/note.js).
      outputs: {note: {type: 'note'}},

      // The row, and where the play head is: beats into the pattern
      state: {pattern: {}},

      // Persistent, edited via the `edit` command.  Its patterns are banks,
      // always at least one; `bank` is the one on show.  Its face is
      // src/faces/BeatSeq.json.
      data: {
        banks: [SeqKind.blank()],
        bank:  0,
      },
    }
  }


  // Transport and runtime state only; the pattern comes from onEdit()
  reset() {
    this.head.reset()
    this.clock.reset()
    this.voices    = new NoteVoices(1)  // one, as a seq clip's (see SeqKind)
    this.pos       = 0                  // beats into the loop
  }


  // The banks, and which is on show.  A setting is never a reason to start it
  // over, so the head keeps where it is (see algo/PlayHead.js).
  onEdit(config) {
    const {banks, bank} = config.data
    this.pats  = banks?.length ? banks : [SeqKind.blank()]
    this.shown = this.pats[bank] ? bank : 0
    this.layout(this.bar)
    this.pick(this.shown)
  }


  // ...each laid onto its one voice against a bar of `beats`
  layout(beats) {
    this.preps = this.pats.map(p =>
      ({...SeqKind.prepare(p, {beats}), from: NoteKind.loop(p, beats).from}))
  }


  // The bank that plays (see PianoRoll.pick)
  pick(i) {
    if (!this.preps[i]) i = 0
    const prep = this.preps[i]

    this.on    = i
    this.slots = prep.slots
    this.len   = prep.len
    this.from  = prep.from
  }


  // Where the play head is, in beats into the pattern, and which bank it is in
  // -- -1 where nothing is wired to `bank`, which is whichever is on show.  Not
  // its index: a switch reaches the UI before the next of these does, so the
  // old one would read as another bank playing until then.
  update(config, ctx) {
    this.msg[0] = this.len ? this.from + this.pos : 0
    this.msg[1] = this.wired ? this.on : -1
    ctx.update(config.state.pattern._index, this.msgBytes)
  }


  process(inputs, outputs, ctx) {
    if (ctx.barBeats != this.bar) this.layout(this.bar = ctx.barBeats)
    this.wired = !!inputs.bank?.connected
    this.pick(bankAt(inputs.bank, 0, this.preps.length, this.shown))

    const phase  = inputs.phase
    const len    = this.len
    const head   = this.head
    const play   = inputs.play
    const trig   = inputs.gate
    const gated  = trig.connected
    const one    = this.out
    const voices = this.voices
    let beat     = ctx.beat

    voices.begin(one, 1)

    // The clock -- a wired phase, else the song's beat with the groove in it --
    // and the head on it, gated or free-running (see algo/PlayHead.step)
    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]
      const now = this.clock.now(phase.connected ? phase[0][s] : undefined,
        beat + ctx.grooveOut[s])

      if (!len) {
        voices.sample(one, s, 1, null, 0, ctx.bps[s], this.rand)
        continue
      }

      head.step(gated ? trig[0][s] : null, play, now, 1, len)
      this.pos = head.pos

      // A new pass is a new onset: `e` is the head UNWRAPPED, so its count of
      // loops is what catches a wrap or a bounce turnaround coming back to the
      // event it was already on
      voices.repass(Math.floor(head.e / len))
      voices.sample(one, s, 1, head.playing ? this.slots : null, this.pos,
        ctx.bps[s], this.rand)
    }

    // The one voice's lanes onto every voice sounding, freq at 0 and all: what
    // a drum wants off one is the trigger and how hard (see engine/note.js)
    const out = outputs.note

    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        for (let l = 0; l < one[0].length; l++) out[vo][l].set(one[0][l])
  }
}
