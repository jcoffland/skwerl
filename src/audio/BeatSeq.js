import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'
import PlayHead, {playInput} from '../algo/PlayHead.js'

const GAP = 1   // samples the gate is forced low at each step onset


// Velocity step sequencer.  Per-step velocities and gate lengths live in
// config.data (persisted) and are edited via the generic `edit` command; the
// audio side tracks a position in steps (see PlayHead) and emits a gate +
// velocity pair.  The gate drops for GAP samples at every onset so repeated
// steps retrigger a downstream envelope, and stays up for the step's length
// whenever it has velocity.
//
// `gate` starts it and `play` says what follows.  With no gate wired the
// looping modes free-run against the song's own beat count, so every pattern
// lands on the transport's grid whatever its length and whenever it was added.
export default class BeatSeq {
  constructor(ctx) {
    this.gateBuf = new Float32Array(_BLOCK_)
    this.velBuf  = new Float32Array(_BLOCK_)
    this.head      = new PlayHead
    this.steps     = 1             // pattern, all replaced by onEdit()
    this.vels      = []
    this.lens      = []
    this.stepBeats = 1
    this.reset()
  }


  static get config() {
    return {
      name:   'Beat Seq',
      cat:    'note',
      // No voice of its own: a pattern is one decision however many notes are
      // held, so a wired gate must not drag it -- and everything downstream of
      // it -- into running once per voice.
      voiceless: true,
      width:  4,
      height: 2,
      resize: {minX: 2, maxX: 24, minY: 1, maxY: 8},

      inputs: {
        phase: {type: 'signal'},       // clock; the internal groove if unwired
        gate:  {type: 'signal'},       // rising edge = play from the top
        play:  playInput('loop'),

        rate: {
          type:    'scalar',
          scale:   'ratio',
          min:     0.0625,
          max:     16,
          default: 1,
          rest:    1,     // a multiplier rests at unity, not at its floor
          help:    'Step rate multiplier',
        },
      },

      outputs: {
        gate: {type: 'signal'},
        vel:  {type: 'signal'},
      },

      state: {playhead: {}},

      // Persistent, edited via the `edit` command.  One velocity (0-1) per
      // step, 0 = rest, and one gate length (0-1 of a step, default 1 = held
      // right up to the next onset); values past `steps` are kept so shrinking
      // a pattern and growing it again is non-destructive.  `div` is the step
      // size, a note division; it is a setting, not a modulation target.
      data: {
        patterns: [{steps: 16, vels: [], lens: []}],
        pattern:  0,
        div:      '1/16',
      },

      ui: [
        {ui: 'beatseq', state: 'playhead', l: 0, t: 0, r: 0.75, b: 0},
        {input: 'rate', ui: 'knob', r: -0.05, t: 0, w: 0.75, h: 1},
      ],

      // The data settings above, for the inspector's generic control list
      controls: [
        {path: ['patterns', '@pattern', 'steps'], label: 'Steps',
          ui: 'number', min: 1, max: 1024},
        {path: ['div'], label: 'Step', ui: 'select', choices: DIVISIONS},
      ],
    }
  }


  // Transport and runtime state only; the pattern comes from onEdit()
  reset() {
    this.head.reset()
    this.step      = -1
    this.cycle     = 0          // which pass over the pattern, for onsets
    this.gap       = 0
    this.vel       = 0
    this.len       = 1
    this.clock     = 0          // beats, from a wired phase input
    this.phasePrev = 0          // last clock phase, for delta integration
  }


  onEdit(config) {
    const {patterns, pattern, div} = config.data
    const pat  = patterns[pattern]
    this.steps = Math.max(1, Math.round(pat.steps || 0))
    this.vels  = pat.vels || []
    this.lens  = pat.lens || []

    // Step length in beats at rate 1 (see MusicalTime)
    this.stepBeats = Math.max(1e-6, beatsFor(div) ?? 0.25)
  }


  update(config, ctx) {
    ctx.update(config.state.playhead._index, this.head.pos / this.steps)
  }


  process(inputs, outputs, ctx) {
    const steps     = this.steps
    const gate      = this.gateBuf
    const vel       = this.velBuf
    const head      = this.head
    const play      = inputs.play
    const phase     = inputs.phase
    const trig      = inputs.gate
    const clockConn = phase.connected
    const gateConn  = trig.connected

    // Rate multiplies the step rate: steps per beat
    const rate = Math.max(1e-6, inputs.rate[0]) / this.stepBeats

    // Ungated, the looping modes free-run from the song's own beat 0; trigger
    // and one-shot have nothing to start them, so they sit idle
    if (!gateConn) {
      if (play == 'loop' || play == 'bounce') head.run(0, rate, ctx.beat)
      else head.playing = false
    }

    let clock = this.clock
    let beat  = ctx.beat

    for (let s = 0; s < _BLOCK_; s++) {
      beat += ctx.bps[s]
      let now

      // A wired clock is a per-beat phase with no absolute position, so its
      // beats are accumulated here; ctx.beat is the song's own count, which is
      // what an ungated pattern locks to
      if (clockConn) {
        let d = phase[0][s] - this.phasePrev
        if (d < -0.5) d += 1
        else if (0.5 < d) d -= 1
        this.phasePrev = phase[0][s]
        now = clock += d
      } else now = beat + ctx.grooveOut[s]

      if (gateConn) head.gate(trig[0][s], play, now, rate)
      head.at(now, rate, steps, play)

      // Onset: a new step, or the same one entered again -- a one step pattern,
      // a loop wrap or a bounce turnaround must still retrigger.  `e` is
      // unwrapped, so its pass count catches what the step index cannot.
      const step  = Math.min(steps - 1, Math.floor(head.pos))
      const cycle = Math.floor(head.e / steps)

      if (step != this.step || cycle != this.cycle) {
        this.step  = step
        this.cycle = cycle
        this.gap   = GAP
        this.vel   = this.vels[step] || 0
        this.len   = this.lens[step] ?? 1
      }

      // Held for the step's length, so a short step ends before the next onset
      if (0 < this.gap) {
        this.gap--
        gate[s] = 0
      } else gate[s] = head.playing && 0 < this.vel &&
        head.pos - step < this.len ? 1 : 0

      vel[s] = this.vel
    }

    this.clock = clock

    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) {
        outputs.gate[vo].set(gate)
        outputs.vel[vo].set(vel)
      }
  }
}
