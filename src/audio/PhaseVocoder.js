import FFT from '../algo/FFT.js'
import {makeVector} from '../algo/util.js'


export default class PhaseVocoder {
  constructor(ctx) {
    this.size   = 1024
    this.hop    = this.size / 4
    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const ffts = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++)
        ffts[ch] = new FFT(this.size, this.hop)

      this.voices[vo] = {
        ffts,
        inBuf:     makeVector(_CHS_, this.size),
        outBuf:    makeVector(_CHS_, this.size),
        binReal:   makeVector(_CHS_, this.size),
        binImag:   makeVector(_CHS_, this.size),
        lastPhase: makeVector(_CHS_, this.size / 2),
        sumPhase:  makeVector(_CHS_, this.size / 2),
        ptr:       0,
        hopCount:  0,
        wasActive: false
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
        pitch: {type: 'signal', min: -60, max: 60, default: 0, label: 'Pitch'},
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
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const active = ctx.voices[vo].active
      const voice  = this.voices[vo]

      // Reset all state when a voice becomes newly active
      if (active && !voice.wasActive) {
        voice.ptr      = 0
        voice.hopCount = 0
        for (let ch = 0; ch < _CHS_; ch++) {
          voice.inBuf[ch].fill(0)
          voice.outBuf[ch].fill(0)
          voice.lastPhase[ch].fill(0)
          voice.sumPhase[ch].fill(0)
        }
      }
      voice.wasActive = active
      if (!active) continue

      for (let s = 0; s < _BLOCK_; s++) {
        const pitch = inputs.pitch[vo][s]
        const ratio = Math.pow(2, pitch / 12)

        for (let ch = 0; ch < _CHS_; ch++) {
          voice.inBuf[ch][voice.ptr]  = inputs.audio[vo][ch][s]
          outputs.audio[vo][ch][s]    = voice.outBuf[ch][voice.ptr]
          voice.outBuf[ch][voice.ptr] = 0
        }

        voice.ptr = (voice.ptr + 1) & (this.size - 1)
        voice.hopCount++

        if (voice.hopCount >= this.hop) {
          voice.hopCount = 0

          for (let ch = 0; ch < _CHS_; ch++)
            this.transform(voice, ch, ratio)
        }
      }
    }
  }


  transform(voice, ch, ratio) {
    const fft      = voice.ffts[ch]
    const size     = this.size
    const half     = size >> 1
    const hopScale = (2 * Math.PI * this.hop) / size
    const invSize  = 1.0 / size

    const binReal = voice.binReal[ch]
    const binImag = voice.binImag[ch]
    binReal.fill(0)
    binImag.fill(0)

    // Analysis — read from circular inBuf
    for (let i = 0; i < size; i++) {
      const idx   = fft.bitrev[i]
      const src   = (voice.ptr - size + idx + size) & (size - 1)
      fft.real[i] = voice.inBuf[ch][src] * fft.win[idx]
      fft.imag[i] = 0
    }
    fft.butterfly(false)

    // Processing
    for (let i = 0; i < half; i++) {
      const real  = fft.real[i]
      const imag  = fft.imag[i]
      const mag   = Math.sqrt(real * real + imag * imag)
      const phase = Math.atan2(imag, real)

      let delta = phase - voice.lastPhase[ch][i]
      voice.lastPhase[ch][i] = phase

      let diff = delta - (i * hopScale)
      diff = ((diff + Math.PI) % (2 * Math.PI) + (2 * Math.PI)) % (2 * Math.PI) - Math.PI

      const dest = Math.round(i * ratio)
      if (half <= dest) break

      voice.sumPhase[ch][i] += (i * hopScale + diff) * ratio

      let lutPhase = (voice.sumPhase[ch][i] / (2 * Math.PI)) % 1
      if (lutPhase < 0) lutPhase += 1

      binReal[dest] += mag * fft.cos.get(lutPhase)
      binImag[dest] -= mag * fft.sin.get(lutPhase)
    }

    // Fill conjugate-symmetric upper half for real-valued output
    for (let i = 1; i < half; i++) {
      binReal[size - i] =  binReal[i]
      binImag[size - i] = -binImag[i]
    }

    // Synthesis IFFT
    for (let i = 0; i < size; i++) {
      const idx   = fft.bitrev[i]
      fft.real[i] = binReal[idx]
      fft.imag[i] = binImag[idx]
    }

    fft.butterfly(true)

    for (let i = 0; i < size; i++) {
      const outIdx = (voice.ptr + i) & (size - 1)
      voice.outBuf[ch][outIdx] +=
        (fft.real[i] * invSize * 0.6666667) * fft.win[i]
    }
  }
}
