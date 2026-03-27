import MultiDelay   from '../algo/MultiDelay.js'
import {makeVector} from '../algo/util.js'


export default class Reverb {
  constructor(ctx) {
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = {
        md:     new MultiDelay(2.5, ctx.rate, 4),
        in:     makeVector(   _CHS_, _BLOCK_),
        out:    makeVector(4, _CHS_, _BLOCK_),
        delay:  makeVector(4, _CHS_, _BLOCK_),
        feedbk: makeVector(4, _CHS_, _BLOCK_),
        pong:   makeVector(4,        _BLOCK_),
        lfo:    0
      }
    }
  }


  static get config() {
    return {
      cat:    'fx',
      width:  2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        size:  {type: 'signal', min: 0.1, max: 1.0,   default: 0.5},
        decay: {type: 'signal', min: 0,   max: 0.99,  default: 0.8},
        pre:   {type: 'signal', min: 0,   max: 0.2,   default: 0.02},
        damp:  {type: 'signal', min: 20,  max: 20000, default: 5000},
        diff:  {type: 'signal', min: 0,   max: 1,     default: 0.7},
        mod:   {type: 'signal', min: 0,   max: 1,     default: 0.2},
        mix:   {type: 'signal', min: 0,   max: 1,     default: 0.3}
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'size',  ui: 'knob', x: 0, y: 0, w: 2, h: 1},
        {input: 'decay', ui: 'knob', x: 0, y: 0.75, h: 0.66},
        {input: 'mix',   ui: 'knob', x: 1, y: 0.75, h: 0.66},
        {
          input:  'pre',
          ui:     'knob',
          format: 'duration',
          x: 0, y: 1.4, w: 0.5, h: 0.66
        },
        {input: 'mod',   ui: 'knob', x: 0.5, y: 1.4, w: 0.5, h: 0.66},
        {
          input:  'damp',
          ui:     'knob',
          format: 'freq',
          x: 1, y: 1.4, w: 0.5, h: 0.66
        },
        {input: 'diff',  ui: 'knob', x: 1.5, y: 1.4, w: 0.5, h: 0.66}
      ]
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const pre   = inputs.pre[vo][s]
        const size  = inputs.size[vo][s]
        const decay = inputs.decay[vo][s]
        const diff  = inputs.diff[vo][s]
        const mod   = inputs.mod[vo][s]

        // Subtle tail modulation LFO (~1.1Hz)
        voice.lfo += 7.6 / ctx.rate
        const lfoVal = Math.sin(voice.lfo) * 0.0015 * mod

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.in[ch][s] = inputs.audio[vo][ch][s]

          // Tap 0: Pre-Delay
          voice.delay[0][ch][s]  = pre
          voice.feedbk[0][ch][s] = 0

          // Tap 1: Early Reflections
          voice.delay[1][ch][s]  = pre + (0.029 * size)
          voice.feedbk[1][ch][s] = 0

          // Tap 2: Late Tail A (Modulated)
          const side = (ch & 1) ? -1 : 1
          voice.delay[2][ch][s]  = pre + (0.113 * size) + (lfoVal * side)
          voice.feedbk[2][ch][s] = decay
          voice.pong[2][s]       = diff

          // Tap 3: Late Tail B (Modulated)
          voice.delay[3][ch][s]  = pre + (0.149 * size) - (lfoVal * side)
          voice.feedbk[3][ch][s] = decay
          voice.pong[3][s]       = diff
        }
      }

      // Use 'allpass' mode for spectral density in the loop
      voice.md.process(voice.in, voice.out, voice.delay, voice.feedbk,
        voice.pong, 'allpass', 0.2, inputs.damp[vo][0], true, 'tanh')

      for (let s = 0; s < _BLOCK_; s++) {
        const mix = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const dry = inputs.audio[vo][ch][s]
          // Sum Late Taps (1, 2, 3) weighted for natural depth
          const wet = 0.4 * voice.out[1][ch][s] + voice.out[2][ch][s] +
            voice.out[3][ch][s]

          outputs.audio[vo][ch][s] = dry + (wet - dry) * mix
        }
      }
    }
  }
}
