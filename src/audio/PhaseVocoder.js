import FFT from '../algo/FFT.js'
import {makeVector} from '../algo/util.js'


export default class PhaseVocoder {
  constructor(ctx) {
    this.size = 1024
    this.hop  = this.size / 4
    this.half = this.size >> 1

    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const ffts = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++)
        ffts[ch] = new FFT(this.size, this.hop)

      this.voices[vo] = {
        ffts,
        inBuf:     makeVector(_CHS_, this.size),
        outBuf:    makeVector(_CHS_, this.size),
        anaPhase:  makeVector(_CHS_, this.half),  // previous frame analysis phase
        synPhase:  makeVector(_CHS_, this.half),  // running synthesis phase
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


  resetVoice(voice) {
    voice.ptr      = 0
    voice.hopCount = 0

    for (let ch = 0; ch < _CHS_; ch++) {
      voice.inBuf[ch].fill(0)
      voice.outBuf[ch].fill(0)
      voice.anaPhase[ch].fill(0)
      voice.synPhase[ch].fill(0)
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const active = ctx.voices[vo].active
      const voice  = this.voices[vo]

      if (active && !voice.wasActive) this.resetVoice(voice)
      voice.wasActive = active
      if (!active) continue

      for (let s = 0; s < _BLOCK_; s++) {
        for (let ch = 0; ch < _CHS_; ch++) {
          voice.inBuf[ch][voice.ptr]  = inputs.audio[vo][ch][s]
          outputs.audio[vo][ch][s]    = voice.outBuf[ch][voice.ptr]
          voice.outBuf[ch][voice.ptr] = 0
        }

        voice.ptr = (voice.ptr + 1) & (this.size - 1)
        voice.hopCount++

        if (this.hop <= voice.hopCount) {
          const pitch    = inputs.pitch[vo][s]
          const ratio    = Math.pow(2, pitch / 12)
          voice.hopCount = 0

          for (let ch = 0; ch < _CHS_; ch++)
            this.transform(voice, ch, ratio)
        }
      }
    }
  }


  transform(voice, ch, ratio) {
    const fft    = voice.ffts[ch]
    const size   = this.size
    const half   = this.half
    const hop    = this.hop
    const invS   = 1 / size
    const TWO_PI = 2 * Math.PI
    const expAdv = TWO_PI * hop / size // expected phase advance per bin

    // Analysis: FFT
    for (let i = 0; i < size; i++) {
      const idx   = fft.bitrev[i]
      const src   = (voice.ptr - size + idx + size) & (size - 1)
      fft.real[i] = voice.inBuf[ch][src] * fft.win[idx]
      fft.imag[i] = 0
    }
    fft.butterfly(false)

    // Analysis: extract magnitude and true frequency per bin
    //
    // For each bin i, compute the instantaneous frequency as a
    // deviation from the bin centre frequency, expressed in
    // radians-per-hop.  This deviation is the "heterodyned" phase
    // difference wrapped to [-π, π].
    const mag   = new Float32Array(half)
    const trueF = new Float32Array(half) // true freq, rad/hop
    const anaP  = voice.anaPhase[ch]

    for (let i = 0; i < half; i++) {
      const real   = fft.real[i]
      const imag   = fft.imag[i]
      mag[i]       = Math.sqrt(real * real + imag * imag)
      const phase  = Math.atan2(imag, real)
      let phaseDif = phase - anaP[i] - i * expAdv
      anaP[i]      = phase

      // Wrap to [-π, π]
      phaseDif -= Math.round(phaseDif / TWO_PI) * TWO_PI

      // True instantaneous frequency (rad/hop)
      trueF[i] = i * expAdv + phaseDif
    }

    // Bin shifting: move each analysis bin to dest = round(i·ratio)
    //
    // For the synthesis phase we accumulate the *shifted* true frequency
    // at the destination bin.  When multiple sources land on the same dest
    // we keep only the loudest contributor (peak-holds), which avoids
    // incoherent addition that would cause cancellation.
    const destMag  = new Float32Array(half) // magnitude at dest
    const destFreq = new Float32Array(half) // true freq at dest (scaled)

    for (let i = 0; i < half; i++) {
      const dest = Math.round(i * ratio)
      if (half <= dest) break

      if (destMag[dest] < mag[i]) {
        destMag[dest]  = mag[i]
        destFreq[dest] = trueF[i] * ratio
      }
    }

    // Synthesis: accumulate phase and build output spectrum
    const synP = voice.synPhase[ch]
    const outR = new Float32Array(size)
    const outI = new Float32Array(size)

    for (let i = 0; i < half; i++) {
      synP[i] += destFreq[i]
      outR[i]  = destMag[i] * Math.cos(synP[i])
      outI[i]  = destMag[i] * Math.sin(synP[i])
    }

    // Conjugate symmetry for real-valued output
    for (let i = 1; i < half; i++) {
      outR[size - i] =  outR[i]
      outI[size - i] = -outI[i]
    }

    // Synthesis: IFFT
    for (let i = 0; i < size; i++) {
      const idx   = fft.bitrev[i]
      fft.real[i] = outR[idx]
      fft.imag[i] = outI[idx]
    }
    fft.butterfly(true)

    // Overlap-add with synthesis window
    for (let i = 0; i < size; i++) {
      const outIdx = (voice.ptr + i) & (size - 1)
      voice.outBuf[ch][outIdx] +=
        (fft.real[i] * invS * 0.6666667) * fft.win[i]
    }
  }
}
