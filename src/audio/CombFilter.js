import CombLP from '../algo/CombLP.js'
import {smooth, onePoleCoef} from '../algo/util.js'

const MIN_FREQ = 20     // Bottom of `freq`, and so the longest line it can ask
const DAMP_MAX = 20000  // Where the damping knob turns into a bypass
const SLEW     = 1e-3   // Delay-time one-pole, ~7.6Hz at 48k


export default class CombFilter {
  constructor(ctx) {
    // Sized from the rate rather than a constant: 20Hz is 2400 samples at 48k
    // but 4800 at 96k, and a line too short to hold it wraps in silence.
    const max = ctx.rate / MIN_FREQ

    this.voices = Array.from({length: ctx.voices.length}, () => ({
      combs: Array.from({length: _CHS_}, () => new CombLP(max)),
      damp:  DAMP_MAX,
      dF:    1
    }))
  }


  static get config() {
    return {
      cat:    'fx',
      width:   2,
      height:  1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type:    'signal',
          min:     MIN_FREQ,
          max:     20000,
          default: 440,
          scale:   'log',
          format:  'freq'
        },
        feed:  {
          type:    'signal',
          min:     -0.99,
          max:     0.99,
          default: 0.5,
          label:   'FB'
        },
        mix:   {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.5
        },
        // A one-pole in the feedback path, which is what makes this
        // Schroeder-Moorer rather than a plain comb.  Wide open by default, so
        // an existing patch is unchanged.
        damp:  {
          type:    'signal',
          scale:   'log',
          min:     20,
          max:     DAMP_MAX,
          default: DAMP_MAX,
          format:  'freq',
        }
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'freq',
          ui:     'knob',
          l: 0.00, t: 0, w: 0.5
        },
        {input: 'feed', ui: 'knob', l: 0.50, t: 0, w: 0.5},
        {
          input:  'damp',
          ui:     'knob',
          l: 1.00, t: 0, w: 0.5
        },
        {input: 'mix',  ui: 'knob', l: 1.50, t: 0, w: 0.5},
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]

      if (voice.feed == undefined) voice.feed = inputs.feed[vo][0]

      const damp = inputs.damp[vo][0]

      if (voice.damp != damp) {
        voice.damp = damp
        voice.dF   = DAMP_MAX <= damp ? 1 : onePoleCoef(damp, ctx.rate)
      }

      const dF = voice.dF

      for (let s = 0; s < _BLOCK_; s++) {
        voice.feed = smooth(voice.feed, inputs.feed[vo][s])

        // The read head is fractional and slewed, so the tuning is exact and a
        // swept `freq` glides rather than stepping between whole samples
        const delay = ctx.rate / inputs.freq[vo][s]
        const feed  = voice.feed
        const mix   = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]
          const wet   = voice.combs[ch].tuned(input, delay, feed, dF, SLEW)

          outputs.audio[vo][ch][s] = input + (wet - input) * mix
        }
      }
    }
  }
}
