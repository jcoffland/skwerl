import DelayLine from '../algo/DelayLine.js'
import {smooth} from '../algo/util.js'


export default class StereoWidener {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        delay: new DelayLine(1024), // For "Haas" or Comb effect
      }
  }


  static get config() {
    return {
      cat: 'fx', width: 2, height: 1,
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        width: {type: 'signal', min: 0, max: 2, default: 1}, // 0:Mono, 1:Normal, 2:Wide
        comb:  {type: 'signal', min: 0, max: 1, default: 0}, // Comb intensity
        freq:  {
          type:    'signal',
          scale:   'log',
          min:     200,
          max:     8000,
          default: 1000,
          format:  'freq',
        }
      },
      outputs: {audio: {type: 'audio'}},
      ui: [
        {input: 'width', ui: 'knob', l: 0, t: 0, w: 0.66},
        {input: 'comb',  ui: 'knob', l: 0.66, t: 0, w: 0.66},
        {input: 'freq',  ui: 'knob', l: 1.33, t: 0, w: 0.66}
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]

      if (voice.width == undefined) {
        voice.width = inputs.width[vo][0]
        voice.comb  = inputs.comb[vo][0]
        voice.freq  = inputs.freq[vo][0]
      }

      for (let s = 0; s < _BLOCK_; s++) {
        voice.width = smooth(voice.width, inputs.width[vo][s])
        voice.comb  = smooth(voice.comb,  inputs.comb[vo][s])
        voice.freq  = smooth(voice.freq,  inputs.freq[vo][s])

        let L = inputs.audio[vo][0][s]
        let R = inputs.audio[vo][1][s]

        // Optional comb widening (Frequency-dependent phase shift)
        const delay   = (ctx.rate / voice.freq) | 0
        const shifted = voice.delay.process(L, delay)
        L += (shifted - L) * voice.comb
        R -= (shifted - R) * voice.comb // Invert phase on right for width

        // Mid/side encoding
        const mid  = (L + R) * 0.5
        const side = (L - R) * 0.5

        // Scale side channel
        const outM = mid * (2 - voice.width)
        const outS = side * voice.width

        // Decode back to L/R
        outputs.audio[vo][0][s] = outM + outS
        outputs.audio[vo][1][s] = outM - outS
      }
    }
  }
}
