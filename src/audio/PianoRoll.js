// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Random                          from '../algo/Random.js'
import PlayHead, {playInput, PlayClock} from '../algo/PlayHead.js'
import {bankAt}                        from '../algo/util.js'
import {NoteKind}                      from '../engine/kinds/NoteKind.js'

// Inspector choices: 0 = omni + the 16 channels.  The scales and the pitch
// classes are named sets (see engine/enums.js)
const CHANNELS = {0: 'Omni'}
for (let c = 1; c <= 16; c++) CHANNELS[c] = 'Ch' + c


// Sequenced polyphonic note source.  Notes live in config.data (persisted) and
// are edited via the generic `edit` command; the audio side rebuilds a
// per-voice schedule in onEdit().  It roots its own voice domain (polySource)
// and drives that pool: marking voices active/releasing and writing
// gate/freq/vel/pres per sample.
//
// `gate` starts it and `play` says what follows (see PlayHead); the pattern's
// own loop is the span it runs over.  With no gate wired the looping modes
// free-run against the song's own beat count, so the pattern stays on the
// transport's grid.
//
// The patterns are banks.  The one on show plays, or the one a wired `bank`
// picks, at once and with the head kept where it is (see util.bankOf).
export default class PianoRoll {
  constructor(ctx) {
    // Notes it may sound at once.  The pool carries twice as many slots, so a
    // note's release rings on while its replacement starts (see VoicePool):
    // the coloring stops at the notes, the rest is that headroom, and the
    // preview auditions on what is left over (see NoteKind.lane).
    this.maxVoices = ctx.nVoices || ctx.voices.length
    this.head      = new PlayHead
    this.clock     = new PlayClock       // beats, from a wired phase input
    // A stream of this roll's own, from the engine's seed source -- not
    // `Math.random`, which every component in the patch would be drawing from
    // at once (see algo/seed.js).  NOT reset with the rest: a reset is a
    // transport event, and re-seeding there would make the same pass repeat.
    this.rand      = new Random(ctx.nextSeed?.() ?? 1)
    // The bar the notes were last laid out for.  The loop is in bars and the
    // notes in beats, and the signature can change under it (see process).
    this.bar       = ctx.barBeats || 4
    // Where the head is and which bank is playing, for the roll (see update)
    this.msg       = new Float32Array(2)
    this.msgBytes  = new Uint8Array(this.msg.buffer)
    this.wired     = false             // whether anything picks the bank
    this.reset()
  }


  static get config() {
    return {
      polySource: true,

      inputs: {
        // Structural: it decides how wide everything downstream is (see MIDIIn).
        // The greedy voice colouring is rebuilt from it, which _build does by
        // replaying onEdit after a resize.
        voices: {
          type: 'scalar', port: false, structural: true, format: 'uint',
          min: 1, max: 16, step: 1, default: 8,
        },
        phase: {type: 'signal'},
        gate:  {type: 'signal', note: 'gate'},       // rising edge = play from the top
        play:  playInput('loop'),
        bank:  {type: 'signal'},                     // [0, 1] across the banks
      },

      outputs: {note: {type: 'note'}},

      // The roll itself: the pattern on show, drawn and edited.  Named for
      // what it holds, not for the position the worker pushes to it.
      state: {pattern: {}},

      // Persistent, edited via the `edit` command.  A pattern is a note clip's
      // content: its notes and the loop it plays, `play: {from, bars}` with
      // `from` in beats (see NoteKind).  Each note
      // is {t, dur} in beats, note 0-127, vel/pres 0-1, glide 0-1 (portamento
      // from the previous pitch, as a fraction of the note's dur), chance 0-1
      // (how likely it is to sound, rolled per pass) and range 0-1 (how far
      // its velocity may wander, rolled with it).
      data: {
        banks:     [{notes: [], play: {from: 0, bars: 4}}],
        bank:      0,
        // Editor settings, kept here so they survive closing the panel and are
        // one setting however many places draw the roll -- under the kind, as
        // every host of a note editor keeps them (see ui/editor/prefs.js)
        prefs: {note: {
          scale:     'Chromatic', // UI-only: scale-view highlighting/snap
          root:      0,
          scaleLock: true,
          channel:   0,           // UI-only: 0 = omni, 1-16 record/export filter
          snap:      0.25,        // the grid an edit lands on, in beats
          // the open expression lane: '' vel pres glide chance range
          lane:      '',
          fold:      false,       // show only the pitches that have notes
        }},
      },

      // The one data setting that is not an editing pref: which channel to
      // listen to is about the instrument and not about the picture, and the
      // editor's toolbar is for what is done to the notes.  The inspector is
      // where a `controls` entry is reached (see components/CompControls.vue).
      controls: [
        {path: ['prefs', 'note', 'channel'], label: 'MIDI channel', ui: 'select',
          choices: Object.keys(CHANNELS).map(Number), labels: CHANNELS},
      ],
    }
  }


