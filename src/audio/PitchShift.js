import FastResample from '../algo/FastResample.js'
import {makeVector} from '../algo/util.js'
import LUT          from '../algo/LUT.js'


export default class PitchShifter {
  constructor(ctx) {
    const size  = 512
    this.resamp = new FastResample(size)
    this.voices = new Array(ctx.voices.length)

    this.winLUT = new LUT(
      x => 0.5 * (1 - Math.cos(x / size * 2 * Math.PI)), 0, size)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        buf:    makeVector(_CHS_, size),
        ptr:    0,
        // Dual-tap phase positions (0.0 to size)
        phase1: 0,
        phase2: size / 2,
      }
  }

  static get config() {
    return {
      cat:    'fx',
      width:  1,
      height: 1,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        pitch: {
          type:    'signal',
          min:     -96,
          max:      96,
          default:  0,
          label:   'Pitch'
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'pitch',
          ui:     'knob',
          format: 'semitones',
          l: 0, t: 0
        },
      ]
    }
  }

  process(inputs, outputs, ctx) {
    const size = this.resamp.size
    const mask = this.resamp.mask
    const rate = ctx.rate

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        // Calculate playback rate from semitones relative to write head rate
        const pitch = inputs.pitch[vo][s]
        const rate  = 1 - Math.pow(2, pitch / 12)

        // Calculate gain based on phase normalized to 0...1
        // Using a simple triangle or sine window
        const g1 = this.winLUT.get(voice.phase1)
        const g2 = 1.0 - g1

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.buf[ch][voice.ptr] = inputs.audio[vo][ch][s]

          const ptr1 = (voice.ptr - voice.phase1 + size) % size
          const ptr2 = (voice.ptr - voice.phase2 + size) % size
          const out1 = this.resamp.cubic(voice.buf[ch], ptr1)
          const out2 = this.resamp.cubic(voice.buf[ch], ptr2)

          outputs.audio[vo][ch][s] = out1 * g1 + out2 * g2
        }

        // Phase moves at the speed of the pitch shift difference
        voice.phase1 = (voice.phase1 + rate + size) % size
        voice.phase2 = (voice.phase1 + size * 0.5)  % size
        voice.ptr    = (voice.ptr + 1) & mask
      }
    }
  }
}
