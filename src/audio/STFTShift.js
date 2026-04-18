import FFT from '../algo/FFT.js'


/**
 * STFT Phase Vocoder Pitch Shifter
 *
 * Architecture: front-end decimation → time stretch → back-end resampling
 *
 * Front end:  Accumulates raw input. When enough samples exist, downsamples
 *             one hop into the analysis window and triggers the pipeline.
 *             frontFact = round(sqrt(factor)) for upshift, 1 otherwise.
 *
 * Pipeline:   FFT → phase vocoder → IFFT, spread across blocks. When
 *             complete, the IFFT result is copied into lastFrame.
 *
 * Back end:   Demand-driven OLA. When the output buffer needs more data,
 *             it OLAs lastFrame into the circular synthesis buffer. For
 *             upshift starvation, lastFrame is repeated to fill gaps.
 *             Reads from OLA buffer at backFact rate to produce output.
 *
 * Work is spread across blocks via a pipeline to avoid CPU spikes.
 */

export default class PitchShifter {
  constructor(ctx) {
    const size = 4096
    const hop  = size / 4
    const bins = size / 2 + 1

    this.size   = size
    this.hop    = hop
    this.bins   = bins
    this.rate   = ctx.rate
    this.expect = 2 * Math.PI * hop / size

    // Perfect reconstruction: ifft handles 1/N, this compensates Hann OLA sum
    this.olaScale = 2.0 / 3.0

    this.buildPipeline()

    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const channels = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++)
        channels[ch] = this.createChannel()

