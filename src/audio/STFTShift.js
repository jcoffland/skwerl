import FFT                from '../algo/FFT.js'
import FastResample       from '../algo/FastResample.js'
import CircularBuffer     from '../algo/CircularBuffer.js'
import {fastSin, fastCos, fastSqrt} from '../algo/util.js'


/**
 * STFT Phase Vocoder Pitch Shifter
 *
 * Architecture: front-end decimation → time stretch → back-end resampling
 */
export default class SFTFShift {
  constructor(ctx) {
    const size     = 4096
    const hop      = size / 8
    this.size      = size
    this.hop       = hop
    this.olaLen    = size * 8
    this.olaMask   = this.olaLen - 1
    this.phaseStep = Math.PI * 2 / size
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
      frames:    0,
      hopS:      this.hop,
      expect:    0,
      backFact:  1,
      plIndex:   null,
    }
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
    // Accumulate raw input
    voice.rawBuf.write(input, _BLOCK_)

    // Trigger frame if ready
    if (this.hop <= voice.rawBuf.fill) {
      // Compute front and back resampling factors
      const factor    = Math.pow(2, pitch / 12)
      const frontFact = 1 < factor ? fastSqrt(factor) : 1
      const backFact  = factor / frontFact
      const decHop    = Math.round(this.hop / frontFact)

      // Shift buffer
      voice.anaBuf.copyWithin(0, decHop)

      // Resample raw buffer into analysis buffer
      this.resample(voice.rawBuf.buf, voice.rawBuf.rptr, this.hop,
        voice.anaBuf, this.size - decHop, decHop)

      voice.rawBuf.consume(this.hop)

      // Trigger pipeline
      voice.factor   = factor
      voice.hopS     = this.hop * backFact
      voice.expect   = 2 * Math.PI * decHop / this.size
      voice.backFact = backFact
      voice.plIndex  = 0
    }
  }


  phaseVocoder(voice) {
    const size      = this.size
    const bins      = (size >> 1) + 1
    const fft       = voice.fft
    const expect    = voice.expect
    const hopS      = voice.hopS
    const mags      = voice.magBuf
    const prevPhase = voice.prevPhase
    const cumPhase  = voice.cumPhase
    const peaks     = voice.peakBuf
    const phaseStep = this.phaseStep

    // Squared magnitude is sufficient for peak finding
    for (let i = 0; i < bins; i++) {
      const real = fft.real[i]
      const imag = fft.imag[i]
      mags[i] = real * real + imag * imag
    }

    // Find spectral peaks (4-neighbor test)
    let peakCount = 0
    for (let i = 2; i < bins - 2; i++)
      if (mags[i - 2] <= mags[i] && mags[i - 1] <= mags[i] &&
          mags[i + 1] <= mags[i] && mags[i + 2] <= mags[i])
        peaks[peakCount++] = i

    if (!peakCount) {
      for (let i = 0; i < bins; i++) fft.real[i] = fft.imag[i] = 0
      return
    }

    // Pass 1: advance synthesis phase (eq. 1 + eq. 2) at peak bins only.
    // Does not touch fft.real/imag so X_peak remains intact for pass 2.
    for (let p = 0; p < peakCount; p++) {
      const i      = peaks[p]
      const phase  = Math.atan2(fft.imag[i], fft.real[i])
      let   delta  = phase - prevPhase[i]
      delta       -= i * expect
      delta       -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI
      const err    = delta / expect
      cumPhase[i] += hopS * (i + err) * phaseStep
      if (mags[i] < 1e-16) cumPhase[i] = 0 // Reset phase bin to prevent drift
      prevPhase[i] = phase
    }

    // Pass 2: spectrum reconstruction. Walk bins; when entering a new
    // peak's region of influence (nearest peak by bin distance), compute
    // Z = Y_peak / X_peak as a local using the still-intact X_peak, then
    // write Y_peak. Non-peaks in the region get Y[i] = Z * X[i].
    let peakIdx     = 0
    let zReal       = 0
    let zImag       = 0
    let regionReady = false

    for (let i = 0; i < bins; i++) {
      // Advance to the nearest peak for this bin
      while (peakIdx < peakCount - 1 &&
             Math.abs(i - peaks[peakIdx + 1]) < Math.abs(i - peaks[peakIdx])) {
        peakIdx++
        regionReady = false
      }

      // Entered a new region: compute Z and write Y_peak
      if (!regionReady) {
        const peak  = peaks[peakIdx]
        const xReal = fft.real[peak]
        const xImag = fft.imag[peak]
        const mag   = fastSqrt(mags[peak])
        const yReal = mag * fastCos(cumPhase[peak])
        const yImag = mag * fastSin(cumPhase[peak])
        const inv   = 1 / (xReal * xReal + xImag * xImag + 1e-20)
        zReal = (yReal * xReal + yImag * xImag) * inv
        zImag = (yImag * xReal - yReal * xImag) * inv
        fft.real[peak] = yReal
        fft.imag[peak] = yImag
        regionReady = true
      }

      if (i == peaks[peakIdx]) continue

      const xReal = fft.real[i]
      const xImag = fft.imag[i]
      fft.real[i] = zReal * xReal - zImag * xImag
      fft.imag[i] = zReal * xImag + zImag * xReal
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


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      for (let ch = 0; ch < _CHS_; ch++) {
        const voice = this.voices[vo][ch]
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
}