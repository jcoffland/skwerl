import FFT from '../algo/FFT.js'


/**
 * STFT Phase Vocoder Pitch Shifter
 *
 * Architecture: front-end decimation → time stretch → back-end resampling
 *
 * Front end:  Decimates input by frontFact. Each trigger consumes HOP raw
 *             samples, producing HOP/frontFact decimated samples that slide
 *             into the analysis window. Triggers every 8 blocks always.
 *
 * Phase vocoder: Sees analysis hop of HOP (real time). Stretches by
 *             backFact, producing hopS = HOP * backFact synthesis hop.
 *
 * Back end:   Reads from OLA buffer at backFact rate (decimates for upshift,
 *             interpolates for downshift). winAccum normalization handles
 *             any overlap ratio.
 *
 * frontFact = round(sqrt(factor)) for upshift (hybrid split).
 * backFact  = factor / frontFact.
 * hopS      = HOP * backFact (universal formula).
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

    const maxRaw = size * 8 + _BLOCK_
    const olaLen = size * 16

    return {
      fft: new FFT(size, this.hop),

      // Front end
      rawBuf:  new Float32Array(maxRaw),
      rawLen:  0,
      anaBuf:  new Float32Array(size),
      anaFill: 0,

      // Phase vocoder
      prevPhase: new Float32Array(bins),
      cumPhase:  new Float32Array(bins),
      magBuf:    new Float32Array(bins),
      tempPhase: new Float32Array(bins),
      peakBuf:   new Int32Array(bins),

      // Completed IFFT frame
      lastFrame:  new Float32Array(size),
      frameReady: false,

      // OLA synthesis (circular)
      olaBuf:   new Float32Array(olaLen),
      winAccum: new Float32Array(olaLen),
      olaLen,
      olaRead:  0,
      olaWrite: 0,
      olaFrac:  0,

      // Per-frame state
      factor:    1,
      hopS:      this.hop,
      decHop:    this.hop,  // Decimated analysis hop = HOP / frontFact
      pipeIdx:   0,
      active:    false,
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
        const backFact  = factor / frontFact
        const decHop    = Math.round(this.hop / frontFact)

        // ---- 1. FRONT END: accumulate raw input ----
        const rawBuf = voice.rawBuf
        let   rawLen = voice.rawLen

        for (let s = 0; s < _BLOCK_; s++)
          rawBuf[rawLen++] = inputBuf[s]

        voice.rawLen = rawLen

        // ---- 2. FRONT END: trigger frame if ready ----
        // We need HOP raw samples per trigger (always 8 blocks).
        // Initial fill: need enough to fill remaining analysis window.
        // The analysis window needs SIZE decimated samples.
        // Each trigger adds decHop decimated samples.
        // So initial fill needs (SIZE - anaFill) / decHop triggers,
        // but we just check raw samples needed for the remaining decimated fill.
        const decRemaining = this.size - voice.anaFill
        const needed = (voice.anaFill < this.size)
          ? Math.ceil(decRemaining * frontFact)  // Raw samples for remaining fill
          : this.hop                              // Steady state: HOP raw samples

        if (voice.rawLen > needed && !voice.active) {
          // Consume HOP raw samples (or remaining for initial fill)
          const rawConsume = (voice.anaFill < this.size)
            ? Math.min(voice.rawLen, Math.ceil(decRemaining * frontFact))
            : this.hop
          const decSamples = (voice.anaFill < this.size)
            ? decRemaining
            : decHop

          // Clamp excess: if more than HOP + BLOCK raw, downsample extra
          let consume = rawConsume
          if (voice.anaFill >= this.size && voice.rawLen - consume > _BLOCK_)
            consume = voice.rawLen - _BLOCK_

          // Downsample consume raw samples → decSamples decimated samples
          // into the tail of the analysis window
          this.resample(
            rawBuf, 0, consume,
            voice.anaBuf, this.size - decSamples, decSamples)

          // Shift raw buffer
          const remain = voice.rawLen - consume
          if (remain > 0) rawBuf.copyWithin(0, consume, voice.rawLen)
          voice.rawLen = remain

          // Track analysis fill
          if (voice.anaFill < this.size)
            voice.anaFill = this.size  // Filled completely on first trigger

          // Launch pipeline
          voice.factor  = factor
          voice.hopS    = Math.round(this.hop * backFact)
          voice.decHop  = decHop
          voice.active  = true
          voice.pipeIdx = 0
        }

        // ---- 3. PIPELINE: spread work across blocks ----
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

    this.pipeline.push(voice => this.analyze(voice))

    for (let s = 0; s < stages; s++)
      this.pipeline.push(voice => voice.fft.bflyStage(s, false))

    this.pipeline.push(voice => this.phaseVocoder(voice))

    this.pipeline.push(voice => voice.fft.ifftPre())

    for (let s = 0; s < stages; s++)
      this.pipeline.push(voice => voice.fft.bflyStage(s, true))

    this.pipeline.push(voice => voice.fft.ifftPost())

    this.pipelineLen    = this.pipeline.length
    this.stagesPerFrame = Math.ceil(this.pipelineLen / (this.hop / _BLOCK_))
  }


  /**
   * Pipeline stage: window input, bit-reverse for forward FFT,
   * then slide the analysis window by decHop (decimated hop).
   */
  analyze(voice) {
    voice.fft.fftPre(voice.anaBuf)
    voice.anaBuf.copyWithin(0, voice.decHop)
  }


  /**
   * Pipeline stage: phase vocoder with phase locking.
   * Analysis hop is always HOP (real time). Synthesis hop is hopS.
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

      let delta = phase - voice.prevPhase[i]
      voice.prevPhase[i] = phase
      delta -= i * expect
      delta -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      const phaseErr = delta / expect

      // Phase advance: hopS worth of synthesis time
      tempPhase[i] = voice.cumPhase[i] + hopS * (i + phaseErr) * expect / hop
    }

    // Pass 2: find spectral peaks
    let peakCount = 0

    for (let i = 1; i < half; i++) {
      if (mag[i] >= mag[i - 1] && mag[i] >= mag[i + 1])
        peaks[peakCount++] = i
    }

    // Pass 3: phase locking
    if (peakCount > 0) {
      let peakIdx = 0

      for (let i = 0; i <= half; i++) {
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

    // Pass 4: reconstruct
    for (let i = 0; i <= half; i++) {
      if (mag[i] < 1e-8) voice.cumPhase[i] = 0

      engine.real[i] = mag[i] * Math.cos(voice.cumPhase[i])
      engine.imag[i] = mag[i] * Math.sin(voice.cumPhase[i])

      if (i > 0 && i < half) {
        engine.real[size - i] =  engine.real[i]
        engine.imag[size - i] = -engine.imag[i]
      }
    }
  }


  /**
   * OLA lastFrame into synthesis buffer. Advances olaWrite by hopS.
   * Accumulates window sum into winAccum for normalization.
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
   * Normalizes by winAccum to handle any overlap ratio.
   */
  readOutput(voice, backFact, outputBuf) {
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum
    const olaLen   = voice.olaLen
    const needed   = _BLOCK_ * backFact + 2

    // New frame arrived — OLA it into the synthesis buffer
    if (voice.frameReady) {
      this.overlapAdd(voice)
      voice.frameReady = false
    }

    // Check available data
    let avail = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += olaLen

    if (avail < needed) {
      outputBuf.fill(0)
      return
    }

    // Read with interpolation, normalize by window accumulator, clear
    let frac    = voice.olaFrac
    let readPos = voice.olaRead

    for (let s = 0; s < _BLOCK_; s++) {
      const index = frac | 0
      const blend = frac - index
      const pos0  = (readPos + index) % olaLen
      const pos1  = (pos0 + 1) % olaLen

      const w0 = winAccum[pos0] > 1e-8 ? winAccum[pos0] : 1
      const w1 = winAccum[pos1] > 1e-8 ? winAccum[pos1] : 1
      const v0 = olaBuf[pos0] / w0
      const v1 = olaBuf[pos1] / w1
      outputBuf[s] = v0 + blend * (v1 - v0)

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
