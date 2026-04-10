import DelayLine from '../algo/DelayLine.js'
import {smooth} from '../algo/util.js'


export default class CombFilter {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        delays: Array.from({length: _CHS_}, () => new DelayLine(4096))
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
        }
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'freq',
          ui:     'knob',
          format: 'freq',
          l: 0.00, t: 0, w: 0.66
        },
        {input: 'feed', ui: 'knob', l: 0.66, t: 0, w: 0.66},
        {input: 'mix',  ui: 'knob', l: 1.33, t: 0, w: 0.66},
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
          const next = input + prev * feed
          const wet  = delay.process(next, samples)

          outputs.audio[vo][ch][s] = input + (wet - input) * mix
        }
      }
    }
  }
}
