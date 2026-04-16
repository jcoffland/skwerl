import FFT from '../algo/FFT.js'

/**
 * STFT-Based Pitch Shifter
 * Time-stretch phase vocoder + time-domain resampling.
 * Based on Rubber Band R2 architecture:
 * - Analysis at fixed hop_a
 * - Phase modification with synthesis hop scaling
 * - OLA into linear accumulator with WOLA normalization
 * - Normalized samples fed to output ring buffer
 * - Resampling from output ring buffer for pitch shift
 * Work is spread across frames via a pipeline to avoid CPU spikes.
 */
export default class PitchShifter {
  constructor(ctx) {
    const size   = 4096
    const hop    = size / 4
    const n      = size / 2 + 1
    const accLen = size * 2
    const outLen = size * 16 // Ring buffer: must exceed max hopS + read-ahead

    this.size   = size
    this.hop    = hop
    this.expect = 2 * Math.PI * hop / size
    this.accLen = accLen
    this.outLen = outLen

    this.buildPipeline()

    // Compute window normalization scale: mean(win_a) * 1.5
    const tmpFFT = new FFT(size, hop)
    let winMean  = 0
    for (let i = 0; i < size; i++) winMean += tmpFFT.win[i]
    winMean /= size
    this.winScale = winMean * 1.5

    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const channels = new Array(_CHS_)
      for (let ch = 0; ch < _CHS_; ch++) {
        channels[ch] = {
          fft:       new FFT(size, hop),
          inPtr:     0,
          inBuf:     new Float32Array(size),
          acc:       new Float32Array(accLen),     // OLA accumulator (linear)
          winAcc:    new Float32Array(accLen),     // Window accumulator (linear)
          accFill:   0,
          outBuf:    new Float32Array(outLen),     // Output ring buffer (post-normalization)
          outWrite:  0,                            // Ring buffer write position
          outRead:   0,                            // Ring buffer read position (fractional)
          prevPh:    new Float32Array(n),          // Previous analysis phase
          outPh:     new Float32Array(n),          // Previous synthesis output phase
          tmpA:      new Float32Array(n),          // Scratch: mag
          tmpB:      new Float32Array(n),          // Scratch: phase
          tmpI:      new Int32Array(n),             // Scratch: peak indices
          factor:    1,
          stretch:   1,                            // Time-stretch factor (clamped)
          inResamp:  1,                            // Input resample ratio
          inResampPos: 0,                          // Fractional input resample position
          prevSample:  0,                          // Previous input sample for interpolation
          hopS:      hop,
          hopSFrac:  0,                            // Fractional hopS accumulator
          rmsIn:     0,                            // Input RMS for normalization
          pipeIdx:   0,
          active:    false,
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
    const maxStretch = 2.0

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const voice = this.voices[vo][ch]

        for (let s = 0; s < _BLOCK_; s++) {
          voice.inBuf[voice.inPtr++] = inputs.audio[vo][ch][s]

          // Output stage: read from ring buffer
          let prevRead = Math.floor(voice.outRead)

          if (prevRead + 1 < voice.outWrite) {
            let readFrac = voice.outRead - prevRead
            let idx0     = prevRead % this.outLen
            let idx1     = (prevRead + 1) % this.outLen

            let out = voice.outBuf[idx0] + readFrac * (voice.outBuf[idx1] - voice.outBuf[idx0])
            outputs.audio[vo][ch][s] = (out === out) ? out : 0  // NaN check

            voice.outRead += voice.factor

            // Clear consumed samples
            let nextRead = Math.floor(voice.outRead)
            for (let c = prevRead; c < nextRead; c++)
              voice.outBuf[c % this.outLen] = 0
          } else {
            outputs.audio[vo][ch][s] = 0
          }

          // Trigger FFT when inBuf is full
          if (voice.inPtr >= this.size) {
            voice.factor = Math.pow(2, inputs.pitch[vo][s] / 12)
            voice.hopS   = Math.max(1, Math.round(this.hop * voice.factor))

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

    this.pipeline = []

    // Stage 0: analyze (fftPre + buffer shift)
    this.pipeline.push((voice) => this.analyze(voice))

    // Forward FFT butterfly stages
    for (let s = 0; s < stages; s++)
      this.pipeline.push((voice) => voice.fft.bflyStage(s, false))

    // Phase modification for time-stretch
    this.pipeline.push((voice) => this.modifyPhase(voice))

    // Reconstruct complex spectrum
    this.pipeline.push((voice) => this.reconstruct(voice))

    // Inverse FFT: pre + butterfly stages + post
    this.pipeline.push((voice) => voice.fft.ifftPre())
    for (let s = 0; s < stages; s++)
      this.pipeline.push((voice) => voice.fft.bflyStage(s, true))
    this.pipeline.push((voice) => voice.fft.ifftPost())

    // Synthesis: window, OLA, normalize, output to ring buffer
    this.pipeline.push((voice) => this.synthesize(voice))

    this.pipelineLen    = this.pipeline.length
    this.stagesPerFrame = Math.ceil(this.pipelineLen / (this.hop / _BLOCK_))
  }

  analyze(voice) {
    voice.fft.fftPre(voice.inBuf)

    // Compute input RMS for amplitude normalization (double-windowed)
    let rmsIn = 0
    for (let i = 0; i < this.size; i++) {
      let x = voice.inBuf[i] * voice.fft.win[i] * voice.fft.win[i]
      rmsIn += x * x
    }
    voice.rmsIn = rmsIn

    voice.inBuf.copyWithin(0, this.hop)
    voice.inPtr = this.size - this.hop
  }

  modifyPhase(voice) {
    const engine = voice.fft
    const half   = this.size >> 1
    let mag      = voice.tmpA
    let phase    = voice.tmpB
    let peaks    = voice.tmpI
    let hopS     = voice.hopS
    let ratio    = voice.factor

    // Extract magnitude and compute standard phase advance for all bins
    for (let i = 0; i <= half; i++) {
      let real = engine.real[i]
      let imag = engine.imag[i]

      mag[i] = Math.sqrt(real * real + imag * imag)
      let p   = Math.atan2(imag, real)

      // Reset phase state for silent bins to prevent stale phase buildup
      if (mag[i] < 1e-6) {
        voice.outPh[i]  = 0
        voice.prevPh[i] = 0
        phase[i] = 0
        continue
      }

      // Expected phase advance over analysis hop
      let omega = i * this.expect

      // Phase error: wrapped deviation from expected advance
      let perr = p - voice.prevPh[i] - omega
      perr = perr - Math.round(perr / (2 * Math.PI)) * 2 * Math.PI

      // Synthesis phase advance scaled by exact ratio
      let advance = ratio * (omega + perr)

      // Standard accumulated phase
      phase[i] = voice.outPh[i] + advance
      voice.prevPh[i] = p
    }

    // Find spectral peaks in magnitude
    let peakCount = 0
    for (let i = 1; i < half; i++) {
      if (mag[i] >= mag[i - 1] && mag[i] >= mag[i + 1])
        peaks[peakCount++] = i
    }

    // Phase locking: peak bins keep standard phase,
    // non-peak bins use peak's phase plus analysis phase offset
    // BUT: only the standard phase feeds back into outPh for next frame
    if (peakCount > 0) {
      // Store standard accumulated phase for feedback first
      for (let i = 0; i <= half; i++)
        voice.outPh[i] = phase[i]

      // Now override non-peak bins for reconstruction only
      let p = 0

      for (let i = 0; i <= half; i++) {
        while (p < peakCount - 1 &&
               Math.abs(i - peaks[p + 1]) < Math.abs(i - peaks[p]))
          p++

        let pk = peaks[p]

        if (i !== pk) {
          phase[i] = phase[pk] + (voice.prevPh[i] - voice.prevPh[pk])
        }
      }
    } else {
      // No peaks: standard phase for both feedback and reconstruction
      for (let i = 0; i <= half; i++)
        voice.outPh[i] = phase[i]
    }
  }

  reconstruct(voice) {
    const engine = voice.fft
    const half   = this.size >> 1
    let mag      = voice.tmpA
    let phase    = voice.tmpB

    for (let i = 0; i <= half; i++) {
      engine.real[i] = mag[i] * Math.cos(phase[i])
      engine.imag[i] = mag[i] * Math.sin(phase[i])

      if (i > 0 && i < half) {
        engine.real[this.size - i] = engine.real[i]
        engine.imag[this.size - i] = -engine.imag[i]
      }
    }
  }

  synthesize(voice) {
    const engine = voice.fft
    const bit    = this.hop  // Chunk size for OLA (= size/4, maintains 4x overlap)

    // Compute exact fractional hopS and accumulate to avoid rounding drift
    let exactHopS    = this.hop * voice.factor
    voice.hopSFrac  += exactHopS
    let hopS         = Math.floor(voice.hopSFrac)
    voice.hopSFrac  -= hopS

    if (hopS < 1) hopS = 1

    // Compute per-frame RMS gain to match input energy
    let rmsOut = 0
    for (let i = 0; i < this.size; i++) {
      let y = engine.real[i] * engine.win[i]
      rmsOut += y * y
    }
    let gain = (rmsOut > 1e-12) ? Math.sqrt(voice.rmsIn / rmsOut) : 1

    // For large hopS (upshift), repeat the OLA in chunks to maintain overlap.
    let remaining = hopS

    while (remaining > 0) {
      let chunk = Math.min(remaining, bit)

      // Add windowed IFFT output into accumulator (OLA)
      for (let i = 0; i < this.size; i++) {
        let w = engine.win[i]
        voice.acc[i]    += engine.real[i] * w
        voice.winAcc[i] += w * w
      }

      voice.accFill = Math.max(voice.accFill, this.size)

      // Normalize and write 'chunk' samples to output ring buffer
      for (let i = 0; i < chunk; i++) {
        let norm = voice.winAcc[i]
        let sample = (norm > 1e-6) ? voice.acc[i] / norm : 0
        voice.outBuf[voice.outWrite % this.outLen] = sample
        voice.outWrite++
      }

      // Shift accumulator left by chunk
      if (chunk >= voice.accFill) {
        voice.acc.fill(0)
        voice.winAcc.fill(0)
        voice.accFill = 0
      } else {
        voice.acc.copyWithin(0, chunk)
        voice.acc.fill(0, voice.accFill - chunk)
        voice.winAcc.copyWithin(0, chunk)
        voice.winAcc.fill(0, voice.accFill - chunk)
        voice.accFill -= chunk
      }

      remaining -= chunk
    }

    // Prevent outWrite from growing unboundedly
    if (voice.outWrite > this.outLen * 2) {
      let subtract = Math.floor(voice.outRead / this.outLen) * this.outLen
      if (subtract > 0) {
        voice.outWrite -= subtract
        voice.outRead  -= subtract
      }
    }
  }
}
