import {MODS, POW2} from '../engine/MusicalTime.js'

const GAP = 1   // samples the gate is forced low at each step onset


// Velocity step sequencer.  Per-step velocities live in config.data
// (persisted) and are edited via the generic `edit` command; the audio side
// tracks a position in steps and emits a gate + velocity pair.  The gate drops
// for GAP samples at every onset so repeated steps retrigger a downstream
// envelope, and stays up for the rest of the step whenever it has velocity.
export default class BeatSeq {
  constructor(ctx) {
    this.gateBuf = new Float32Array(_BLOCK_)
    this.velBuf  = new Float32Array(_BLOCK_)
    this.steps     = 1             // pattern, all replaced by onEdit()
    this.vels      = []
    this.stepBeats = 1
    this.reset()
  }


  static get config() {
    return {
      name:   'Beat Seq',
      cat:    'note',
      width:  8,
      height: 3,
      resize: {minX: 2, maxX: 24, minY: 1, maxY: 8},

      inputs: {
        phase: {type: 'signal'},       // clock; the internal groove if unwired
        start: {type: 'signal'},       // transport: rising edge = play from top
        stop:  {type: 'signal'},       // transport: rising edge = halt

        rate: {
          type:    'scalar',
          scale:   'ratio',
          min:     0.0625,
          max:     16,
          default: 1,
          help:    'Step rate multiplier',
        },
      },

      outputs: {
        gate: {type: 'signal'},
        vel:  {type: 'signal'},
      },

      state: {playhead: {}},

      // Persistent, edited via the `edit` command.  One velocity (0-1) per
      // step, 0 = rest; values past `steps` are kept so shrinking a pattern
      // and growing it again is non-destructive.  numer/denom (powers of two)
      // and mod set the step size; they are settings, not modulation targets.
      data: {
        patterns: [{steps: 16, vels: []}],
        pattern:  0,
        numer:    1,
        denom:    16,
        mod:      'Straight',
      },

      ui: [
        {ui: 'beatseq', state: 'playhead', l: 0, t: 0, r: 1, b: 0},
        {input: 'rate', ui: 'knob', r: 0, t: 0, w: 1, h: 1},
      ],

      // The data settings above, for the inspector's generic control list
      controls: [
        {path: ['patterns', '@pattern', 'steps'], label: 'Steps',
          ui: 'number', min: 1, max: 1024},
        {path: ['numer'], label: 'Numer',    ui: 'select', choices: POW2},
        {path: ['denom'], label: 'Denom',    ui: 'select', choices: POW2},
        {path: ['mod'],   label: 'Division', ui: 'select',
          choices: Object.keys(MODS)},
      ],
    }
  }


  // Transport and runtime state only; the pattern comes from onEdit()
  reset() {
    this.pos       = 0
    this.step      = -1
    this.gap       = 0
    this.vel       = 0
    this.phasePrev = 0          // last clock phase, for delta integration
    this.running   = true
    this.startPrev = 0
    this.stopPrev  = 0
  }


  onEdit(config) {
    const {patterns, pattern, numer, denom, mod} = config.data
    const pat  = patterns[pattern]
    this.steps = Math.max(1, Math.round(pat.steps || 0))
    this.vels  = pat.vels || []

    // Step length in beats at rate 1: a whole note is 4 beats, so 1:16 is a
    // sixteenth.  Dotted is x1.5, triplet x2/3.
    this.stepBeats = Math.max(1e-6,
      4 * (numer || 1) / (denom || 1) * (MODS[mod] ?? 1))
  }


  update(config, ctx) {
    ctx.update(config.state.playhead._index, this.pos / this.steps)
  }


  process(inputs, outputs, ctx) {
    const steps = this.steps
    const gate  = this.gateBuf
    const vel   = this.velBuf
    const phase = inputs.phase
    // Clock to follow: a connected phase input, else the internal groove.  Both
    // are per-beat phases (0-1 each beat), so integrating the delta gives a
    // beat advance (see PianoRoll).
    const clock = phase.connected ? phase[0] : ctx.groove
    const trigS = inputs.start
    const trigP = inputs.stop

    // Rate multiplies the step rate, shortening the step
    const stepBeats = this.stepBeats / Math.max(1e-6, inputs.rate[0])

    for (let s = 0; s < _BLOCK_; s++) {
      // Transport triggers (rising edge): start plays from the top, stop halts
      const sVal = trigS[0][s]
      const pVal = trigP[0][s]
      if (this.startPrev <= 0 && 0 < sVal) {
        this.running = true
        this.pos     = 0
        this.step    = -1
      }
      if (this.stopPrev <= 0 && 0 < pVal) this.running = false
      this.startPrev = sVal
      this.stopPrev  = pVal

      // Per-beat phase delta (unwrapped), tracked even while stopped so resume
      // doesn't jump
      let d = clock[s] - this.phasePrev
      if (d < -0.5) d += 1
      else if (0.5 < d) d -= 1
      this.phasePrev = clock[s]

      // A wrap is its own onset: looping back onto the same step (a one step
      // pattern, or the loop end) must still retrigger
      let wrapped = false
      if (this.running) {
        this.pos += d / stepBeats
        if (this.pos < 0 || steps <= this.pos) {
          this.pos -= steps * Math.floor(this.pos / steps)   // either direction
          wrapped = true
        }
      }

      const step = Math.floor(this.pos)
      if (wrapped || step != this.step) {   // onset: gap gate, latch velocity
        this.step = step
        this.gap  = GAP
        this.vel  = this.vels[step] || 0
      }

      if (0 < this.gap) {
        this.gap--
        gate[s] = 0
      } else gate[s] = this.running && 0 < this.vel ? 1 : 0

      vel[s] = this.vel
    }

    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active) {
        outputs.gate[vo].set(gate)
        outputs.vel[vo].set(vel)
      }
  }
}