  reset() {
    this.head.reset()
    this.pats         = [null]      // the banks, from onEdit()
    this.preps        = [{slots: [], len: 0, from: 0}]   // ...laid out
    this.shown        = 0           // the bank on show
    this.on           = 0           // ...and the one playing
    this.slots        = []
    this.len          = 0           // the loop, in beats
    this.from         = 0           // ...and where it starts
    this.pos          = 0           // beats into the loop
    this.clock.reset()
    // Its voices and the notes held from the editor: a note clip's port, which
    // is what this plays through (see NoteKind.lane)
    this.st           = NoteKind.lane()
    this.c            = {pool: {voices: null}}
  }





  // Greedy interval coloring: assign notes to voices so each voice holds a
  // sorted, non-overlapping list.  Rebuilt on every edit.
  //
  // A voice not used yet is taken before any that is merely FREE, so a line
  // rotates through the roster instead of landing on voice 0 every time.  That
  // is what a keyboard does (VoicePool._nextVoice prefers an idle voice), and
  // it is what the release headroom is for: reusing the voice a note just
  // finished on re-attacks it, and the tail that should have rung there is gone
  // -- measured at 26 dB of a 2s release on two notes a beat apart.
  //
  // Room is then measured on the CIRCLE rather than the line, because the
  // pattern loops: the note ending at the pattern's end is next to the one
  // starting at 0, and one voice holding both cuts that tail every pass.  So a
  // candidate is scored by the tighter of the gap BEFORE it and the gap after
  // it to whatever the wrap brings back, and the widest wins.  (The loop range
  // is the pattern's own, so the wrap is the loop's.)
  //
  // Which voice each note is given, so no voice ever holds two at once.  The
  // algorithm is shared: a Lanes lane assigns its clips' notes exactly the same
  // way, against a pool of its own (see algo/noteSched.js, NoteKind).
  //
  // Every bank, so a switch costs nothing on the audio thread -- and all of
  // them on every edit, as a Lanes lays out every clip (see Lanes.onEdit).
  onEdit(config) {
    const {banks, bank} = config.data
    this.pats  = banks?.length ? banks : [null]
    this.shown = this.pats[bank] ? bank : 0
    this.layout(this.bar)
    this.pick(this.shown)
  }


  // ...against a bar of `beats`
  layout(beats) {
    this.preps = this.pats.map(p => p ? {from: NoteKind.loop(p, beats).from,
      ...NoteKind.prepare(p, {nv: this.maxVoices, beats})}
      : {slots: [], len: 0, from: 0})
  }


  // The bank that plays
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
    const nv   = ctx.voices.length
    const note = outputs.note
    if (ctx.barBeats != this.bar) this.layout(this.bar = ctx.barBeats)
    this.wired = !!inputs.bank?.connected
    this.pick(bankAt(inputs.bank, 0, this.preps.length, this.shown))
    const len  = this.len

    if (!len) {
      for (let v = 0; v < nv; v++)
        for (let l = 0; l < note[v].length; l++) note[v][l].fill(0)
      return
    }

    const phase     = inputs.phase
    const gateIn    = inputs.gate
    const play      = inputs.play
    const head      = this.head
    const clockConn = phase.connected
    const gateConn  = gateIn.connected
    const st        = this.st
    const c         = this.c
    c.pool.voices   = ctx.voices
    NoteKind.begin(note, st, c)

    let beat = ctx.beat

    // The clock -- a wired phase, else the song's beat with the groove in it --
    // and the head on it, gated or free-running (see algo/PlayHead.step)
    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]
      const now = this.clock.now(clockConn ? phase[0][s] : undefined,
        beat + ctx.grooveOut[s])

      head.step(gateConn ? gateIn[0][s] : null, play, now, 1, len)
      this.pos = head.pos

      st.voices.sample(note, s, st.n, head.playing ? this.slots : null,
        this.pos, ctx.bps[s], this.rand)
    }

    NoteKind.end(note, st, c)
  }


  // Live audition (draw/record/key), triggered like a MIDI key via onNote()
  // (not a port).  Payload is {n, on}; a plain number is back-compat
  // (n >= 0 = note on, negative = all notes off).
  onNote(v) {
    if (typeof v == 'number') v = {n: v, on: v >= 0}
    this.st.audition.push(v)
  }
}
