import DelayLine from '../algo/DelayLine.js'
import {smooth, onePoleCoef} from '../algo/util.js'

const DAMP_MAX = 20000  // Where the damping knob turns into a bypass


export default class CombFilter {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        delays: Array.from({length: _CHS_}, () => new DelayLine(4096)),
        lp:     new Float32Array(_CHS_)
      }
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
          min:     20,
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

      if (voice.freq == undefined) {
        voice.freq = inputs.freq[vo][0]
        voice.feed = inputs.feed[vo][0]
      }

      const damp = inputs.damp[vo][0]

      if (voice.damp != damp) {
        voice.damp = damp
        voice.dF   = DAMP_MAX <= damp ? 1 : onePoleCoef(damp, ctx.rate)
      }

      const dF = voice.dF

      for (let s = 0; s < _BLOCK_; s++) {
        voice.freq = smooth(voice.freq, inputs.freq[vo][s])
        voice.feed = smooth(voice.feed, inputs.feed[vo][s])

        // Frequency to sample-period conversion
        const samples = (ctx.rate / voice.freq) | 0
        const feed    = voice.feed
        const mix     = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]
          const delay = voice.delays[ch]

          // Peek into buffer to calculate the next recursive value
          const ptr  = (delay.ptr - samples + delay.size) & (delay.size - 1)
          const prev = delay.buffer[ptr]

          voice.lp[ch] += (prev - voice.lp[ch]) * dF

          const next = input + voice.lp[ch] * feed
          const wet  = delay.process(next, samples)

          outputs.audio[vo][ch][s] = input + (wet - input) * mix
        }
      }
    }
  }
}
