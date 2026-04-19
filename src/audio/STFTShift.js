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
 * Back end:   Demand-driven OLA. When a new frame is ready, it's OLA'd
 *             into the circular synthesis buffer. For upshift starvation,
 *             lastFrame can be repeated to fill gaps. Reads from OLA
 *             buffer at backFact rate to produce output.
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

      // Completed IFFT frame (copied from fft.real when pipeline finishes)
      lastFrame:  new Float32Array(size),
      frameReady: false,

      // OLA synthesis buffer (circular)
      olaBuf:   new Float32Array(olaLen),
      // Window accumulator: tracks sum of synthesis windows at each position
      winAccum: new Float32Array(olaLen),
      olaLen,
      olaRead:  0,
      olaWrite: 0,

      // Back end fractional read accumulator
      olaFrac: 0,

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

        // ---- 1. FRONT END: accumulate raw input ----
        const rawBuf = voice.rawBuf
        let   rawLen = voice.rawLen

        for (let s = 0; s < _BLOCK_; s++)
          rawBuf[rawLen++] = inputBuf[s]

        voice.rawLen = rawLen

        // ---- 2. FRONT END: trigger frame if ready ----
        // Initial fill: need enough raw samples to fill remaining analysis window
        // Steady state: just one hop worth of raw samples
        const needed = (voice.anaFill < this.size)
          ? (this.size - voice.anaFill) * frontFact
          : this.hop * frontFact

        if (voice.rawLen >= needed && !voice.active) {
          // Raw samples to consume: one hop + any excess beyond BLOCK
          const hopRaw = this.hop * frontFact
          let consume  = hopRaw

          if (voice.rawLen - consume > _BLOCK_)
            consume = voice.rawLen - _BLOCK_

          // Downsample consume raw samples → exactly hop decimated samples
          // into the tail of the analysis window
          this.resample(
            rawBuf, 0, consume,
            voice.anaBuf, this.size - this.hop, this.hop)

          // Shift raw buffer — keep remainder
          const remain = voice.rawLen - consume
          if (remain > 0) rawBuf.copyWithin(0, consume, voice.rawLen)
          voice.rawLen = remain

          // Track analysis fill
          if (voice.anaFill < this.size)
            voice.anaFill = Math.min(voice.anaFill + this.hop, this.size)

          // Launch pipeline if analysis window is full
          // (anaBuf slide happens inside analyze stage, after FFT reads it)
          if (voice.anaFill >= this.size) {
            voice.factor  = factor
            voice.hopS    = Math.round(this.hop * factor)
            voice.active  = true
            voice.pipeIdx = 0
          }
        }

        // ---- 3. PIPELINE: spread work across blocks ----
        if (voice.active) {
          const end = Math.min(
            voice.pipeIdx + this.stagesPerFrame, this.pipelineLen)

          for (let stage = voice.pipeIdx; stage < end; stage++)
            this.pipeline[stage](voice)

          voice.pipeIdx = end

          if (voice.pipeIdx >= this.pipelineLen) {
            // Pipeline complete: snapshot IFFT result into lastFrame
            voice.lastFrame.set(voice.fft.real)
            voice.frameReady = true
            voice.active     = false
          }
        }

        // ---- 4. BACK END: produce output block ----
        this.readOutput(voice, backFact, outputBuf)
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
          voice.cumPhase[i] = tempPhase[i]
        } else {
          voice.cumPhase[i] = tempPhase[peak] +
            (voice.prevPhase[i] - voice.prevPhase[peak])
        }
      }
    } else {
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
   * Writes one windowed frame. Accumulates window sum into winAccum
   * for normalization. Advances olaWrite by hopS.
   */
  overlapAdd(voice) {
    const frame    = voice.lastFrame
    const window   = voice.fft.win
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum
    const olaLen   = voice.olaLen
    const size     = this.size
    const hopS     = voice.hopS
    const base     = voice.olaWrite

    for (let i = 0; i < size; i++) {
      const idx = (base + i) % olaLen
      const win = window[i]
      olaBuf[idx]   += frame[i] * win
      winAccum[idx] += win * win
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
   * OLA writes happen when frameReady is set (one per pipeline completion).
   *
   * backFact > 1: decimate (upshift)
   * backFact < 1: interpolate (downshift)
   * backFact = 1: direct read
   */
  readOutput(voice, backFact, outputBuf) {
    const olaBuf = voice.olaBuf
    const olaLen = voice.olaLen
    const needed = _BLOCK_ * backFact + 2

    // New frame arrived — OLA it into the synthesis buffer
    let olaCount = 0
    if (voice.frameReady) {
      this.overlapAdd(voice)
      voice.frameReady = false
      olaCount++
    }

    // If not enough data, repeat lastFrame at hop spacing to fill gaps
    let avail = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += olaLen
    let repeatCount = 0

    while (avail < needed) {
      this.overlapAdd(voice)
      avail = voice.olaWrite - voice.olaRead
      if (avail < 0) avail += olaLen
      repeatCount++
    }

    // Debug: log when at non-zero shift, after signal detected + delay
    if (this._dbgState === undefined) this._dbgState = {detected: false, delay: 0, count: 0}
    const dbg = this._dbgState

    if (!dbg.detected && backFact !== 1) {
      // Check for non-silent input
      for (let s = 0; s < _BLOCK_; s++) {
        if (Math.abs(voice.olaBuf[(voice.olaRead + s) % olaLen]) > 0.001) {
          dbg.detected = true
          dbg.delay = 150  // ~400ms
          break
        }
      }
    }

    if (dbg.detected && dbg.delay > 0) dbg.delay--

    if (dbg.detected && dbg.delay <= 0 && dbg.count < 40) {
      const rd = voice.olaRead
      const s0 = olaBuf[rd % olaLen]
      const s1 = olaBuf[(rd + 128) % olaLen]
      const s2 = olaBuf[(rd + 256) % olaLen]
      const s3 = olaBuf[(rd + 512) % olaLen]
      console.log(
        `rd=${rd} wr=${voice.olaWrite} avail=${avail} ` +
        `ola=${olaCount} rep=${repeatCount} hopS=${voice.hopS} ` +
        `bf=${backFact.toFixed(2)} ` +
        `buf[0]=${s0.toFixed(4)} buf[128]=${s1.toFixed(4)} ` +
        `buf[256]=${s2.toFixed(4)} buf[512]=${s3.toFixed(4)}`
      )
      dbg.count++
    }

    // Read with interpolation and clear consumed samples
    let frac    = voice.olaFrac
    let readPos = voice.olaRead
    const winAccum = voice.winAccum

    for (let s = 0; s < _BLOCK_; s++) {
      const index = frac | 0
      const blend = frac - index
      const pos0  = (readPos + index) % olaLen
      const pos1  = (pos0 + 1) % olaLen

      // Read and normalize by window accumulator
      const w0 = winAccum[pos0] > 1e-8 ? winAccum[pos0] : 1
      const w1 = winAccum[pos1] > 1e-8 ? winAccum[pos1] : 1
      const v0 = olaBuf[pos0] / w0
      const v1 = olaBuf[pos1] / w1
      outputBuf[s] = v0 + blend * (v1 - v0)

      // Advance by backFact and clear consumed integer samples
      const nextFrac  = frac + backFact
      const nextIndex = nextFrac | 0
      const advance   = nextIndex - index

      for (let c = 0; c < advance; c++) {
        const clearIdx = (readPos + index + c) % olaLen
        olaBuf[clearIdx]   = 0
        winAccum[clearIdx] = 0
      }

      frac    = nextFrac - nextIndex
      readPos = (readPos + advance) % olaLen
    }

    voice.olaFrac = frac
    voice.olaRead = readPos
  }
}
