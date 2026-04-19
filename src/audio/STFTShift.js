import FFT from '../algo/FFT.js'
import FastResample from '../algo/FastResample.js'
import {fastSin, fastCos} from '../algo/util.js'


/**
 * STFT Phase Vocoder Pitch Shifter
 *
 * Architecture: front-end decimation → time stretch → back-end resampling
 *
 * frontFact = sqrt(factor) for upshift.
 * backFact  = factor / frontFact.
 * hopS      = HOP * backFact.
 *
 * Work is spread across blocks via a pipeline to avoid CPU spikes.
 */

export default class PitchShifter {
  constructor(ctx) {
    const size     = 4096
    const hop      = size / 8
    const bins     = size / 2 + 1

    this.size      = size
    this.hop       = hop
    this.bins      = bins
    this.rate      = ctx.rate
    this.expect    = 2 * Math.PI * hop / size
    this.olaScale  = 2.0 / 3.0
    this.olaLen    = size * 16
    this.olaMask   = this.olaLen - 1
    this.resamp    = new FastResample(size)
    this.olaResamp = new FastResample(this.olaLen)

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

    return {
      fft: new FFT(size, this.hop),

      rawBuf:    new Float32Array(maxRaw),
      rawLen:    0,
      anaBuf:    new Float32Array(size),
      anaFill:   0,

      prevPhase: new Float32Array(bins),
      cumPhase:  new Float32Array(bins),
      magBuf:    new Float32Array(bins),
      tempPhase: new Float32Array(bins),
      peakBuf:   new Int32Array(bins),

      lastFrame:  new Float32Array(size),

      olaBuf:   new Float32Array(this.olaLen),
      winAccum: new Float32Array(this.olaLen),
      olaRead:  0,
      olaFrac:  0,
      olaWrite: 0,
      olaMask:  this.olaLen - 1,

      factor:   1,
      hopS:     this.hop,
      decHop:   this.hop,
      decFrac:  0,
      decSlide: this.hop,  // Integer slide amount for current frame
      expect:   this.expect,
      pipeIdx:  0,
      active:   false,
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

        const factor    = Math.pow(2, inputs.pitch[vo][0] / 12)
        const frontFact = factor > 1 ? Math.sqrt(factor) : 1
        const backFact  = factor / frontFact
        const decHop    = this.hop / frontFact

        // ---- 1. FRONT END: accumulate raw input ----
        const rawBuf = voice.rawBuf
        let   rawLen = voice.rawLen

        for (let s = 0; s < _BLOCK_; s++)
          rawBuf[rawLen++] = inputBuf[s]

        voice.rawLen = rawLen

        // ---- 2. FRONT END: trigger frame if ready ----
        const decSamples = Math.round(decHop)

        if (voice.rawLen > this.hop && !voice.active) {
          let consume = this.hop

          if (voice.rawLen - consume > _BLOCK_)
            consume = voice.rawLen - _BLOCK_

          this.resample(
            rawBuf, 0, consume,
            voice.anaBuf, this.size - decSamples, decSamples)

          const remain = voice.rawLen - consume
          if (remain > 0) rawBuf.copyWithin(0, consume, voice.rawLen)
          voice.rawLen = remain

          voice.anaFill = Math.min(voice.anaFill + decSamples, this.size)

          if (voice.anaFill >= this.size) {
            voice.factor  = factor
            voice.hopS    = this.hop * backFact
            voice.decHop  = decHop
            voice.expect  = 2 * Math.PI * decHop / this.size
            voice.active  = true
            voice.pipeIdx = 0
          } else {
            voice.anaBuf.copyWithin(0, decSamples)
          }
        }

        // ---- 3. PIPELINE: spread work across blocks ----
        if (voice.active) {
          const end = Math.min(
            voice.pipeIdx + this.stagesPerFrame, this.pipelineLen)

          for (let stage = voice.pipeIdx; stage < end; stage++)
            this.pipeline[stage](voice)

          voice.pipeIdx = end

          if (this.pipelineLen <= voice.pipeIdx) {
            voice.lastFrame.set(voice.fft.real)
            voice.active = false
            this.overlapAdd(voice)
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


  analyze(voice) {
    voice.fft.fftPre(voice.anaBuf)
    voice.anaBuf.copyWithin(0, Math.round(voice.decHop))
  }


  phaseVocoder(voice) {
    const engine    = voice.fft
    const size      = this.size
    const expect    = voice.expect
    const hopS      = voice.hopS
    const half      = size >> 1
    const phaseStep = expect / voice.decHop

    const mag       = voice.magBuf
    const tempPhase = voice.tempPhase
    const peaks     = voice.peakBuf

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
      tempPhase[i] = voice.cumPhase[i] + hopS * (i + phaseErr) * phaseStep
    }

    let peakCount = 0

    for (let i = 1; i < half; i++) {
      if (mag[i] >= mag[i - 1] && mag[i] >= mag[i + 1])
        peaks[peakCount++] = i
    }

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

    for (let i = 0; i <= half; i++) {
      if (mag[i] < 1e-8) voice.cumPhase[i] = 0

      engine.real[i] = mag[i] * fastCos(voice.cumPhase[i])
      engine.imag[i] = mag[i] * fastSin(voice.cumPhase[i])

      if (i > 0 && i < half) {
        engine.real[size - i] =  engine.real[i]
        engine.imag[size - i] = -engine.imag[i]
      }
    }
  }


  overlapAdd(voice) {
    const frame    = voice.lastFrame
    const window   = voice.fft.win
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum
    const mask     = this.olaMask
    const size     = this.size
    const base     = voice.olaWrite

    for (let i = 0; i < size; i++) {
      const idx = (base + i) & mask
      const win = window[i]
      olaBuf[idx]   += frame[i] * win
      winAccum[idx] += win * win
    }

    voice.olaWrite = (voice.olaWrite + voice.hopS) % this.olaLen
  }


  resample(src, srcOff, srcLen, dst, dstOff, dstLen) {
    const step = srcLen / dstLen

    for (let i = 0; i < dstLen; i++)
      dst[dstOff + i] = this.resamp.cubic(src, srcOff + i * step)
  }


  readOutput(voice, backFact, outputBuf) {
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum
    const mask     = this.olaMask

    const needed = backFact * _BLOCK_
    let avail = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += this.olaLen
    if (avail < needed + 2) return outputBuf.fill(0)

    // Resample
    let readPos = voice.olaRead
    for (let s = 0; s < _BLOCK_; s++) {
      const pos    = readPos + backFact * s
      const w      = this.olaResamp.linear(winAccum, pos)
      outputBuf[s] = this.olaResamp.linear(olaBuf,   pos) / (1e-8 < w ? w : 1)
    }

    // Zero consumed olaBuf and winAccum
    for (let i = 0; i < needed | 0; i++) {
      const idx = (readPos + i) & mask
      olaBuf[idx] = winAccum[idx] = 0
    }

    // Update read offset
    voice.olaRead += needed
    if (this.olaLen <= voice.olaRead) voice.olaRead -= this.olaLen
  }
}
