import LUT           from '../algo/LUT.js'
import AllpassFilter from '../algo/AllpassFilter.js'
import {smooth, sinLUT, makeVector} from '../algo/util.js'


const logLUT = new LUT(f => Math.log2(f), 20, 20000)


export default class Phaser {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        allpass: new AllpassFilter(8, true, ctx.rate),
        lfo: 0,
        fbk: new Float32Array(_CHS_)
      }
  }


  static get config() {
    return {
      cat: 'fx',
      width: 2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        freq:  {
          type:    'signal',
          scale:   'log',
          min:     20,
          max:     20000,
          default: 1000,
          format:  'freq',
        },
        feedback:   {
          type:    'signal',
          min:     0,
          max:     0.99,
          default: 0.5,
        },
        rate:  {
          type:    'signal',
          scale:   'log',
          min:     0.01,
          max:     20000,
          default: 0.5,
          format:  'freq',
        },
        depth: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.5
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
          l: 0, t: 0, w: 2, h: 1,
        },
        {input: 'feedback', ui: 'knob', l: 0, t: 0.75, h: 0.66},
        {input: 'mix',      ui: 'knob', l: 1, t: 0.75, h: 0.66},
        {
          input:  'rate',
          ui:     'knob',
          l: 0, t: 1.4, h: 0.66
        },
        {input: 'depth',    ui: 'knob', l: 1, t: 1.4, h: 0.66}
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]

      if (voice.freq == undefined) {
        voice.freq  = inputs.freq[vo][0]
        voice.depth = inputs.depth[vo][0]
      }

      for (let s = 0; s < _BLOCK_; s++) {
        voice.freq  = smooth(voice.freq,  inputs.freq[vo][s])
        voice.depth = smooth(voice.depth, inputs.depth[vo][s])

        const rate  = inputs.rate[vo][s]
        const fb    = inputs.feedback[vo][s]
        const mix   = inputs.mix[vo][s]

        // Exponential LFO sweep
        const lfoVal = sinLUT.get(voice.lfo)

        // Map frequency to all-pass coefficient
        const octave = logLUT.get(voice.freq) + (lfoVal * voice.depth * 2)

        for (let ch = 0; ch < _CHS_; ch++) {
          const input = inputs.audio[vo][ch][s]

          // Inject feedback & filter
          let curr = input + voice.fbk[ch] * fb
          curr = voice.allpass.next(curr, octave)

          // Update feedback history & mix
          voice.fbk[ch] = curr
          outputs.audio[vo][ch][s] = input + (curr - input) * mix
        }

        // Update LFO phase
        voice.lfo += (2 * Math.PI * rate) / ctx.rate
        if (2 * Math.PI < voice.lfo) voice.lfo -= 2 * Math.PI
      }
    }
  }
}
