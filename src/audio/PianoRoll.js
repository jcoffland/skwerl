import {ACTIVE}                        from '../engine/VoicePool.js'
import {activeAt, emit, newHold}       from '../algo/noteSched.js'
import Audition                        from '../engine/Audition.js'
import Random                          from '../algo/Random.js'
import PlayHead, {playInput, PlayClock} from '../algo/PlayHead.js'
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
export default class PianoRoll {
  constructor(ctx) {
    // Notes it may sound at once, and the slots the pool carries for them --
    // twice as many, so a note's release rings on while its replacement starts
    // (see VoicePool).  The coloring stops at the notes; the rest is that
    // headroom, and the preview auditions on what is left over.
    this.maxVoices = ctx.nVoices || ctx.voices.length
    this.nSlots    = ctx.voices.length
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
        patterns:  [{notes: [], play: {from: 0, bars: 4}}],
        pattern:   0,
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
    this.slots        = []
    this.len          = 0           // the loop, in beats
    this.from         = 0           // ...and where it starts
    this.pos          = 0           // beats into the loop
    this.clock.reset()
    this.audition     = new Audition  // notes held from the editor
    // Per SLOT, not per note: `process` walks every voice the pool carries,
    // the release headroom and the preview's spares included
    this.playing     = new Array(this.nSlots).fill(false)
    // `live` and `rvel` are rolled once per onset: whether this occurrence of
    // the note sounds, and the velocity it sounds at (see process)
    this.hold        = Array.from({length: this.nSlots}, newHold)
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
  onEdit(config) {
    const {patterns, pattern} = config.data
    this.pat = patterns[pattern]
    this.layout(this.bar)
  }


  // ...against a bar of `beats`
  layout(beats) {
    const {from} = NoteKind.loop(this.pat, beats)
    const prep   = this.pat ? NoteKind.prepare(this.pat, {nv: this.maxVoices, beats})
      : {slots: [], len: 0}

    this.slots = prep.slots
    this.len   = prep.len
    this.from  = from
  }


  // Where the play head is, in beats into the pattern
  update(config, ctx) {
    if (this.len) ctx.update(config.state.pattern._index, this.from + this.pos)
  }


  process(inputs, outputs, ctx) {
    const nv   = ctx.voices.length
    const note = outputs.note
    if (ctx.barBeats != this.bar) this.layout(this.bar = ctx.barBeats)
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
    const playing   = this.playing
    playing.fill(false)

    let beat = ctx.beat

    // The clock -- a wired phase, else the song's beat with the groove in it --
    // and the head on it, gated or free-running (see algo/PlayHead.step)
    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]
      const now = this.clock.now(clockConn ? phase[0][s] : undefined,
        beat + ctx.grooveOut[s])

      head.step(gateConn ? gateIn[0][s] : null, play, now, 1, len)
      this.pos = head.pos

      for (let v = 0; v < nv; v++) {
        const slot = this.slots[v]
        const on   = head.playing && slot ? activeAt(slot, this.pos) : null

        if (emit(note, v, s, on, this.hold[v], ctx.bps[s], this.rand))
          playing[v] = true
      }
    }

    this.updateVoices(ctx, nv, playing)
    this.audition.write(outputs.note, ctx.voices, nv, playing)
  }


  // Live audition (draw/record/key), triggered like a MIDI key via onNote()
  // (not a port).  Payload is {n, on}; a plain number is back-compat
  // (n >= 0 = note on, negative = all notes off).
  onNote(v) {
    if (typeof v == 'number') v = {n: v, on: v >= 0}
    this.audition.push(v)
  }


  // Mark a voice ACTIVE while the sequencer is sounding it, and claim it live so
  // the pool cannot retire one mid-note.
  //
  // What happens AFTER the note is the pool's, not this component's: it holds a
  // voice through ACTIVE -> GRACE -> IDLE for as long as anything downstream
  // keeps it live -- an envelope in its release, a string still ringing -- and
  // gives it 50ms of grace besides (see VoicePool.processInputs).
  //
  // This used to retire the voice here instead, reading `voice.live` to decide
  // whether anything still wanted it.  That read is ALWAYS false: the pool runs
  // before the components and resets `live` to `voice.on`, which a roll-rooted
  // pool never sets -- so the envelope's claim from the previous block was
  // already gone by the time this looked.  Every voice was cut on the last
  // sample of its note, taking its release and any tail after it, and the one
  // voice that escaped was voice 0, which is `keep` and so was exempt.  Which
  // is exactly what it sounded like: the first note rang on and every other one
  // stopped dead.
  updateVoices(ctx, nv, playing) {
    for (let v = 0; v < nv; v++)
      if (playing[v]) {
        ctx.voices[v].state = ACTIVE
        ctx.voices[v].live  = true
      }
  }
}
