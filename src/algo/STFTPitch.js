import STFTStretch     from './STFTStretch.js'
import FastResample    from './FastResample.js'
import CircularBuffer  from './CircularBuffer.js'
import {fastSqrt}      from './util.js'


/**
 * Single-channel STFT pitch shifter
 *
 * front-end resampling → time-stretch → back-end resampling
 * pipeline amortizes FFT cost across audio blocks
 *
 *   size    - FFT size
 *   overlap - integer overlap factor (hop = size / overlap)
 *   vc      - vocoder type: 'ipl' or 'pvdr'
 *   win     - window type: 'hann' or 'zerophase'
 *   seed    - PRNG seed (used by pvdr for sub-tolerance bin random phase)
 */
export default class STFTPitch {
  constructor(size, overlap, vc, win, seed = 1) {
    const hop      = size / overlap
    this.size      = size
    this.hop       = hop
    this.stretch   = new STFTStretch(size, overlap, vc, win, seed)
    this.resampIn  = new FastResample(size)
    this.resampOut = new FastResample(this.stretch.output.size)
    this.rawBuf    = new CircularBuffer(this.resampIn.size)
    this.anaBuf    = new Float32Array(size)
    this.backFact  = 1
    this.reset()
  }


  reset() {
    this.rawBuf.clear()
    this.rawBuf.fillWith(0, this.hop) // avoid click
    this.anaBuf.fill(0)
    this.stretch.reset()
    this.rptr = 0
  }


  resample(src, srcOff, srcLen, dst, dstOff, dstLen) {
    const mask = this.resampIn.mask
    const step = srcLen / dstLen

    for (let i = 0; i < dstLen; i++) {
      const samp = this.resampIn.cubic(src, srcOff + i * step)
      dst[(dstOff + i) & mask] = samp
    }
  }


  frontend(pitch, input) {
    this.rawBuf.write(input, _BLOCK_)

    if (this.hop <= this.rawBuf.fill) {
      const factor    = Math.pow(2, pitch / 12)
      const frontFact = 1 < factor ? fastSqrt(factor) : 1
      const backFact  = factor / frontFact
      const hopS      = Math.round(this.hop * backFact)
      const decHop    = Math.round(this.hop / frontFact)

      this.anaBuf.copyWithin(0, decHop)
      this.resample(this.rawBuf.buf, this.rawBuf.rptr, this.hop,
        this.anaBuf, this.size - decHop, decHop)
      this.rawBuf.consume(this.hop)

      this.backFact = backFact
      this.stretch.start(this.anaBuf, decHop, hopS)
    }
  }


  backend(output) {
    // Note: rptr is fractional, rounding would cause overtones
    const backFact = this.backFact
    const strBuf   = this.stretch.output
    const needed   = backFact * _BLOCK_

    if (strBuf.fill <= needed) return output.fill(0)

    let readPos = this.rptr
    for (let s = 0; s < _BLOCK_; s++) {
      const pos = readPos + backFact * s
      output[s] = this.resampOut.cubic(strBuf.buf, pos)
    }

    this.rptr += needed
    if (strBuf.size <= this.rptr) this.rptr -= strBuf.size

    const bytes = (this.rptr - strBuf.rptr + strBuf.size) & strBuf.mask
    strBuf.consume(bytes)
  }


  process(input, output, pitch) {
    this.frontend(pitch, input)
    this.stretch.step()
    this.backend(output)
  }
}
