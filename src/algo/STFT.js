import FFT             from './FFT.js'
import FastResample    from './FastResample.js'
import CircularBuffer  from './CircularBuffer.js'
import IPLVocoder      from './IPLVocoder.js'
import PhaseVocoderDR  from './PhaseVocoderDR.js'
import HannWindow      from './HannWindow.js'
import ZeroPhaseWindow from './ZeroPhaseWindow.js'
import {fastSqrt}      from './util.js'


/**
 * Single-channel STFT pitch shifter.
 *
 * Architecture: front-end resampling → time-stretch via phase vocoder →
 * back-end resampling. The pipeline runs one step per process() call,
 * amortizing FFT cost across audio blocks.
 *
 * Constructor options:
 *   size    - FFT size
 *   overlap - integer overlap factor (hop = size / overlap)
 *   vc      - vocoder type: 'ipl' or 'pvdr'
 *   win     - window type: 'hann' or 'zerophase'
 *   seed    - PRNG seed (used by pvdr for sub-tolerance bin random phase)
 */
export default class STFT {
  constructor(size, overlap, vc, win, seed = 1) {
    const hop      = size / overlap
    const winLen   = win == 'zerophase' ? size / 2 : size
    this.size      = size
    this.hop       = hop
    this.olaLen    = size * 8
    this.olaMask   = this.olaLen - 1

    this.fft       = new FFT(size, hop)
    this.resamp    = new FastResample(size)
    this.olaResamp = new FastResample(this.olaLen)
    this.window    = win == 'zerophase' ? new ZeroPhaseWindow(size, winLen)
                                        : new HannWindow(size)
    this.vocoder   = vc  == 'pvdr'      ? new PhaseVocoderDR(size, seed)
                                        : new IPLVocoder(size, seed)

    this.rawBuf    = new CircularBuffer(this.resamp.size)
    this.anaBuf    = new Float32Array(size)
    this.winBuf    = new Float32Array(size)

    this.olaBuf    = new Float32Array(this.olaLen)
    this.winAccum  = new Float32Array(this.olaLen)

    this.factor    = 1
    this.hopS      = hop
    this.decHop    = hop
    this.backFact  = 1
    this.reset()

    this.buildPipeline()
  }


  reset() {
    this.rawBuf.clear()
    this.rawBuf.fillWith(0, this.hop)  // align new audio to avoid click
    this.anaBuf.fill(0)
    this.winBuf.fill(0)
    this.olaBuf.fill(0)
    this.winAccum.fill(0)
    this.olaRead  = 0
    this.olaWrite = _BLOCK_ * 20       // With out this we get clicks
    this.lastHopS = this.hop
    this.plIndex  = null
    this.vocoder.reset()
  }


  resample(src, srcOff, srcLen, dst, dstOff, dstLen) {
    const mask = this.resamp.mask
    const step = srcLen / dstLen

    for (let i = 0; i < dstLen; i++) {
      const samp = this.resamp.cubic(src, srcOff + i * step)
      dst[(dstOff + i) & mask] = samp
    }
  }


  frontend(pitch, input) {
    this.rawBuf.write(input, _BLOCK_)

    if (this.hop <= this.rawBuf.fill) {
      const factor    = Math.pow(2, pitch / 12)
      const frontFact = 1 < factor ? fastSqrt(factor) : 1
      const backFact  = factor / frontFact
      const decHop    = Math.round(this.hop / frontFact)

      this.anaBuf.copyWithin(0, decHop)
      this.resample(this.rawBuf.buf, this.rawBuf.rptr, this.hop,
        this.anaBuf, this.size - decHop, decHop)
      this.rawBuf.consume(this.hop)

      this.factor   = factor
      this.hopS     = this.hop * backFact
      this.decHop   = decHop
      this.backFact = backFact
      this.plIndex  = 0
    }
  }


  overlapAdd(frame) {
    const window   = this.window.win
    const olaBuf   = this.olaBuf
    const winAccum = this.winAccum
    const mask     = this.olaMask
    const winLen   = this.window.winLen
    const base     = this.olaWrite
    const clear    = winLen - this.lastHopS - 1

    for (let i = 0; i < winLen; i++) {
      const idx = (base + i) & mask
      const win = window[i]

      if (clear < i) olaBuf[idx] = winAccum[idx] = 0
      olaBuf[idx]   += frame[i] * win
      winAccum[idx] += win * win
    }

    this.lastHopS  = this.hopS
    this.olaWrite += this.hopS
    if (this.olaLen <= this.olaWrite) this.olaWrite -= this.olaLen
  }


  buildPipeline() {
    const pl = []

    pl.push(() => {
      this.window.apply(this.anaBuf, this.winBuf)
      this.fft.fft(this.winBuf, false)
    })

    pl.push(() => this.vocoder.process(
      this.fft.real, this.fft.imag, this.decHop, this.hopS))

    pl.push(() => {
      this.fft.ifft()
      this.window.unapply(this.fft.real)
    })

    pl.push(() => {
      this.overlapAdd(this.fft.real)
      this.plIndex = null
    })

    this.pipeline = pl
  }


  backend(output) {
    const backFact = this.backFact
    const olaBuf   = this.olaBuf
    const winAccum = this.winAccum

    const needed = backFact * _BLOCK_
    let avail    = this.olaWrite - this.olaRead
    if (avail < 0) avail += this.olaLen
    if (avail <= needed) return output.fill(0)

    let readPos = this.olaRead
    for (let s = 0; s < _BLOCK_; s++) {
      const pos  = readPos + backFact * s
      const w    = this.olaResamp.linear(winAccum, pos)
      const samp = this.olaResamp.linear(olaBuf,   pos)
      output[s]  = samp / (1e-8 < w ? w : 1)
    }

    this.olaRead += needed
    if (this.olaLen <= this.olaRead) this.olaRead -= this.olaLen
  }


  process(input, output, pitch) {
    this.frontend(pitch, input)
    if (this.plIndex != null) this.pipeline[this.plIndex++]()
    this.backend(output)
  }
}
