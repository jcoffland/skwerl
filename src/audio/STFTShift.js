import FFT                from '../algo/FFT.js'
import FastResample       from '../algo/FastResample.js'
import CircularBuffer     from '../algo/CircularBuffer.js'
import {fastSin, fastCos, fastSqrt, fastATan2} from '../algo/util.js'


/**
 * STFT Phase Vocoder Pitch Shifter
 *
 * Architecture: front-end decimation → time stretch → back-end resampling
 * Work is spread across blocks via a pipeline to reduce CPU spikes.
 */
export default class PitchShifter {
  constructor(ctx) {
    const size     = 2048
    const hop      = size / 8
    this.size      = size
    this.hop       = hop
    this.expect    = 2 * Math.PI * hop / size
    this.olaLen    = size * 16
    this.olaMask   = this.olaLen - 1
    this.resamp    = new FastResample(size * 2)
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
    const size   = this.size
    const bins   = size / 2 + 1

    return {
      fft:       new FFT(size, this.hop),

      rawBuf:    new CircularBuffer(size * 2),
      anaBuf:    new Float32Array(size),
      anaFill:   0,

      prevPhase: new Float32Array(bins),
      cumPhase:  new Float32Array(bins),
      magBuf:    new Float32Array(bins),
      tempPhase: new Float32Array(bins),
      peakBuf:   new Int32Array(bins),

      olaBuf:    new Float32Array(this.olaLen),
      winAccum:  new Float32Array(this.olaLen),
      olaRead:   0,
      olaWrite:  0,

      factor:    1,
      hopS:      this.hop,
      decHop:    this.hop,
      expect:    this.expect,
      pipeIdx:   0,
      active:    false,
      backFact:  0,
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


  overlapAdd(voice, frame) {
    const window   = voice.fft.win
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum
    const mask     = this.olaMask
    const size     = this.size
    const base     = voice.olaWrite

    for (let i = 0; i < size; i++) {
      const idx      = (base + i) & mask
      const win      = window[i]
      olaBuf[idx]   += frame[i] * win
      winAccum[idx] += win * win
    }

    voice.olaWrite = (voice.olaWrite + voice.hopS) % this.olaLen
  }


  resample(src, srcOff, srcLen, dst, dstOff, dstLen) {
    const mask = this.resamp.mask
    const step = srcLen / dstLen

    for (let i = 0; i < dstLen; i++) {
      const samp = this.resamp.cubic(src, srcOff + i * step)
      dst[(dstOff + i) & mask] = samp
    }
  }


  frontend(voice, pitch, input) {
    // Compute front and back resampling factors
    const factor    = Math.pow(2, pitch / 12)
    const frontFact = 1 < factor ? fastSqrt(factor) : 1
    const backFact  = factor / frontFact

    // Accumulate raw input
    voice.rawBuf.write(input, _BLOCK_)
    const rawFill = voice.rawBuf.fill

    // Trigger frame if ready
    const decHop     = this.hop / frontFact
    const decSamples = Math.round(decHop)

    if (this.hop < rawFill && !voice.active) {
      // If there's more than one block of data, catch up
      const maxFill = this.hop + _BLOCK_
      const consume = maxFill < rawFill ? rawFill : this.hop

      this.resample(voice.rawBuf.buf, voice.rawBuf.rptr, consume,
        voice.anaBuf, this.size - decSamples, decSamples)

      voice.rawBuf.consume(consume)

      voice.anaFill = Math.min(voice.anaFill + decSamples, this.size)

      if (this.size <= voice.anaFill) {
        voice.factor   = factor
        voice.hopS     = this.hop * backFact
        voice.decHop   = decHop
        voice.expect   = 2 * Math.PI * decHop / this.size
        voice.active   = true
        voice.pipeIdx  = 0
        voice.backFact = backFact

      } else voice.anaBuf.copyWithin(0, decSamples)
    }
  }


  backend(voice, output) {
    const backFact = voice.backFact
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum
    const mask     = this.olaMask

    const needed = backFact * _BLOCK_
    let avail    = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += this.olaLen
    if (avail < needed + 2) return output.fill(0)

    // Resample
    let readPos = voice.olaRead
    for (let s = 0; s < _BLOCK_; s++) {
      const pos  = readPos + backFact * s
      const w    = this.olaResamp.linear(winAccum, pos)
      const samp = this.olaResamp.linear(olaBuf,   pos)
      output[s]  = samp / (1e-8 < w ? w : 1)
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


  runPipeline(voice) {
    if (!voice.active) return

    const end = Math.min(voice.pipeIdx + this.stagesPerFrame, this.pipelineLen)

    for (let stage = voice.pipeIdx; stage < end; stage++)
      this.pipeline[stage](voice)

    voice.pipeIdx = end

    if (this.pipelineLen <= voice.pipeIdx) {
      voice.active = false
      this.overlapAdd(voice, voice.fft.real)
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const voice = this.voices[vo][ch]

        this.frontend(voice, inputs.pitch[vo][0], inputs.audio[vo][ch])
        this.runPipeline(voice)
        this.backend(voice, outputs.audio[vo][ch])
      }
    }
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

    // Pass 1: Extract magnitude and phase from FFT output. Compute the
    // expected phase advance for each bin then find the instantaneous
    // frequency error and accumulate phase.
    for (let i = 0; i <= half; i++) {
      const real  = engine.real[i]
      const imag  = engine.imag[i]
      const phase = Math.atan2(imag, real)
      mag[i]      = fastSqrt(real * real + imag * imag)

      let delta = phase - voice.prevPhase[i]
      voice.prevPhase[i] = phase
      delta -= i * expect
      delta -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI

      const phaseErr = delta / expect
      tempPhase[i] = voice.cumPhase[i] + hopS * (i + phaseErr) * phaseStep
    }

    // Pass 2: Find spectral peaks — local maxima in the magnitude spectrum.
    let peakCount = 0

    for (let i = 1; i < half; i++)
      if (mag[i - 1] <= mag[i] && mag[i + 1] <= mag[i])
        peaks[peakCount++] = i

    // Pass 3: Phase locking. Peak bins use their own computed phase advance.
    // Non-peak bins inherit the nearest peak's phase, offset by the analysis
    // phase difference between the bin and its peak. This preserves the
    // inter-bin phase relationships from the original signal.
    if (peakCount) {
      let peakIdx = 0

      for (let i = 0; i <= half; i++) {
        while (peakIdx < peakCount - 1) {
          const peakA = peaks[peakIdx]
          const peakB = peaks[peakIdx + 1]
          if (Math.abs(i - peakA) <= Math.abs(i - peakB)) break
          peakIdx++
        }

        const peak = peaks[peakIdx]

        if (i === peak) voice.cumPhase[i] = tempPhase[i]
        else voice.cumPhase[i] = tempPhase[peak] +
          (voice.prevPhase[i] - voice.prevPhase[peak])
      }

    } else
      for (let i = 0; i <= half; i++)
        voice.cumPhase[i] = tempPhase[i]

    // Pass 4: Reconstruct the complex spectrum from magnitude and locked
    // phase. Reset phase accumulators for silent bins to prevent drift.
    // Mirror conjugate symmetry for real-valued IFFT output.
    for (let i = 0; i <= half; i++) {
      if (mag[i] < 1e-8) voice.cumPhase[i] = 0

      engine.real[i] = mag[i] * fastCos(voice.cumPhase[i])
      engine.imag[i] = mag[i] * fastSin(voice.cumPhase[i])

      if (i && i < half) {
        engine.real[size - i] =  engine.real[i]
        engine.imag[size - i] = -engine.imag[i]
      }
    }
  }


  buildPipeline() {
    const stages  = Math.log2(this.size)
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
}
