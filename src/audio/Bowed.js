import BowedString from '../algo/BowedString.js'
import Random      from '../algo/Random.js'
import {loopDelay, STAGES} from '../algo/StringLoop.js'
import {onePoleCoef} from '../algo/util.js'

const MIN_FREQ = 20       // What the delay lines are allocated for
const BOW_MIN  = 0.0015   // The `bow` port's floor, and so the friction's
const LN1000   = Math.log(1000)
const SLEW     = 0.02     // Delay-time one-pole, ~150Hz at 48k
const GAIN_MAX = 0.9995   // Round-trip ceiling, whatever the decay asks for
const BRIGHT_MAX = 20000  // Where the brightness knob turns into a bypass
// Dispersion's share of the loop -- fixed, and a twentieth of what the plucked
// string offers as a knob.  There is no setting of it that is both audible and
// playable: Helmholtz motion is every partial moving as ONE period, so stretch
// them and the bow stops making a sawtooth and settles on a single mode, which
// measures as a sine and sounds like one.  Measured across nine pitches, the
// error against a sawtooth is least here and worse in both directions -- a
// little inharmonicity breaks up the exact mode locking, and 0.05 of a cent on
// the eighth partial is all the pitch it costs.
const STIFF    = 0.0164
// Break-away velocity, per unit of bow speed.  Schelleng: the minimum bow force
// that will sustain Helmholtz motion and the maximum that will not crush the
// string BOTH scale with bow velocity, so a fixed friction curve leaves the
// playable band in a different place at every dynamic -- measured, the level
// bifurcates by 36 dB somewhere in the middle of the bow's range and there is
// no force that avoids it.  Scaling the friction's velocity and the force
// together with the bow puts the control inside that band wherever the bow is,
// which is
// what a player does with their arm, and it makes rho a function of the
// relative velocity AS A FRACTION of the bow speed.  Measured over a 6x6 grid,
// the tone is then identical at every bow speed to within 0.0 dB and the level
// rises 6 dB an octave of bow speed across the whole range.
//
// It is the one deliberate departure from the physics here: rosin's break-away
// velocity is a property of the rosin, not of the arm.
const V_C = 0.7
// Bow-noise one-pole, ~2.7kHz at 48k, and the gain that undoes what it takes
// out.  A one-pole cuts white noise's deviation to sqrt(c/(2-c)) of what went
// in, so without this the knob's own number is off by a factor of six and the
// whole control reads as broken.
const JITTER   = 0.3
const JIT_GAIN = Math.sqrt((2 - JITTER) / JITTER)
const ALIVE    = 1e-4     // Envelope under which the string has stopped
const BRIDGE   = 0.4      // Bridge one-pole: the coupling path is not flat


// A bowed string, as two delay lines meeting under the bow -- see
// algo/BowedString.js for why a bow cannot share the plucked string's loop.
//
// Nothing here is struck or plucked: the bow is a nonlinear oscillator, so it
// makes its own tone out of `bow` alone and there is no excitation input to
// patch.  `bow` is the bow's SPEED and it is read per sample, because it is
// where the playing is -- an envelope on it is the attack, and letting it fall
// to nothing lifts the bow off the string and leaves the note ringing.
//
// A string is one dimension, so the output is the same in both channels;
// stereo is a body's business, or a pan's.  There is no polarization pair here
// as there is on the plucked string: the friction locks the modes to one
// period, so the beating a picked steel string lives on is not part of this
// sound and a second loop would cost twice for nothing.
export default class Bowed {
  constructor(ctx) {
    const max = ctx.rate / MIN_FREQ * 1.02 + 32

    this.rand   = new Random(ctx.nextSeed())
    this.list   = new Int32Array(ctx.voices.length)  // Active voices, per block
    this.bridge = 0
    this.voices = Array.from({length: ctx.voices.length}, () => ({
      rails: new BowedString(max),
      jit: 0, freq: 0, gate: false, held: false,
    }))
  }


