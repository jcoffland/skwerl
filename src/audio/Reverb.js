import MultiDelay    from '../algo/MultiDelay.js'
import AllpassFilter from '../algo/AllpassFilter.js'
import {makeVector}  from '../algo/util.js'

const apFreqs = [400, 600, 800, 1000, 1200, 1400]


export default class Reverb {
  constructor(ctx) {
    const maxTaps = 4
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = {
        md:     new MultiDelay(2.5, maxTaps, ctx.rate),
        in:     makeVector(_CHS_, _BLOCK_),
        out:    makeVector(maxTaps, _CHS_, _BLOCK_),
        delay:  makeVector(maxTaps, _CHS_, _BLOCK_),
        feedbk: makeVector(maxTaps, _CHS_, _BLOCK_),
        pong:   makeVector(maxTaps, _BLOCK_),
        // Spring dispersion filters
        allpass: Array.from({length: _CHS_},
          () => new AllpassFilter(6, false, ctx.rate)),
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
        mode:  {
          type:    'enum',
          choices: ['ambient', 'hall', 'spring', 'plate', 'reverse'],
        },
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
        {input: 'mode',  ui: 'select', x: 1, y: 0, w: 1, h: 0.5},
        {input: 'size',  ui: 'knob', x: 0, y: 0, w: 1, h: 1},
        {input: 'decay', ui: 'knob', x: 0.75, y: 0.75, h: 0.66},
        {input: 'mix',   ui: 'knob', x: 1.25, y: 0.75, h: 0.66},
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


  computeTaps(mode, inputs, vo, ch, s, lfo) {
    const voice = this.voices[vo]
    const size  = inputs.size[vo][s]
    const decay = inputs.decay[vo][s]
    const diff  = inputs.diff[vo][s]

    switch (mode) {
    case 'ambient':
      // Early reflections
      voice.delay[0][ch][s]  = (0.029 * size)
      voice.feedbk[0][ch][s] = 0

      // Late tail A
      const side = (ch & 1) ? -1 : 1
      voice.delay[1][ch][s]  = (0.113 * size) + (lfo * side)
      voice.feedbk[1][ch][s] = decay
      voice.pong[1][s]       = diff

      // Late tail B
      voice.delay[2][ch][s]  = (0.149 * size) - (lfo * side)
      voice.feedbk[2][ch][s] = decay
      voice.pong[2][s]       = diff
      return 3

    case 'hall':
      voice.delay[0][ch][s]  = (ch & 1 ? 0.131 : 0.127) * size
      voice.delay[1][ch][s]  = (ch & 1 ? 0.163 : 0.157) * size
      voice.feedbk[0][ch][s] = decay
      voice.pong[0][s] = voice.pong[1][s] = 0.5
      return 2

    case 'spring':
      // Short delays + high dispersion using allpass delay
      voice.delay[0][ch][s]  = 0.033 * size
      voice.delay[1][ch][s]  = 0.047 * size
      voice.feedbk[0][ch][s] = decay * 0.8
      voice.feedbk[1][ch][s] = decay * 0.8      // Springs decay faster
      voice.pong[0][s] = voice.pong[1][s] = 0.1 // Springs are mostly mono

      voice.in[ch][s] =
        voice.allpass[ch].next(voice.in[ch][s], apFreqs)
      return 2

    case 'plate':
      // High initial density: Many short prime taps
      for (let tap = 0; tap < 4; tap++) {
        voice.delay[tap][ch][s]  = (0.011 * tap * size)
        voice.feedbk[tap][ch][s] = decay
        voice.pong[tap][s]       = 0.8 // Plates diffuse instantly
      }
      return 4

    case 'reverse':
      // Playback head moves backward from a 2-second window
      voice.delay[0][ch][s]  = -size
      voice.feedbk[0][ch][s] = 0 // Reverse usually has no feedback
      return 1
    }
  }


  process(inputs, outputs, ctx) {
    const mode = inputs.mode

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue
      const voice = this.voices[vo]
      let nTaps

      for (let s = 0; s < _BLOCK_; s++) {
        const pre = inputs.pre[vo][s]
        const mod = inputs.mod[vo][s]

        // Subtle tail modulation LFO (~1.1Hz)
        voice.lfo += 7.6 * ctx.invRate
        const lfo  = Math.sin(voice.lfo) * 0.0015 * mod

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.in[ch][s] = inputs.audio[vo][ch][s]

          nTaps = this.computeTaps(mode, inputs, vo, ch, s, lfo)

          for (let tap = 0; tap < nTaps; tap++)
            voice.delay[tap][ch][s] += pre
        }
      }

      // Use 'allpass' mode for spectral density in the loop
      voice.md.process(voice.in, voice.out, voice.delay, voice.feedbk,
        voice.pong, 'cubic', 0.2, inputs.damp[vo][0], true, 'tanh')

      for (let s = 0; s < _BLOCK_; s++) {
        const mix = inputs.mix[vo][s]

        for (let ch = 0; ch < _CHS_; ch++) {
          const dry = inputs.audio[vo][ch][s]

          // Sum taps
          let wet = 0
          for (let tap = 0; tap < nTaps; tap++)
            wet += voice.out[tap][ch][s] * 0.4

          outputs.audio[vo][ch][s] = dry + (wet - dry) * mix
        }
      }
    }
  }
}
