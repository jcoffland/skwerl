import FFT from '../algo/FFT.js'

/**
 * STFT-Based Phase Vocoder Pitch Shifter
 * Implements high-fidelity frequency domain pitch manipulation using
 * instantaneous frequency and circular overlap-add.
 */
export default class PitchShifter {
  constructor(ctx) {
    const size = 2048
    const hop  = 512
    const n    = size / 2 + 1

    this.size   = size
    this.hop    = hop
    this.mask   = size - 1
    this.expect = 2 * Math.PI * hop / size
    this.freqP  = ctx.rate / size

    // Perfect reconstruction scaling for Hann window with 4x overlap
    // ifft() handles 1/N; this compensates the synthesis window overlap sum
    this.olaScale = 2.0 / 3.0
    this.voices   = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const channels = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++) {
        channels[ch] = {
          fft:     new FFT(size, hop),
          inPtr:   0,
          outPtr:  0,
          inBuf:   new Float32Array(size),
          outBuf:  new Float32Array(size), // Circular OLA buffer
          prevPh:  new Float32Array(n),
          cumPh:   new Float32Array(n),
          mag:     new Float32Array(n),
          freq:    new Float32Array(n),
          newMag:  new Float32Array(n),
          newFreq: new Float32Array(n),
          sReal:   new Float32Array(size),
          sImag:   new Float32Array(size)
        }
      }
      this.voices[vo] = channels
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
          min:     -24,
          max:      24,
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
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const voice = this.voices[vo][ch]

        for (let s = 0; s < _BLOCK_; s++) {
          const factor = Math.pow(2, inputs.pitch[vo][s] / 12)

          // 1. Input into sliding analysis window
          voice.inBuf[voice.inPtr++] = inputs.audio[vo][ch][s]

          // 2. Output from circular synthesis window
          outputs.audio[vo][ch][s] = voice.outBuf[voice.outPtr]
          voice.outBuf[voice.outPtr] = 0 // Clear for next OLA cycle
          voice.outPtr = (voice.outPtr + 1) % this.size

          // 3. Trigger analysis/synthesis at hop intervals
          if (voice.inPtr >= this.size) {
            this.run(voice, factor)
            voice.inBuf.copyWithin(0, this.hop)
            voice.inPtr = this.size - this.hop
          }
        }
      }
    }
  }

  run(voice, factor) {
    const engine = voice.fft

    // 1. Forward FFT: Applies Hann window internally
    engine.fft(voice.inBuf)

    // 2. Phase Vocoder Encoding
    for (let i = 0; i <= this.size >> 1; i++) {
      let real  = engine.real[i]
      let imag  = engine.imag[i]
      let mag   = Math.sqrt(real * real + imag * imag)
      let phase = Math.atan2(imag, real)

      let delta = phase - voice.prevPh[i]
      voice.prevPh[i] = phase

      delta -= i * this.expect
      delta  = delta - Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      voice.mag[i]  = mag
      voice.freq[i] = (i + delta / this.expect) * this.freqP
    }

    // 3. Resample magnitude and frequency vectors
    voice.newMag.fill(0)
    voice.newFreq.fill(0)

    for (let i = 0; i <= this.size >> 1; i++) {
      let src  = i / factor
      let idx  = Math.floor(src)
      let frac = src - idx

      if (idx < this.size >> 1) {
        voice.newMag[i]  = voice.mag[idx] + frac * (voice.mag[idx + 1] - voice.mag[idx])
        voice.newFreq[i] = (voice.freq[idx] + frac * (voice.freq[idx + 1] - voice.freq[idx])) * factor
      }
    }

    // 4. Phase Vocoder Decoding: Reconstruct complex spectrum
    for (let i = 0; i <= this.size >> 1; i++) {
      let mag   = voice.newMag[i]
      let freq  = voice.newFreq[i]
      let delta = (freq - i * this.freqP) / this.freqP * this.expect

      voice.cumPh[i] += i * this.expect + delta

      engine.real[i] = mag * Math.cos(voice.cumPh[i])
      engine.imag[i] = mag * Math.sin(voice.cumPh[i])

      if (i > 0 && i < this.size >> 1) {
        engine.real[this.size - i] = engine.real[i]
        engine.imag[this.size - i] = -engine.imag[i]
      }
    }

    // 5. Inverse FFT & Overlap-Add into circular buffer
    voice.sReal.set(engine.real)
    voice.sImag.set(engine.imag)
    engine.ifft(voice.sReal, voice.sImag)

    let writeIdx = voice.outPtr
    for (let i = 0; i < this.size; i++) {
      voice.outBuf[writeIdx] += engine.real[i] * engine.win[i] * this.olaScale

      writeIdx = (writeIdx + 1) % this.size
    }
  }
}
