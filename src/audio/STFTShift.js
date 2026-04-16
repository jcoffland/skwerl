import FFT from '../algo/FFT.js'

/**
 * STFT-Based Phase Vocoder Pitch Shifter
 * Implements high-fidelity frequency domain pitch manipulation using
 * instantaneous frequency and circular overlap-add.
 */
export default class PitchShifter {
  constructor(ctx) {
    const size = 4096
    const hop  = size / 4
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
          prevPh:  new Float32Array(n),    // Previous analysis phase
          cumPh:   new Float32Array(n),    // Synthesis phase accumulator
          anaPh:   new Float32Array(n),    // Current analysis phase
          mag:     new Float32Array(n),
          freq:    new Float32Array(n),
          newMag:  new Float32Array(n),
          newFreq: new Float32Array(n),
          peaks:   new Int32Array(n),      // Peak bin indices
          tempPh:  new Float32Array(n),    // Temp phase for locking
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
    const half   = this.size >> 1

    // 1. Forward FFT: Applies Hann window internally
    engine.fft(voice.inBuf)

    // 2. Phase Vocoder Encoding
    for (let i = 0; i <= half; i++) {
      let real  = engine.real[i]
      let imag  = engine.imag[i]
      let mag   = Math.sqrt(real * real + imag * imag)
      let phase = Math.atan2(imag, real)

      let delta = phase - voice.prevPh[i]
      voice.prevPh[i] = phase
      voice.anaPh[i]  = phase

      delta -= i * this.expect
      delta  = delta - Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      voice.mag[i]  = mag
      voice.freq[i] = (i + delta / this.expect) * this.freqP
    }

    // 3. Resample magnitude and frequency vectors
    voice.newMag.fill(0)
    voice.newFreq.fill(0)

    for (let i = 0; i <= half; i++) {
      let src  = i / factor
      let idx  = Math.floor(src)
      let frac = src - idx

      if (idx < half) {
        voice.newMag[i]  = voice.mag[idx] + frac * (voice.mag[idx + 1] - voice.mag[idx])
        voice.newFreq[i] = (voice.freq[idx] + frac * (voice.freq[idx + 1] - voice.freq[idx])) * factor
      }
    }

    // 4. Phase Vocoder Decoding with Phase Locking

    // 4a. Find spectral peaks in resampled magnitude
    let peakCount = 0

    for (let i = 1; i < half; i++) {
      if (voice.newMag[i] >= voice.newMag[i - 1] &&
          voice.newMag[i] >= voice.newMag[i + 1])
        voice.peaks[peakCount++] = i
    }

    // 4b. Accumulate phase normally for peak bins
    //     For each peak, compute its region of influence and
    //     set non-peak bins to maintain their analysis phase offset

    // First accumulate all bins normally (standard decode)
    // We'll overwrite non-peak bins after
    let tempPh = voice.tempPh

    for (let i = 0; i <= half; i++) {
      let freq  = voice.newFreq[i]
      let delta = (freq - i * this.freqP) / this.freqP * this.expect
      tempPh[i] = voice.cumPh[i] + i * this.expect + delta
    }

    // 4c. Phase lock: for each peak, propagate its phase to surrounding bins
    if (peakCount > 0) {
      // Assign each bin to its nearest peak
      let p = 0

      for (let i = 0; i <= half; i++) {
        // Advance to the closest peak
        while (p < peakCount - 1 &&
               Math.abs(i - voice.peaks[p + 1]) < Math.abs(i - voice.peaks[p]))
          p++

        let pk = voice.peaks[p]

        if (i === pk) {
          // Peak bin: use its own accumulated phase
          voice.cumPh[i] = tempPh[i]
        } else {
          // Non-peak bin: lock phase relative to nearest peak
          // Maintain the same offset from the peak as in the analysis
          let src    = i / factor
          let srcPk  = pk / factor
          let idxI   = Math.min(Math.floor(src), half - 1)
          let idxPk  = Math.min(Math.floor(srcPk), half - 1)
          let fracI  = src - idxI
          let fracPk = srcPk - idxPk

          // Interpolate analysis phase at source positions
          let anaI  = voice.anaPh[idxI]  + fracI  * (voice.anaPh[Math.min(idxI + 1, half)]  - voice.anaPh[idxI])
          let anaPk = voice.anaPh[idxPk] + fracPk * (voice.anaPh[Math.min(idxPk + 1, half)] - voice.anaPh[idxPk])

          voice.cumPh[i] = tempPh[pk] + (anaI - anaPk)
        }
      }
    } else {
      // No peaks: standard accumulation
      for (let i = 0; i <= half; i++)
        voice.cumPh[i] = tempPh[i]
    }

    // 4d. Reconstruct complex spectrum
    for (let i = 0; i <= half; i++) {
      engine.real[i] = voice.newMag[i] * Math.cos(voice.cumPh[i])
      engine.imag[i] = voice.newMag[i] * Math.sin(voice.cumPh[i])

      if (i > 0 && i < half) {
        engine.real[this.size - i] = engine.real[i]
        engine.imag[this.size - i] = -engine.imag[i]
      }
    }

    // 5. Inverse FFT & Overlap-Add into circular buffer
    voice.sReal.set(engine.real)
    voice.sImag.set(engine.imag)
    engine.ifft(voice.sReal, voice.sImag)

    // 5b. Normalize time-domain output to match input RMS energy
    //     Input is double-windowed (analysis * synthesis) to match
    //     the output which was windowed in fft() and again here in OLA
    let rmsIn  = 0
    let rmsOut = 0

    for (let i = 0; i < this.size; i++) {
      let w  = engine.win[i]
      let w2 = w * w
      let x  = voice.inBuf[i] * w2
      let y  = engine.real[i] * w
      rmsIn  += x * x
      rmsOut += y * y
    }

    let gain = (rmsOut > 0) ? Math.sqrt(rmsIn / rmsOut) : 1

    let writeIdx = voice.outPtr
    for (let i = 0; i < this.size; i++) {
      voice.outBuf[writeIdx] += engine.real[i] * engine.win[i] * this.olaScale * gain

      writeIdx = (writeIdx + 1) % this.size
    }
  }
}