  static get config() {
    return {
      name:   'Bowed',
      cat:    'oscillator',
      width:  3,
      height: 2,

      inputs: {
        gate: {type: 'signal'},
        freq: {
          type:    'signal',
          scale:   'log',
          min:     MIN_FREQ,
          max:     4000,
          default: 110,
          format:  'freq',
        },
        // What the string's velocity locks to while the bow has hold of it, and
        // so the loudness.  Log, because it is a velocity and every doubling of
        // it is one step louder.
        bow: {
          type:    'signal',
          scale:   'log',
          min:     BOW_MIN,
          max:     0.6,
          default: 0.06,
          format:  'percent',
        },
        // The bow's normal force, per unit of bow speed and in units of the
        // string's wave impedance -- see V_C for why it is per unit bow speed.
        // Under about 2 the string will not hold Helmholtz motion and the tone
        // is raw; over about 6 it is a clean sawtooth and more force only digs
        // in.  An envelope does NOT belong here: it belongs on `bow`, which
        // carries the force down with it, so the release lifts the bow off the
        // string instead of leaving it resting there muting the note.
        // The bottom reaches 0.1, where the string whistles without speaking --
        // 50 dB down and nothing like a sawtooth, which is a sound and not a
        // fault.  Under that it is silent.  The top stops at 20 because past it
        // the level collapses 29 dB with the tone unchanged: a choked bow is a
        // cliff rather than a range.
        force: {
          type:    'signal',
          scale:   'log',
          min:     0.1,
          max:     20,
          default: 6,
          format:  'float',
        },
        // Real bowing lives between a tenth and a sixth of the way from the
        // bridge.  Log, because what is heard is WHICH partial the bow's
        // position favours, and that goes as 1/pos.
        //
        // Past the midpoint is NOT a mirror of before it, which is what it
        // would be on a symmetric string: only the bridge side carries the loss
        // filter and the dispersion, so the two sections are not
        // interchangeable.  Measured at 110Hz, the second partial is 7 dB down
        // at pos 0.3 and level with the fundamental at 0.9.  Nothing natural is
        // over there -- it is past where a finger would be -- and it is a
        // different sound, so the range goes.
        pos: {
          type:    'signal',
          scale:   'log',
          min:     0.02,
          max:     0.95,
          default: 0.12,
          label:   'Bow Pos',
          format:  'percent',
        },
        // The string's own decay, with the bow off it.  Under the bow it is the
        // loss the bow has to make up, so it is also how hard the bow has to
        // work: at the bottom of the range the string is damped enough that the
        // tone is raw and 5 dB down, and under 0.3s it stops speaking at all,
        // which is where the range stops.
        decay: {
          type:    'signal',
          scale:   'log',
          min:     0.3,
          max:     20,
          default: 2,
          format:  'duration',
        },
        // Sits high on purpose.  A bow needs its first ten partials undamped to
        // build a sawtooth out of them, so a corner under about ten times the
        // fundamental costs the tone its edge as well as its top -- which is
        // what makes this a tone control with a floor rather than a free one.
        // The range stops at 200Hz because below that the loop loses more than
        // the bow can put back and the string stops speaking.
        bright: {
          type:    'signal',
          scale:   'log',
          min:     200,
          max:     BRIGHT_MAX,
          default: 12000,
          format:  'freq',
        },
        // Rosin: the bow's grip is not even along the hair, so its speed
        // wanders.  Multiplicative, because it is the SPEED that varies -- a
        // noise added instead would hiss on just as loudly with the bow lifted.
        // To 4, not 1.  Past 1 the jitter takes the bow speed negative for part
        // of every cycle -- a bow scrubbing back and forth rather than drawn --
        // and it keeps changing the tone all the way up.  Nothing like an
        // instrument, and it stays bounded.
        noise: {type: 'signal', min: 0, max: 4, default: 0.2,
          format: 'percent'},
        // What the strings on one bridge take from each other.  This is a
        // DOUBLE STOP: two notes bowed at once on the same instrument, which do
        // couple.  It says nothing about the strings that are NOT being played
        // -- a voice only exists while a note does -- and those are what an
        // `Open Strings` after the voice sum is for.
        //
        // A passive junction includes its own diagonal, so what it takes from
        // the strings in common it takes from a lone string too.  That is real
        // -- a bridge that lets sound out is a loss -- and because the junction
        // scales the reflection rather than adding a differently-filtered copy
        // of it, it costs no tuning at all: 1.02 to 1.10 cents from 0 to 0.02,
        // and 0.3 dB of level.
        //
        // Gridded on what a silent string on the same bridge answers with:
        // 38 dB down at 0.008, 16 at 0.015, 10 at 0.03.  A real one is 20 to 30
        // dB down, so the default sits just under that knee.  The range runs on
        // to 0.3, well past natural, because up there the neighbour takes the
        // note over -- and a unison stays put even at 0.4, so nothing about it
        // is unsafe.
        symp: {type: 'signal', min: 0, max: 0.3, default: 0.012,
          format: 'percent'},
        mute: {
          type:    'signal',
          scale:   'log',
          min:     0.03,
          max:     8,
          default: 0.4,
          format:  'duration',
        },
      },

      outputs: {audio: {type: 'audio'}},

      // The bow on the top row, the string it is drawn across under it
      ui: [
        {input: 'freq',   ui: 'knob', l: 0.03, t: 0.05, w: 0.58, h: 0.90},
        {input: 'bow',    ui: 'knob', l: 0.62, t: 0.05, w: 0.58, h: 0.90},
        {input: 'force',  ui: 'knob', l: 1.21, t: 0.05, w: 0.58, h: 0.90},
        {input: 'pos',    ui: 'knob', l: 1.80, t: 0.05, w: 0.58, h: 0.90},
        {input: 'noise',  ui: 'knob', l: 2.39, t: 0.05, w: 0.58, h: 0.90},
        {input: 'decay',  ui: 'knob', l: 0.03, t: 1.00, w: 0.58, h: 0.90},
        {input: 'bright', ui: 'knob', l: 0.62, t: 1.00, w: 0.58, h: 0.90},
        {input: 'symp',   ui: 'knob', l: 1.21, t: 1.00, w: 0.58, h: 0.90},
        {input: 'mute',   ui: 'knob', l: 1.80, t: 1.00, w: 0.58, h: 0.90},
      ]
    }
  }


