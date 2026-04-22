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
    this.resamp    = new FastResample(size)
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

      rawBuf:    new CircularBuffer(this.resamp.size),
      anaBuf:    new Float32Array(size),

      prevPhase: new Float32Array(bins),
      cumPhase:  new Float32Array(bins),
      magBuf:    new Float32Array(bins),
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

      if (clear < i) olaBuf[idx] = winAccum[idx] = 0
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

    // Trigger frame if ready
    if (this.hop < voice.rawBuf.fill) {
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
        const voice  = this.voices[vo][ch]
        if (!ctx.voices[vo].active) continue

        if (ctx.voices[vo].isNew) {
          // Align new incoming audio correctly to avoid a click
          voice.rawBuf.clear()
          voice.rawBuf.fillWith(0, this.hop)

          // Clear buffers
          voice.anaBuf.fill(0)
          voice.prevPhase.fill(0)
          voice.cumPhase.fill(0)
          voice.olaBuf.fill(0)
          voice.winAccum.fill(0)
        }

        this.frontend(voice, inputs.pitch[vo][0], inputs.audio[vo][ch])
        if (voice.plIndex != null) this.pipeline[voice.plIndex++](voice)
        this.backend(voice, outputs.audio[vo][ch])
      }
  }


  phaseVocoder(voice) {
    const size      = this.size
    const bins      = size >> 1 + 1
    const fft       = voice.fft
    const expect    = voice.expect
    const hopS      = voice.hopS
    const phaseStep = expect / voice.decHop
    const mag       = voice.magBuf
    const prevPhase = voice.prevPhase
    const cumPhase  = voice.cumPhase
    const peaks     = voice.peakBuf

    // Pass 1: Extract magnitude and phase from FFT output. Compute the
    // expected phase advance for each bin then find the instantaneous
    // frequency error and accumulate phase.
    for (let i = 0; i < bins; i++) {
      const real   = fft.real[i]
      const imag   = fft.imag[i]
      const phase  = Math.atan2(imag, real)
      let delta    = phase - prevPhase[i]
      delta       -= i * expect
      delta       -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI
      const err    = delta / expect
      cumPhase[i] += hopS * (i + err) * phaseStep
      prevPhase[i] = phase
      mag[i]       = fastSqrt(real * real + imag * imag)
    }

    if (false) {
    // Pass 2: Find spectral peaks
    let peakCount = 0
    for (let i = 1; i < bins - 1; i++)
      if (mag[i - 1] <= mag[i] && mag[i + 1] <= mag[i])
        peaks[peakCount++] = i

    // Pass 3: Phase locking. Peak bins use their own computed phase advance.
    // Non-peak bins inherit the nearest peak's phase, offset by the analysis
    // phase difference between the bin and its peak. This preserves the
    // inter-bin phase relationships from the original signal.
    if (peakCount) {
      let peakIdx = 0

      for (let i = 0; i < bins; i++) {
        while (peakIdx < peakCount - 1) {
          const peakA = peaks[peakIdx]
          const peakB = peaks[peakIdx + 1]
          if (Math.abs(i - peakA) <= Math.abs(i - peakB)) break
          peakIdx++
        }

        const peak = peaks[peakIdx]

        if (i != peak)
         cumPhase[i] = cumPhase[peak] + (prevPhase[i] - prevPhase[peak])
      }
    }
    }

    // Pass 4: Reconstruct the complex spectrum from magnitude and locked
    // phase. Reset phase accumulators for silent bins to prevent drift.
    for (let i = 0; i < bins; i++) {
      if (mag[i] < 1e-8) cumPhase[i] = 0
      fft.real[i] = mag[i] * fastCos(cumPhase[i])
      fft.imag[i] = mag[i] * fastSin(cumPhase[i])
    }
  }
}
