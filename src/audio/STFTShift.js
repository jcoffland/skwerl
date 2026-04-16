import FFT from '../algo/FFT.js'

/**
 * STFT-Based Phase Vocoder Pitch Shifter
 * Implements high-fidelity frequency domain pitch manipulation using
 * instantaneous frequency and circular overlap-add.
 * Work is spread across frames via a pipeline to avoid CPU spikes.
 */
export default class PitchShifter {
  constructor(ctx) {
    const size   = 8192
    const hop    = size / 4
    const n      = size / 2 + 1

    this.size   = size
    this.hop    = hop
    this.mask   = size - 1
    this.expect = 2 * Math.PI * hop / size
    this.freqP  = ctx.rate / size

    // Perfect reconstruction scaling for Hann window with 4x overlap
    // ifft() handles 1/N; this compensates the synthesis window overlap sum
    this.olaScale = 2.0 / 3.0

    this.buildPipeline()

    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const channels = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++) {
        channels[ch] = {
          fft:       new FFT(size, hop),
          inPtr:     0,
          outPtr:    0,
          inBuf:     new Float32Array(size),
          outBuf:    new Float32Array(size * 2), // Circular OLA buffer (extra room for pipeline delay)
          prevPh:    new Float32Array(n),        // Previous analysis phase
          cumPh:     new Float32Array(n),        // Synthesis phase accumulator
          tmpA:      new Float32Array(n),        // Scratch: mag -> newMag
          tmpB:      new Float32Array(n),        // Scratch: freq -> newFreq -> tempPh
          tmpI:      new Int32Array(n),          // Scratch: peak indices
          peakCount: 0,
          factor:    1,
          rmsIn:     0,
          pipeIdx:   0,                          // Current position in pipeline
          active:    false,                      // Whether pipeline is running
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
          voice.inBuf[voice.inPtr++] = inputs.audio[vo][ch][s]

          outputs.audio[vo][ch][s] = voice.outBuf[voice.outPtr]
          voice.outBuf[voice.outPtr] = 0
          voice.outPtr = (voice.outPtr + 1) % (this.size * 2)

          if (voice.inPtr >= this.size) {
            voice.factor  = Math.pow(2, inputs.pitch[vo][s] / 12)
            voice.active  = true
            voice.pipeIdx = 0
          }
        }

        // Run pipeline stages for this frame
        if (voice.active) {
          let end = Math.min(voice.pipeIdx + this.stagesPerFrame, this.pipelineLen)

          for (let s = voice.pipeIdx; s < end; s++)
            this.pipeline[s](voice, voice.factor)

          voice.pipeIdx = end

          if (voice.pipeIdx >= this.pipelineLen)
            voice.active = false
        }
      }
    }
  }

  buildPipeline() {
    const stages = Math.log2(this.size)

    // Each function receives (voice, factor) and does one unit of work
    // Stage 0 (analyze) must run before inBuf is shifted
    this.pipeline = []

    // Forward FFT: pre + butterfly stages
    this.pipeline.push((voice) => this.analyze(voice))
    for (let s = 0; s < stages; s++)
      this.pipeline.push((voice) => voice.fft.bflyStage(s, false))

    // Phase vocoder: encode, resample, decode
    this.pipeline.push((voice, factor) => this.encode(voice))
    this.pipeline.push((voice, factor) => this.resample(voice, factor))
    this.pipeline.push((voice, factor) => this.decode(voice, factor))

    // Reconstruct complex spectrum
    this.pipeline.push((voice, factor) => this.reconstruct(voice))

    // Inverse FFT: pre + butterfly stages + post
    this.pipeline.push((voice) => voice.fft.ifftPre())
    for (let s = 0; s < stages; s++)
      this.pipeline.push((voice) => voice.fft.bflyStage(s, true))
    this.pipeline.push((voice) => voice.fft.ifftPost())

    // Overlap-add with normalization
    this.pipeline.push((voice) => this.overlapAdd(voice))

    this.pipelineLen    = this.pipeline.length
    this.stagesPerFrame = Math.ceil(this.pipelineLen / (this.hop / _BLOCK_))
  }

  analyze(voice) {
    voice.fft.fftPre(voice.inBuf)

    let rmsIn = 0
    for (let i = 0; i < this.size; i++) {
      let x = voice.inBuf[i] * voice.fft.win[i] * voice.fft.win[i]
      rmsIn += x * x
    }
    voice.rmsIn = rmsIn

    voice.inBuf.copyWithin(0, this.hop)
    voice.inPtr = this.size - this.hop
  }

  encode(voice) {
    const engine = voice.fft
    const half   = this.size >> 1
    let mag  = voice.tmpA
    let freq = voice.tmpB

    for (let i = 0; i <= half; i++) {
      let real  = engine.real[i]
      let imag  = engine.imag[i]
      let phase = Math.atan2(imag, real)

      let delta = phase - voice.prevPh[i]
      voice.prevPh[i] = phase

      delta -= i * this.expect
      delta  = delta - Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      mag[i]  = Math.sqrt(real * real + imag * imag)
      freq[i] = (i + delta / this.expect) * this.freqP
    }
  }

  resample(voice, factor) {
    const half = this.size >> 1
    let mag     = voice.tmpA
    let freq    = voice.tmpB
    let newMag  = mag
    let newFreq = freq

    let start = (factor >= 1) ? half : 0
    let end   = (factor >= 1) ? -1   : half + 1
    let step  = (factor >= 1) ? -1   : 1

    for (let i = start; i !== end; i += step) {
      let src  = i / factor
      let idx  = Math.floor(src)
      let frac = src - idx

      if (idx < half) {
        newMag[i]  = mag[idx]  + frac * (mag[idx + 1]  - mag[idx])
        newFreq[i] = (freq[idx] + frac * (freq[idx + 1] - freq[idx])) * factor
      } else {
        newMag[i]  = 0
        newFreq[i] = 0
      }
    }
  }

  decode(voice, factor) {
    const half = this.size >> 1
    let newMag  = voice.tmpA
    let newFreq = voice.tmpB
    let peaks   = voice.tmpI

    // Find spectral peaks in resampled magnitude
    let peakCount = 0

    for (let i = 1; i < half; i++) {
      if (newMag[i] >= newMag[i - 1] &&
          newMag[i] >= newMag[i + 1])
        peaks[peakCount++] = i
    }

    // Accumulate phase normally for all bins into tempPh
    // tmpB: newFreq -> tempPh (newFreq consumed here)
    let tempPh = newFreq

    for (let i = half; i >= 0; i--) {
      let delta = (newFreq[i] - i * this.freqP) / this.freqP * this.expect
      tempPh[i] = voice.cumPh[i] + i * this.expect + delta
    }

    // Phase lock: for each peak, propagate its phase to surrounding bins
    if (peakCount > 0) {
      let p = 0

      for (let i = 0; i <= half; i++) {
        while (p < peakCount - 1 &&
               Math.abs(i - peaks[p + 1]) < Math.abs(i - peaks[p]))
          p++

        let pk = peaks[p]

        if (i === pk) {
          voice.cumPh[i] = tempPh[i]
        } else {
          let src    = i / factor
          let srcPk  = pk / factor
          let idxI   = Math.min(Math.floor(src), half - 1)
          let idxPk  = Math.min(Math.floor(srcPk), half - 1)
          let fracI  = src - idxI
          let fracPk = srcPk - idxPk

          let anaI  = voice.prevPh[idxI]  + fracI  * (voice.prevPh[Math.min(idxI + 1, half)]  - voice.prevPh[idxI])
          let anaPk = voice.prevPh[idxPk] + fracPk * (voice.prevPh[Math.min(idxPk + 1, half)] - voice.prevPh[idxPk])

          voice.cumPh[i] = tempPh[pk] + (anaI - anaPk)
        }
      }
    } else {
      for (let i = 0; i <= half; i++)
        voice.cumPh[i] = tempPh[i]
    }
  }

  reconstruct(voice) {
    const engine = voice.fft
    const half   = this.size >> 1
    let newMag   = voice.tmpA

    for (let i = 0; i <= half; i++) {
      engine.real[i] = newMag[i] * Math.cos(voice.cumPh[i])
      engine.imag[i] = newMag[i] * Math.sin(voice.cumPh[i])

      if (i > 0 && i < half) {
        engine.real[this.size - i] = engine.real[i]
        engine.imag[this.size - i] = -engine.imag[i]
      }
    }
  }

  overlapAdd(voice) {
    const engine = voice.fft
    const bufLen = this.size * 2

    // Normalize time-domain output to match input RMS energy
    // rmsIn was precomputed at trigger time before inBuf was shifted
    let rmsOut = 0

    for (let i = 0; i < this.size; i++) {
      let y = engine.real[i] * engine.win[i]
      rmsOut += y * y
    }

    let gain = (rmsOut > 0) ? Math.sqrt(voice.rmsIn / rmsOut) : 1

    let writeIdx = voice.outPtr
    for (let i = 0; i < this.size; i++) {
      voice.outBuf[writeIdx] += engine.real[i] * engine.win[i] * this.olaScale * gain

      writeIdx = (writeIdx + 1) % bufLen
    }
  }
}
