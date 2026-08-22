import StringLoop, {loopDelay, STAGES} from '../algo/StringLoop.js'
import {onePoleCoef} from '../algo/util.js'

const LN1000   = Math.log(1000)
const SLEW     = 0.02
const GAIN_MAX = 0.9995
const BRIGHT_MAX = 20000
const MIN_FREQ = 20
// The same fixed dispersion the bowed string carries.  These are the same kind
// of string, and it is what keeps their partials from lining up exactly with
// the played note's -- which is where half the shimmer comes from.
const STIFF = 0.0164

// The open strings of each instrument, low to high.  What is being modelled is
// the three or four strings the bow is NOT on: they are undamped, they hear
// everything the bridge does, and they answer whenever the note played shares a
// partial with one of theirs.
const SETS = {
  cello:  [65.41, 98, 146.83, 220],           // C2 G2 D3 A3
  violin: [196, 293.66, 440, 659.26],         // G3 D4 A4 E5
  viola:  [130.81, 196, 293.66, 440],         // C3 G3 D4 A4
  bass:   [41.2, 55, 73.42, 98],              // E1 A1 D2 G2
  guitar: [82.41, 110, 146.83, 196, 246.94, 329.63],
}


// The strings that are not being played.  A bowed or plucked note reaches them
// through the bridge, and what comes back is a halo at their own pitches -- the
// sound of an instrument having more strings than the one in use.
//
// This is the thing a `symp` cannot do, Bowed's own included.  Coupling runs
// between VOICES, and a voice only exists while a note does, so it says nothing
// about a string that is simply sitting there -- and in a patch where every
// voice is played the halo is masked by the direct sound.  Here the resonators
// exist whether or not anything is playing, which is what an open string is.
//
// It belongs AFTER a Voice Sum, and it is the one component here that really
// does: an instrument has one set of open strings however many notes are being
// played on it, so a per-voice copy would multiply the halo by the polyphony.
export default class OpenStrings {
  constructor(ctx) {
    const max = ctx.rate / MIN_FREQ * 1.02 + 32
    const most = Math.max(...Object.values(SETS).map(s => s.length))

    // One bank per voice for correctness if it is used wide, but see above --
    // its place is downstream of the collapse, where that is one bank
    this.banks = Array.from({length: ctx.voices.length},
      () => Array.from({length: most}, () => new StringLoop(max)))
  }


  static get config() {
    return {
      name:   'Open Strings',
      cat:    'fx',
      width:  2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        set: {
          type:    'enum',
          choices: Object.keys(SETS),
          default: 'cello',
        },
        // Semitones, so a scordatura or a whole-instrument transpose is one
        // knob and reads in something musical
        tune: {type: 'signal', min: -24, max: 24, default: 0, step: 1,
          format: 'int'},
        // How much of the bridge reaches them.  Gridded against SUSTAINED
        // material, which is what matters: a resonator bank accumulates, so on
        // a held chord 0.02 puts the halo +3 dB on the whole mix and 0.045 puts
        // it +7 -- a second instrument, not a colour.  The tasteful part of it
        // is the bottom, and it runs on to 0.4, where the open
        // strings ARE the instrument and whatever went in is a way to excite
        // them.  Bounded there: 14 dB of halo, and finite.
        //
        // `decay` is a second level control here and there is no honest way
        // around it -- a resonator that rings longer really does build further.
        // Normalizing it out by 1/(1 - gain) was tried and is wrong twice over:
        // 1 - gain is 0.004 at these decays so it buries the halo 48 dB, and
        // being a steady-state figure it over-corrects on anything shorter than
        // the tail while leaving the dependence in place anyway.
        couple: {type: 'signal', scale: 'log', min: 0.0005, max: 0.4,
          default: 0.006, format: 'percent'},
        // Open strings ring for a very long time -- nothing is stopping them
        decay: {
          type:    'signal',
          scale:   'log',
          min:     0.2,
          max:     40,
          default: 8,
          format:  'duration',
        },
        bright: {
          type:    'signal',
          scale:   'log',
          min:     200,
          max:     BRIGHT_MAX,
          default: 6000,
          format:  'freq',
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'set',    ui: 'select', l: 0.02, t: 0.05, w: 1.3, h: 0.45},
        {input: 'couple', ui: 'knob', l: 0.02, t: 0.55, w: 0.64, h: 0.90},
        {input: 'decay',  ui: 'knob', l: 0.68, t: 0.55, w: 0.64, h: 0.90},
        {input: 'bright', ui: 'knob', l: 1.34, t: 0.55, w: 0.64, h: 0.90},
        {input: 'tune',   ui: 'knob', l: 1.34, t: 0.05, w: 0.64, h: 0.45},
      ]
    }
  }


  reset() {
    for (const bank of this.banks)
      for (const s of bank) s.reset()
  }


  process(inputs, outputs, ctx) {
    const rate = ctx.rate
    const set  = SETS[inputs.set] || SETS.cello

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const bank   = this.banks[vo]
      const couple = inputs.couple[vo][0]
      const hz     = inputs.bright[vo][0]
      const damp   = BRIGHT_MAX <= hz ? 1
        : Math.min(1, onePoleCoef(hz, rate))
      const t60    = Math.max(0.05, inputs.decay[vo][0])
      const shift  = Math.pow(2, inputs.tune[vo][0] / 12)
      const n      = set.length
      const audio  = inputs.audio[vo]
      const out    = outputs.audio[vo]

      // Every string's coefficients once a block: nothing here is played, so
      // none of it moves unless a knob does
      for (let i = 0; i < n; i++) {
        const s  = bank[i]
        const f0 = Math.max(MIN_FREQ, set[i] * shift)
        const tau = Math.max(1, STIFF * rate / f0 / STAGES)

        s.disp = (1 - tau) / (1 + tau)
        s.gain = Math.min(GAIN_MAX, Math.exp(-LN1000 / (t60 * f0)))
        s.len  = rate / f0 - loopDelay(2 * Math.PI * f0 / rate, damp, s.disp)
      }

      // Mono in, mono out: a string is one dimension, and driving two banks
      // from two channels would be two instruments' worth of strings.  What
      // makes the halo wide is the body after it, or a pan.
      for (let sm = 0; sm < _BLOCK_; sm++) {
        const x = (audio[0][sm] + audio[1][sm]) * 0.5
        let sum = 0

        for (let i = 0; i < n; i++) {
          const s = bank[i]
          const f = s.step(s.len, s.gain, damp, s.disp, SLEW)

          sum += s.out
          s.write(f + couple * x)
        }

        // The dry passes through untouched.  There is no return path from here
        // back to the source, so nothing needs a scattering junction: each
        // string is its own loop with a gain under one, and the halo is added
        // on top rather than exchanged with anything.
        out[0][sm] = audio[0][sm] + sum
        out[1][sm] = audio[1][sm] + sum
      }

      // No `live`.  These strings never stop -- they answer whatever passes
      // through and there is always something -- so claiming a voice for them
      // would pin it for good.  Like a reverb, this holds a tail, not a note.
    }
  }
}
