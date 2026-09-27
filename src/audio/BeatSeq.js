import {GATE, VEL}  from '../engine/note.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'
import {stepAt, newStep} from '../algo/noteSched.js'
import {BLANK_SEQ, stepBeats} from '../engine/seqData.js'


// A velocity step sequencer: one pattern of steps, each with a velocity and a
// length and no pitch at all.  It is one lane of steps, exactly what a seq clip
// on a Lanes lane holds -- a stack of them is a Lanes (see
// docs/BeatSeq_Clips.md).
//
// Per-step velocities and gate lengths live in config.data (persisted) and are
// edited via the generic `edit` command.  The pattern on show plays, at its own
// step size and over its own step count (see engine/seqData.js); the others are
// banks, as a Piano Roll's are.  The audio side tracks a position in steps (see
// PlayHead) and emits a gate + velocity pair.  The gate drops for GAP samples
// at every onset so repeated steps retrigger a downstream envelope, and stays
// up for the step's length whenever it has velocity.
//
// `gate` starts it and `play` says what follows.  With no gate wired the
// looping modes free-run against the song's own beat count, so every pattern
// lands on the transport's grid whatever its length and whenever it was added.
export default class BeatSeq {
  constructor(ctx) {
    this.gate = new Float32Array(_BLOCK_)
    this.vel  = new Float32Array(_BLOCK_)
    this.now  = new Float64Array(_BLOCK_)  // the clock, in beats
    this.head = new PlayHead
    this.seq  = BLANK_SEQ()                // replaced by onEdit()
    this.rate = 4                          // steps a beat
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
      },

      // A pattern IS a note -- when it fires and how hard -- so it leaves as
      // one, and a drum takes it on a single wire (see engine/note.js).
      outputs: {note: {type: 'note'}},

      // The step view, and where the play head is: steps into the pattern
      state: {pattern: {}},

      // Persistent, edited via the `edit` command.  Always at least one
      // pattern; `pattern` is the one on show.  Its face, and the step size in
      // the inspector, are src/faces/BeatSeq.json.
      data: {
        patterns: [BLANK_SEQ()],
        pattern:  0,
      },
    }
  }


  // Transport and runtime state only; the pattern comes from onEdit()
  reset() {
    this.head.reset()
    this.st        = newStep()
    this.clock     = 0          // beats, from a wired phase input
    this.phasePrev = 0          // last clock phase, for delta integration
    this.pos       = -1         // ...and where the head was last reported
  }


  // The pattern on show.  A setting is never a reason to start it over, so the
  // head keeps where it is (see algo/PlayHead.js).
  onEdit(config) {
    const {patterns, pattern} = config.data
    const seq = patterns?.[pattern] ?? patterns?.[0] ?? BLANK_SEQ()

    this.seq  = {...seq, steps: Math.max(1, Math.round(seq.steps || 0)),
      vels: seq.vels ?? [], lens: seq.lens ?? []}
    // Steps a beat: what the division is worth, with no rate of its own.  A
    // pattern is run faster or slower by the clock it is given.
    this.rate = 1 / Math.max(1e-6, stepBeats(seq))
  }


  update(config, ctx) {
    const pos = this.head.pos
    if (pos == this.pos) return

    this.pos = pos
    ctx.update(config.state.pattern._index, pos)
  }


  process(inputs, outputs, ctx) {
    const phase = inputs.phase
    const now   = this.now
    const seq   = this.seq
    const steps = seq.steps
    const rate  = this.rate
    const head  = this.head
    const play  = inputs.play
    const trig  = inputs.gate
    const gated = trig.connected
    let clock   = this.clock
    let beat    = ctx.beat

    // The clock.  A wired phase is a per-beat position with no absolute count,
    // so its beats are accumulated here; ctx.beat is the song's own count,
    // which is what an ungated pattern locks to.
    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]

      if (phase.connected) {
        let d = phase[0][s] - this.phasePrev
        if (d < -0.5) d += 1
        else if (0.5 < d) d -= 1
        this.phasePrev = phase[0][s]
        now[s] = clock += d

      } else now[s] = beat + ctx.grooveOut[s]
    }

    this.clock = clock

    // Ungated, the looping modes free-run from the song's own beat 0; trigger
    // and one-shot have nothing to start them, so they sit idle
    if (!gated) {
      if (play == 'loop' || play == 'bounce') head.run(0, rate, ctx.beat)
      else head.playing = false
    }

    for (let s = 0; s < _BLOCK_; s++) {
      const at = now[s]

      if (gated) head.gate(trig[0][s], play, at, rate)
      head.at(at, rate, steps, play)

      // The onset rule is shared with a Lanes lane, which plays the same kind
      // of pattern off a clip instead of a play head (see algo/noteSched.js).
      // `e` is UNWRAPPED, so its pass count is what catches a loop wrap or a
      // bounce turnaround re-entering the step it was already on.
      const on = stepAt(seq, head.pos, Math.floor(head.e / steps), this.st)

      this.gate[s] = head.playing ? on : 0
      this.vel[s]  = this.st.vel
    }

    // No pitch of its own, so `freq` and `pres` stay at 0: what a drum wants
    // off one is the trigger and how hard (see engine/note.js).
    const out = outputs.note

    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) {
        out[vo][GATE].set(this.gate)
        out[vo][VEL].set(this.vel)
      }
  }
}
