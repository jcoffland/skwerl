import FFT                from '../algo/FFT.js'
import FastResample       from '../algo/FastResample.js'
import CircularBuffer     from '../algo/CircularBuffer.js'
import {fastSin, fastCos, fastSqrt} from '../algo/util.js'


/**
 * STFT Phase Vocoder Pitch Shifter
 *
 * Architecture: front-end decimation → time stretch → back-end resampling
 */
export default class PitchShifter {
  constructor(ctx) {
    const size     = 4096
    const hop      = size / 8
    this.size      = size
    this.hop       = hop
    this.olaLen    = size * 8
    this.olaMask   = this.olaLen - 1
    this.resamp    = new FastResample(size * 2)
    this.olaResamp = new FastResample(this.olaLen)

    this.voices = new Array(ctx.voices.length)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const channels = new Array(_CHS_)

      for (let ch = 0; ch < _CHS_; ch++)
        channels[ch] = this.createChannel()

      this.voices[vo] = channels
    }

    this.buildPipeline()
  }


  createChannel() {
    const size = this.size
    const bins = size / 2 + 1

    return {
      fft:       new FFT(size, this.hop),

      rawBuf:    new CircularBuffer(size * 2),
      anaBuf:    new Float32Array(size),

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
      expect:    0,
      backFact:  1,
      plIndex:   null,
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
    const clear    = size - voice.lastHopS - 1

    for (let i = 0; i < size; i++) {
      const idx = (base + i) & mask
      const win = window[i]

      if (clear <= i) olaBuf[idx] = winAccum[idx] = 0
      olaBuf[idx]   += frame[i] * win
      winAccum[idx] += win * win
    }

    voice.lastHopS  = voice.hopS
    voice.olaWrite += voice.hopS
    if (this.olaLen <= voice.olaWrite) voice.olaWrite -= this.olaLen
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
    if (this.hop < rawFill) {
      const decHop     = this.hop / frontFact
      const decSamples = Math.round(decHop)

      // Shift buffer
      voice.anaBuf.copyWithin(0, decSamples)

      // Resample raw buffer into analysis buffer
      this.resample(voice.rawBuf.buf, voice.rawBuf.rptr, this.hop,
        voice.anaBuf, this.size - decSamples, decSamples)

      voice.rawBuf.consume(this.hop)

      // Trigger pipeline
      voice.factor   = factor
      voice.hopS     = this.hop * backFact
      voice.decHop   = decHop
      voice.expect   = 2 * Math.PI * decHop / this.size
      voice.backFact = backFact
      voice.plIndex  = 0
    }
  }


  backend(voice, output) {
    const backFact = voice.backFact
    const olaBuf   = voice.olaBuf
    const winAccum = voice.winAccum

    const needed = backFact * _BLOCK_
    let avail    = voice.olaWrite - voice.olaRead
    if (avail < 0) avail += this.olaLen
    if (avail <= needed) return output.fill(0)

    // Resample
    let readPos = voice.olaRead
    for (let s = 0; s < _BLOCK_; s++) {
      const pos  = readPos + backFact * s
      const w    = this.olaResamp.linear(winAccum, pos)
      const samp = this.olaResamp.linear(olaBuf,   pos)
      output[s]  = samp / (1e-8 < w ? w : 1)
    }

    // Update read offset
    voice.olaRead += needed
    if (this.olaLen <= voice.olaRead) voice.olaRead -= this.olaLen
  }


  buildPipeline() {
    const pl = []

    pl.push(voice => voice.fft.fft(voice.anaBuf))
    pl.push(voice => this.phaseVocoder(voice))
    pl.push(voice => voice.fft.ifft())

    pl.push(voice => {
      this.overlapAdd(voice, voice.fft.real)
      voice.plIndex = null
    })

    this.pipeline = pl
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      for (let ch = 0; ch < _CHS_; ch++) {
        const voice = this.voices[vo][ch]

        if (!ctx.voices[vo].active) continue

        this.frontend(voice, inputs.pitch[vo][0], inputs.audio[vo][ch])
        if (voice.plIndex != null) this.pipeline[voice.plIndex++](voice)
        this.backend(voice, outputs.audio[vo][ch])
      }
  }


  phaseVocoder(voice) {
    const size      = this.size
    const half      = size >> 1
    const fft       = voice.fft
    const expect    = voice.expect
    const hopS      = voice.hopS
    const phaseStep = expect / voice.decHop
    const mag       = voice.magBuf
    const tempPhase = voice.tempPhase
    const peaks     = voice.peakBuf

    // Pass 1: Extract magnitude and phase from FFT output. Compute the
    // expected phase advance for each bin then find the instantaneous
    // frequency error and accumulate phase.
    for (let i = 0; i <= half; i++) {
      const real  = fft.real[i]
      const imag  = fft.imag[i]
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

      fft.real[i] = mag[i] * fastCos(voice.cumPhase[i])
      fft.imag[i] = mag[i] * fastSin(voice.cumPhase[i])

      if (i && i < half) {
        fft.real[size - i] =  fft.real[i]
        fft.imag[size - i] = -fft.imag[i]
      }
    }
  }
}
