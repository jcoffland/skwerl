import FastResample from '../algo/FastResample.js'


export default class PitchShifter {
  constructor(ctx) {
    const size     = 4096
    this.resampler = new FastResample(size)
    this.voices    = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      this.voices[vo] = {
        buf: [new Float32Array(size), new Float32Array(size)],
        ptr:  0,
        // Dual-tap phase positions (0.0 to size)
        phase1: 0,
        phase2: size / 2
      }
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
          default:   0,
          label:   'Pitch'
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {
          input:  'pitch',
          ui:     'knob',
          format: 'semitones',
          x: 0, y: 0
        },
      ]
    }
  }

  process(inputs, outputs, ctx) {
    const size = this.resampler.size
    const mask = this.resampler.mask

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        // Calculate playback rate from semitones
        const rate = 1 - Math.pow(2, inputs.pitch[vo][s] / 12)

        // Calculate gain based on phase normalized to 0...1
        // Using a simple triangle or sine window
        const g1 =  Math.sin((voice.phase1 / size) * Math.PI)
        const g2 = 1.0 - g1

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.buf[ch][voice.ptr] = inputs.audio[vo][ch][s]

          const ptr1 = ((voice.ptr - voice.phase1) % size + size) % size
          const ptr2 = ((voice.ptr - voice.phase2) % size + size) % size
          const out1 = this.resampler.cubic(voice.buf[ch], ptr1)
          const out2 = this.resampler.cubic(voice.buf[ch], ptr2)

          outputs.audio[vo][ch][s] = out1 * g1 + out2 * g2
        }

        // Phase moves at the speed of the pitch shift difference
        voice.phase1 = (voice.phase1 + rate + size) % size
        voice.phase2 = (voice.phase1 + size / 2) % size
        voice.ptr = (voice.ptr + 1) & mask
      }
    }
  }
}
