import FastResample from '../algo/FastResample.js'
import {makeVector} from '../algo/util.js'
import LUT          from '../algo/LUT.js'


export default class PSOLAShift {
  constructor(ctx) {
    const size   = 4096
    this.size    = size
    this.resamp  = new FastResample(size)
    this.voices  = new Array(ctx.voices.length)
    this.heads   = 4

    // Pitch detection
    this.anaSize   = 2048
    this.anaHop    = 256
    this.minPeriod = 48
    this.maxPeriod = 800

    this.winLUT = new LUT(
      x => 0.5 * (1 - Math.cos(x / size * 2 * Math.PI)), 0, size)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.voices[vo] = {
        buf:    makeVector(_CHS_, size),
        ptr:    0,
        phase:  0,
        period: new Int32Array(_CHS_),
        anaBuf: makeVector(_CHS_, this.anaSize),
        anaPtr: 0,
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

      ui: [{input: 'pitch', ui: 'knob', format: 'semitones', l: 0, t: 0}]
    }
  }


  detectPeriod(buf, len) {
    const min = this.minPeriod
    const max = Math.min(this.maxPeriod, len >> 1)

    let r0 = 0
    for (let i = 0; i < len; i++) r0 += buf[i] * buf[i]
    if (r0 < 1e-8) return 0

    let crossed = false
    let bestLag = 0
    let bestVal = 0

    for (let lag = min; lag <= max; lag++) {
      let sum = 0
      for (let i = 0; i < len - lag; i++) sum += buf[i] * buf[i + lag]

      if (!crossed && sum < 0) crossed = true

      if (crossed && sum > bestVal) {
        bestVal = sum
        bestLag = lag
      }

      if (crossed && bestLag > 0 && sum < bestVal * 0.9) break
    }

    if (bestVal < r0 * 0.3) return 0
    return bestLag
  }


  process(inputs, outputs, ctx) {
    const size = this.size
    const mask = this.resamp.mask

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const voice = this.voices[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        // Pitch detection per channel
        for (let ch = 0; ch < _CHS_; ch++)
          voice.anaBuf[ch][voice.anaPtr] = inputs.audio[vo][ch][s]

        voice.anaPtr++

        if (voice.anaPtr >= this.anaSize) {
          for (let ch = 0; ch < _CHS_; ch++)
            voice.period[ch] = this.detectPeriod(voice.anaBuf[ch], this.anaSize)

          for (let ch = 0; ch < _CHS_; ch++)
            voice.anaBuf[ch].copyWithin(0, this.anaHop)

          voice.anaPtr = this.anaSize - this.anaHop
        }

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.buf[ch][voice.ptr] = inputs.audio[vo][ch][s]

          // Use detected period for spacing, or fall back to fixed
          const period  = voice.period[ch] || 0
          const spacing = period ? period : (size / this.heads)

          let out = 0
          let winSum = 0
          for (let h = 0; h < this.heads; h++) {
            let phase = voice.phase + h * spacing
            if (size <= phase) phase -= size

            let ptr = voice.ptr - phase + size
            if (size <= ptr) ptr -= size

            const win  = this.winLUT.get(phase)
            const samp = this.resamp.cubic(voice.buf[ch], ptr)
            out       += win * samp
            winSum    += win
          }

          outputs.audio[vo][ch][s] = out / (1e-8 < winSum ? winSum : 1)
        }

        const pitch = inputs.pitch[vo][s]
        const rate  = 1 - Math.pow(2, pitch / 12)

        voice.phase += rate + size
        while (size <= voice.phase) voice.phase -= size
        voice.ptr = (voice.ptr + 1) & mask
      }
    }
  }
}
