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
 * Stretcher:  Phase vocoder time-stretches by factor. hopS = hop * factor.
 *             Only modifies phases, never magnitudes. When hopS > size,
 *             repeats the OLA frame at hop spacing to fill the gap.
 *
 * Back end:   Reads from OLA buffer at backFact rate to produce output at
 *             native sample rate. Decimates for upshift, interpolates for
 *             downshift.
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
    // OLA buffer: hopS_max + size for overlap. At factor=32, hopS=32768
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

      // OLA synthesis buffer (circular)
      olaBuf:  new Float32Array(olaLen),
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
        const voice    = this.voices[vo][ch]
        const inputBuf = inputs.audio[vo][ch]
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
        const needed = this.size * frontFact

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

          if (voice.pipeIdx >= this.pipelineLen)
            voice.active = false
        }

        // ---- 4. BACK END: produce output block ----
        this.readOutput(voice, backFact, outputBuf)
      }
    }
  }


  buildPipeline() {
    const stages = Math.log2(this.size)
    this.pipeline = []

    // Forward FFT: pre-process (window + bit-reverse)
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

    // Overlap-add into synthesis buffer
    this.pipeline.push(voice => this.overlapAdd(voice))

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
   * Pipeline stage: phase vocoder — time stretch only.
   * Analyses phases from forward FFT, modifies phase accumulation
   * rate based on hopS, reconstructs complex spectrum with original
   * magnitudes and new phases.
   */
  phaseVocoder(voice) {
    const engine = voice.fft
    const size   = this.size
    const hop    = this.hop
    const expect = this.expect
    const hopS   = voice.hopS
    const half   = size >> 1

    for (let i = 0; i <= half; i++) {
      const real  = engine.real[i]
      const imag  = engine.imag[i]
      const mag   = Math.sqrt(real * real + imag * imag)
      const phase = Math.atan2(imag, real)

      // Phase deviation from expected advance, wrapped to [-π, π]
      let delta = phase - voice.prevPhase[i]
      voice.prevPhase[i] = phase
      delta -= i * expect
      delta -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      // Instantaneous frequency as fractional bin offset
      const phaseErr = delta / expect

      // Accumulate phase at synthesis hop rate
      // This IS the time-stretch: phases advance as if hop were hopS
      voice.cumPhase[i] += hopS * (i + phaseErr) * expect / hop

      // Reset stale bins to prevent phase drift on silence
      if (mag < 1e-8) voice.cumPhase[i] = 0

      // Reconstruct: original magnitude, modified phase
      engine.real[i] = mag * Math.cos(voice.cumPhase[i])
      engine.imag[i] = mag * Math.sin(voice.cumPhase[i])

      // Conjugate symmetry for real-valued output
      if (i > 0 && i < half) {
        engine.real[size - i] =  engine.real[i]
        engine.imag[size - i] = -engine.imag[i]
      }
    }
  }


  /**
   * Pipeline stage: OLA the IFFT result into the circular synthesis buffer.
   * When hopS > size, repeats the windowed frame at hop spacing to fill.
   */
  overlapAdd(voice) {
    const source = voice.fft.real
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
        olaBuf[writeIdx] += source[i] * window[i] * scale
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
      const pos  = i * step
      const index = pos | 0
      const frac  = pos - index
      const samp0 = src[srcOff + index]
      const samp1 = index + 1 < srcLen ? src[srcOff + index + 1] : samp0
      dst[dstOff + i] = samp0 + frac * (samp1 - samp0)
    }
  }


  /**
   * Read one output block from the OLA buffer with back-end resampling.
   * backFact > 1: decimate (upshift). backFact < 1: interpolate (downshift).
   * backFact = 1: direct read.
   */
  readOutput(voice, backFact, outputBuf) {
    const olaBuf = voice.olaBuf
    const olaLen = voice.olaLen

    // Available OLA samples (circular distance)
    let avail = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += olaLen

    // Need backFact * BLOCK samples + margin for interpolation
    if (avail < _BLOCK_ * backFact + 2) {
      outputBuf.fill(0)
      return
    }

    let frac    = voice.olaFrac
    let readPos = voice.olaRead

    for (let s = 0; s < _BLOCK_; s++) {
      // Interpolated read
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
