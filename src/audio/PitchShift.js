import PitchTracker from '../algo/PitchTracker.js'
import Shifter, {MODES, MODE_LABELS, Coast} from '../algo/Shifter.js'


// Pitch shift, in whichever of four kinds suits the material.  They were four
// components once, identical but for the engine behind them, which made the
// choice a rewiring job rather than a knob.
//
//  - `psola` places grains on the tracked period.  Right for ONE voice --
//    speech, a vocal, a bass line -- where it keeps the formants where the
//    singer put them and costs almost nothing.  It is also the only mode with
//    a `formant` axis, since the other three have no grain to scale.
//  - `stft` and `pvdr` transform instead, so they take polyphony and pads
//    that PSOLA's single period cannot describe.  8192 points of latency and
//    smear is what that costs.
//  - `ola` resamples at a fixed head spacing: the cheapest, with no detection
//    at all, and its envelope follows the pitch like a tape machine's.  That
//    is a sound in its own right.
//
// Only the engine actually asked for is ever built, and the tracker with it:
// nothing pays the STFT pair's transform state, or YIN's, to run a mode that
// needs neither (see Shifter).
export default class PitchShifter {
  constructor(ctx) {
    this.trackers = new Array(ctx.voices.length)
    this.shifters = new Array(ctx.voices.length)
    this.coasts   = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.shifters[vo] = new Shifter(ctx)
      this.coasts[vo]   = new Coast()
    }

    this.mono = new Float32Array(_BLOCK_)
  }


  // 600Hz ceiling: a momentary latch onto a harmonic or a cymbal would comb
  // everything at 2x that -- the squeal Praat bounds its pitch range against
  tracker(vo, ctx) {
    return this.trackers[vo] ??= new PitchTracker(ctx.rate, 60, 600)
  }


  static get config() {
    return {
      name:   'Pitch Shift',
      cat:    'fx',
      width:  1,
      height: 1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        pitch: {
          type:    'signal',
          min:     -60,
          max:      60,
          default:  0,
          format:  'semitones',
        },
        // PSOLA's alone, and reached from the port or the inspector: a 1x1
        // face has room for the knob that is always live or for this one,
        // not both
        formant: {
          type:    'signal',
          min:     -12,
          max:      12,
          default:  0,
          format:  'semitones',
        },
        mode: {type: 'enum', choices: MODES, default: 'psola'},
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'pitch', ui: 'knob', noLabel: true, l: 0, t: 0, w: 1, h: 0.55},
        {input: 'mode', ui: 'select', l: -0.1, b: 0.1, w: 1.2, h: 0.2,
          labels: MODE_LABELS},
      ],
    }
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode || 'psola'
    const mono = this.mono

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const audio = inputs.audio[vo]

      if (ctx.voices[vo].isNew) {
        this.shifters[vo].reset()
        this.coasts[vo].reset()
        this.trackers[vo]?.reset()
      }

      let period = 0

      // Detection is PSOLA's requirement, not the component's: YIN is an FFT
      // a hop and there is nothing for the other three modes to do with it
      if (mode == 'psola') {
        const tracker = this.tracker(vo, ctx)

        for (let s = 0; s < _BLOCK_; s++) {
          let sum = 0
          for (let ch = 0; ch < _CHS_; ch++) sum += audio[ch][s]
          mono[s] = sum / _CHS_
        }

        tracker.push(mono)
        period = this.coasts[vo].period(tracker.period)
      }

      this.shifters[vo].process(audio, outputs.audio[vo], inputs.pitch[vo],
        period, inputs.formant[vo], mode)
    }
  }
}