  reset() {
    this.bridge = 0

    for (const v of this.voices) {
      v.rails.reset()
      v.jit  = 0
      v.gate = v.held = false
      v.freq = 0
    }
  }


  process(inputs, outputs, ctx) {
    const rate = ctx.rate
    const list = this.list
    let n = 0

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const v    = this.voices[vo]
      const f0   = Math.max(MIN_FREQ, inputs.freq[vo][0])
      const gate = 0 < inputs.gate[vo][0]

      // A voice is reused and its lines still hold the last note.  A new pitch
      // is a new string, so it starts clean; the SAME pitch again is a bow
      // returning to a string that is still sounding, which is what a bow
      // change is and is the reason this is not a reset on every note.
      if (gate && !v.gate && 0.005 < Math.abs(f0 - v.freq) / f0) {
        v.rails.reset()
        v.held = false
      }

      if (gate) v.held = true

      // Everything a filter coefficient comes from is read once a block: the
      // exp and the atan2s would otherwise run 128 times for an answer that
      // moves by nothing.  `freq` and `bow` stay per sample -- vibrato and the
      // bow's own envelope are the whole point of them.
      const rel  = v.held && !gate
      const t60  = Math.max(0.01,
        rel ? inputs.mute[vo][0] : inputs.decay[vo][0])
      const hz   = inputs.bright[vo][0]
      const tau  = Math.max(1, STIFF * rate / f0 / STAGES)

      v.damp = BRIGHT_MAX <= hz ? 1 : Math.min(1, onePoleCoef(hz, rate))
      v.disp = (1 - tau) / (1 + tau)
      v.gain = Math.min(GAIN_MAX, Math.exp(-LN1000 / (t60 * f0)))
      v.comp = loopDelay(2 * Math.PI * f0 / rate, v.damp, v.disp)

      // The bow speed the friction is scaled against.  The block's rather than
      // the sample's, so the rosin does not follow its own jitter around, and
      // so that an attack lands with the force the note is going to be played
      // at rather than sliding up to it a sample at a time.
      const ref = Math.max(BOW_MIN, inputs.bow[vo][0])

      v.vc    = V_C * ref
      v.force = inputs.force[vo][0] * ref
      v.beta  = inputs.pos[vo][0]
      v.nz    = inputs.noise[vo][0]
      v.symp  = inputs.symp[vo][0]
      v.out   = outputs.audio[vo]
      v.freq  = f0
      v.gate  = gate

      list[n++] = vo
    }

    // What each string feels of the others is a share of what they are all
    // doing, so it is normalized by how many are on the bridge.  A real one
    // moves more the more it carries -- but then a chord is mush, and past a
    // certain count the junction stops being passive.
    const share = n ? 1 / n : 0

    // Sample outer, voices inner.  The bridge is shared, so every string's
    // arriving wave has to be summed before any of them is written back --
    // written one at a time, the first would be answering a bridge the rest had
    // not reached yet.  It costs the cache locality a voice-outer loop had, and
    // it is the only structure in which a shared bridge is exact.
    for (let s = 0; s < _BLOCK_; s++) {
      let common = 0

      for (let i = 0; i < n; i++) {
        const vo = list[i], v = this.voices[vo]

        v.total = rate / Math.max(MIN_FREQ, inputs.freq[vo][s]) - v.comp
        common += v.rails.read(v.total, v.beta, v.gain, v.damp, v.disp, SLEW)
      }

      // The coupling path is a bridge, not a wire: it has a mass and it is not
      // flat.  Same one-pole the plucked string's junction uses.
      this.bridge += (common * share - this.bridge) * BRIDGE
      const bridge = this.bridge

      for (let i = 0; i < n; i++) {
        const vo = list[i], v = this.voices[vo]

        v.jit += (this.rand.bipolar() - v.jit) * JITTER
        const bow = inputs.bow[vo][s] * (1 + v.nz * JIT_GAIN * v.jit)

        v.rails.drive(bow, v.force, v.vc, v.symp * bridge)
        v.out[0][s] = v.rails.arr
        v.out[1][s] = v.rails.arr
      }
    }

    // The string rings well past the bow lifting, and it knows exactly what it
    // still holds -- without this the voice is taken while it sounds
    for (let i = 0; i < n; i++) {
      const vo = list[i]
      if (ALIVE < this.voices[vo].rails.env) ctx.voices[vo].live = true
    }
  }
}