      this.voices[vo] = channels
    }
  }


  createChannel() {
    const size = this.size
    const bins = this.bins

    // Max raw buffer: SIZE * maxFrontFact + BLOCK headroom
    const maxRaw = size * 8 + _BLOCK_
    // OLA buffer: must hold enough for large hopS + overlap
    const olaLen = size * 16

    return {
      fft: new FFT(size, this.hop),

      // Front end: raw input accumulator
      rawBuf:  new Float32Array(maxRaw),
      rawLen:  0,

      // Analysis window (decimated domain, size samples)
      anaBuf:  new Float32Array(size),
      anaFill: 0,

      // Phase vocoder state
      prevPhase: new Float32Array(bins),
      cumPhase:  new Float32Array(bins),

      // Phase locking scratch buffers
      magBuf:    new Float32Array(bins),
      tempPhase: new Float32Array(bins),
      peakBuf:   new Int32Array(bins),
      peakCount: 0,

      // Completed IFFT frame (copied from fft.real when pipeline finishes)
      lastFrame:  new Float32Array(size),
      frameReady: false,

      // OLA synthesis buffer (circular)
      olaBuf:   new Float32Array(olaLen),
      olaLen,
      olaRead:  0,
      olaWrite: 0,

      // Back end fractional read accumulator
      olaFrac: 0,

      // OLA timing: counts down consumed samples until next OLA write
      olaDue: 0,

      // Pipeline state
      factor:  1,
      hopS:    this.hop,
      pipeIdx: 0,
      active:  false,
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


  process(inputs, outputs, ctx) {
    if (!this.dbg) this.dbg = {armed: false, delay: 0, blocks: 0, log: []}

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const voice     = this.voices[vo][ch]
        const inputBuf  = inputs.audio[vo][ch]
        const outputBuf = outputs.audio[vo][ch]

        // Per-block pitch
        const factor    = Math.pow(2, inputs.pitch[vo][0] / 12)
        const frontFact = factor > 1
          ? Math.max(1, Math.round(Math.sqrt(factor)))
          : 1
        const backFact = factor / frontFact

        // Debug: detect non-silent input, then wait 150 blocks (~400ms)
        if (false && !this.dbg.armed && ch === 0) {
          if (this.dbg.delay > 0) {
            if (--this.dbg.delay <= 0) this.dbg.armed = true
          } else {
            for (let s = 0; s < _BLOCK_; s++) {
              if (Math.abs(inputBuf[s]) > 0.01) {
                this.dbg.delay = 150
                break
              }
            }
          }
        }

        // ---- 1. FRONT END: accumulate raw input ----
        const rawBuf = voice.rawBuf
        let   rawLen = voice.rawLen

        for (let s = 0; s < _BLOCK_; s++)
          rawBuf[rawLen++] = inputBuf[s]

        voice.rawLen = rawLen

        // ---- 2. FRONT END: trigger frame if ready ----
        const needed = (voice.anaFill < this.size)
          ? (this.size - voice.anaFill) * frontFact  // Initial fill: need remaining decimated samples
          : this.hop * frontFact                      // Steady state: just one hop
        let triggered = false

        if (voice.rawLen >= needed && !voice.active) {
          triggered = true
          const hopRaw = this.hop * frontFact
          let consume  = hopRaw

          if (voice.rawLen - consume > _BLOCK_)
            consume = voice.rawLen - _BLOCK_

          this.resample(
            rawBuf, 0, consume,
            voice.anaBuf, this.size - this.hop, this.hop)

          const remain = voice.rawLen - consume
          if (remain > 0) rawBuf.copyWithin(0, consume, voice.rawLen)
          voice.rawLen = remain

          if (voice.anaFill < this.size)
            voice.anaFill = Math.min(voice.anaFill + this.hop, this.size)

          if (voice.anaFill >= this.size) {
            voice.factor  = factor
            voice.hopS    = Math.round(this.hop * factor)
            voice.active  = true
            voice.pipeIdx = 0
          }
        }

        // ---- 3. PIPELINE: spread work across blocks ----
        let pipeDone = false

        if (voice.active) {
          const end = Math.min(
            voice.pipeIdx + this.stagesPerFrame, this.pipelineLen)

          for (let stage = voice.pipeIdx; stage < end; stage++)
            this.pipeline[stage](voice)

          voice.pipeIdx = end

          if (voice.pipeIdx >= this.pipelineLen) {
            voice.lastFrame.set(voice.fft.real)
            voice.frameReady = true
            voice.active     = false
            pipeDone = true
          }
        }

        // ---- 4. BACK END: produce output block ----
        const olaReadBefore  = voice.olaRead
        const olaWriteBefore = voice.olaWrite
        this.readOutput(voice, backFact, outputBuf)

        // Debug logging (ch 0 only)
        if (this.dbg.armed && ch === 0) {
          let inPeak = 0, outPeak = 0
          for (let s = 0; s < _BLOCK_; s++) {
            inPeak  = Math.max(inPeak, Math.abs(inputBuf[s]))
            outPeak = Math.max(outPeak, Math.abs(outputBuf[s]))
          }

          let avail = voice.olaWrite - voice.olaRead
          if (avail < 0) avail += voice.olaLen

          this.dbg.log.push(
            `b=${String(this.dbg.blocks).padStart(3)} ` +
            `f=${factor.toFixed(2)} ` +
            `raw=${String(voice.rawLen).padStart(5)} ` +
            `fill=${voice.anaFill} ` +
            `trig=${triggered ? 'Y' : ' '} ` +
            `pipe=${voice.active ? String(voice.pipeIdx).padStart(2) : (pipeDone ? 'DN' : '  ')} ` +
            `fRdy=${voice.frameReady ? 'Y' : ' '} ` +
            `olaR=${String(olaReadBefore).padStart(6)}->${String(voice.olaRead).padStart(6)} ` +
            `olaW=${String(olaWriteBefore).padStart(6)}->${String(voice.olaWrite).padStart(6)} ` +
            `due=${String(Math.round(voice.olaDue)).padStart(5)} ` +
            `hopS=${String(voice.hopS).padStart(5)} ` +
            `in=${inPeak.toFixed(3)} ` +
            `out=${outPeak.toFixed(3)}`
          )

          this.dbg.blocks++

          if (this.dbg.blocks >= 80) {
            for (const line of this.dbg.log) console.log(line)
            throw new Error('Debug capture complete')
          }
        }
      }
    }
  }


  buildPipeline() {
    const stages = Math.log2(this.size)
    this.pipeline = []

    // Forward FFT: pre-process (window + bit-reverse) and slide anaBuf
    this.pipeline.push(voice => this.analyze(voice))

    // Forward butterfly stages
    for (let s = 0; s < stages; s++)
      this.pipeline.push(voice => voice.fft.bflyStage(s, false))

    // Phase vocoder: analyse phases, modify for time-stretch, reconstruct
    this.pipeline.push(voice => this.phaseVocoder(voice))

    // Inverse FFT: bit-reverse permutation
    this.pipeline.push(voice => voice.fft.ifftPre())

    // Inverse butterfly stages
    for (let s = 0; s < stages; s++)
      this.pipeline.push(voice => voice.fft.bflyStage(s, true))

    // Inverse FFT: normalize
    this.pipeline.push(voice => voice.fft.ifftPost())

    // No overlapAdd stage — OLA is demand-driven from readOutput

    this.pipelineLen    = this.pipeline.length
    this.stagesPerFrame = Math.ceil(this.pipelineLen / (this.hop / _BLOCK_))
  }


  /**
   * Pipeline stage: window input and bit-reverse for forward FFT,
   * then slide the analysis window for the next frame.
   */
  analyze(voice) {
    voice.fft.fftPre(voice.anaBuf)
    voice.anaBuf.copyWithin(0, this.hop)
  }


  /**
   * Pipeline stage: phase vocoder — time stretch with phase locking.
   *
   * 1. Extract magnitude and phase from forward FFT
   * 2. Compute standard phase advance for all bins into tempPhase
   * 3. Find spectral peaks in magnitude
   * 4. For peaks: use standard phase advance
   * 5. For non-peaks: inherit nearest peak's phase, offset by
   *    the analysis phase difference (phase locking)
   * 6. Reconstruct complex spectrum with original magnitudes
   */
  phaseVocoder(voice) {
    const engine = voice.fft
    const size   = this.size
    const hop    = this.hop
    const expect = this.expect
    const hopS   = voice.hopS
    const half   = size >> 1

    const mag       = voice.magBuf
    const tempPhase = voice.tempPhase
    const peaks     = voice.peakBuf

    // Pass 1: extract magnitude and phase, compute standard phase advance
    for (let i = 0; i <= half; i++) {
      const real  = engine.real[i]
      const imag  = engine.imag[i]
      mag[i]      = Math.sqrt(real * real + imag * imag)
      const phase = Math.atan2(imag, real)

      // Phase deviation from expected, wrapped to [-π, π]
      let delta = phase - voice.prevPhase[i]
      voice.prevPhase[i] = phase
      delta -= i * expect
      delta -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      // Instantaneous frequency as fractional bin offset
      const phaseErr = delta / expect

      // Standard phase advance for this bin
      tempPhase[i] = voice.cumPhase[i] + hopS * (i + phaseErr) * expect / hop
    }

    // Pass 2: find spectral peaks
    let peakCount = 0

    for (let i = 1; i < half; i++) {
      if (mag[i] >= mag[i - 1] && mag[i] >= mag[i + 1])
        peaks[peakCount++] = i
    }

    // Pass 3: phase locking — propagate peak phases to surrounding bins
    if (peakCount > 0) {
      let peakIdx = 0

      for (let i = 0; i <= half; i++) {
        // Find nearest peak
        while (peakIdx < peakCount - 1 &&
               Math.abs(i - peaks[peakIdx + 1]) < Math.abs(i - peaks[peakIdx]))
          peakIdx++

        const peak = peaks[peakIdx]

        if (i === peak) {
          // Peak bin: use its own standard phase advance
          voice.cumPhase[i] = tempPhase[i]
        } else {
          // Non-peak: inherit peak's phase, offset by analysis phase difference
          // This preserves the inter-bin phase relationship from the analysis
          voice.cumPhase[i] = tempPhase[peak] +
            (voice.prevPhase[i] - voice.prevPhase[peak])
        }
      }
    } else {
      // No peaks found: use standard advance for all bins
      for (let i = 0; i <= half; i++)
        voice.cumPhase[i] = tempPhase[i]
    }

    // Pass 4: reconstruct complex spectrum
    for (let i = 0; i <= half; i++) {
      // Reset stale bins
      if (mag[i] < 1e-8) voice.cumPhase[i] = 0

      engine.real[i] = mag[i] * Math.cos(voice.cumPhase[i])
      engine.imag[i] = mag[i] * Math.sin(voice.cumPhase[i])

      // Conjugate symmetry for real-valued output
      if (i > 0 && i < half) {
        engine.real[size - i] =  engine.real[i]
        engine.imag[size - i] = -engine.imag[i]
      }
    }
  }


  /**
   * OLA lastFrame into the circular synthesis buffer at olaWrite.
   * When hopS > size, repeats the windowed frame at hop spacing to fill.
   * Advances olaWrite by hopS.
   */
  overlapAdd(voice) {
    const frame  = voice.lastFrame
    const window = voice.fft.win
    const olaBuf = voice.olaBuf
    const olaLen = voice.olaLen
    const size   = this.size
    const hop    = this.hop
    const hopS   = voice.hopS
    const scale  = this.olaScale

    const reps = Math.max(1, Math.ceil(hopS / size))

    for (let rep = 0; rep < reps; rep++) {
      const base = (voice.olaWrite + rep * hop) % olaLen

      for (let i = 0; i < size; i++) {
        const writeIdx = (base + i) % olaLen
        olaBuf[writeIdx] += frame[i] * window[i] * scale
      }
    }

    voice.olaWrite = (voice.olaWrite + hopS) % olaLen
  }


  /**
   * Resample srcLen samples from src[srcOff..] into dstLen samples at
   * dst[dstOff..]. Linear interpolation, no allocation.
   */
  resample(src, srcOff, srcLen, dst, dstOff, dstLen) {
    if (srcLen <= 1 || dstLen <= 1) {
      dst[dstOff] = src[srcOff]
      return
    }

    const step = (srcLen - 1) / (dstLen - 1)

    for (let i = 0; i < dstLen; i++) {
      const pos   = i * step
      const index = pos | 0
      const frac  = pos - index
      const samp0 = src[srcOff + index]
      const samp1 = index + 1 < srcLen ? src[srcOff + index + 1] : samp0
      dst[dstOff + i] = samp0 + frac * (samp1 - samp0)
    }
  }


  /**
   * Read one output block from the OLA buffer with back-end resampling.
   * OLA writes happen at exact hopS intervals based on consumption tracking.
   *
   * backFact > 1: decimate (upshift)
   * backFact < 1: interpolate (downshift)
   * backFact = 1: direct read
   */
  readOutput(voice, backFact, outputBuf) {
    const olaBuf = voice.olaBuf
    const olaLen = voice.olaLen

    // New frame arrived — OLA it into the synthesis buffer
    if (voice.frameReady) {
      this.overlapAdd(voice)
      voice.frameReady = false
    }

    // Check available data
    let avail = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += olaLen

    if (avail < _BLOCK_ * backFact + 2) {
      // Not enough data yet (startup) — output silence
      outputBuf.fill(0)
      return
    }

    // Read with interpolation and clear consumed samples
    let frac    = voice.olaFrac
    let readPos = voice.olaRead

    for (let s = 0; s < _BLOCK_; s++) {
      const index = frac | 0
      const blend = frac - index
      const pos0  = (readPos + index) % olaLen
      const pos1  = (pos0 + 1) % olaLen
      outputBuf[s] = olaBuf[pos0] + blend * (olaBuf[pos1] - olaBuf[pos0])

      // Advance by backFact and clear consumed integer samples
      const nextFrac  = frac + backFact
      const nextIndex = nextFrac | 0
      const advance   = nextIndex - index

      for (let c = 0; c < advance; c++) {
        const clearIdx = (readPos + index + c) % olaLen
        olaBuf[clearIdx] = 0
      }

      frac    = nextFrac - nextIndex
      readPos = (readPos + advance) % olaLen
    }

    voice.olaFrac = frac
    voice.olaRead = readPos
  }
}
