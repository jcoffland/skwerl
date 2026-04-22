import FastResample from '../algo/FastResample.js'
import {makeVector} from '../algo/util.js'
import LUT          from '../algo/LUT.js'


export default class PitchShifter {
  constructor(ctx) {
    const size   = 4096
    this.resamp  = new FastResample(size)
    this.voices  = new Array(ctx.voices.length)
    this.heads   = 8
    this.spacing = size / this.heads
    this.scale   = 1 / (this.heads * 0.5 - 0.5)

    this.winLUT = new LUT(
      x => 0.5 * (1 - Math.cos(x / size * 2 * Math.PI)), 0, size)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        buf:   makeVector(_CHS_, size),
        ptr:   0,
        phase: 0,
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
          min:     -60,
          max:      60,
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

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        for (let ch = 0; ch < _CHS_; ch++) {
          voice.buf[ch][voice.ptr] = inputs.audio[vo][ch][s]

          // Sum heads
          let out = 0
          for (let h = 0; h < this.heads; h++) {
            let phase = voice.phase + h * this.spacing
            if (size <= phase) phase -= size

            let ptr = voice.ptr - phase + size
            if (size <= ptr) ptr -= size

            const win  = this.winLUT.get(phase)
            const samp = this.resamp.cubic(voice.buf[ch], ptr)
            out       += win * samp
          }

          outputs.audio[vo][ch][s] = out * this.scale
        }

        // Calculate playback rate from semitones relative to write head rate
        const pitch = inputs.pitch[vo][s]
        const rate  = 1 - Math.pow(2, pitch / 12)

        // Phase moves at the speed of the pitch shift difference
        voice.phase += rate + size
        while (size <= voice.phase) voice.phase -= size
        voice.ptr = (voice.ptr + 1) & mask
      }
    }
  }
}
