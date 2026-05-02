import FFT             from './FFT.js'
import CircularBuffer  from './CircularBuffer.js'
import IPLVocoder      from './IPLVocoder.js'
import PhaseVocoderDR  from './PhaseVocoderDR.js'
import HannWindow      from './HannWindow.js'
import ZeroPhaseWindow from './ZeroPhaseWindow.js'


/**
 * Single-channel STFT time stretcher.
 *
 * Time-stretch via phase vocoder. The pipeline runs one step per process()
 * call amortizing FFT cost across audio blocks.
 *
 * Constructor options:
 *   size    - FFT size
 *   overlap - integer overlap factor (hop = size / overlap)
 *   vc      - vocoder type: 'ipl' or 'pvdr'
 *   win     - window type: 'hann' or 'zerophase'
 *   seed    - PRNG seed (used by pvdr for sub-tolerance bin random phase)
 */
export default class STFTStretch {
  constructor(size, overlap, vc, win, seed = 1) {
    const hop      = size / overlap
    const winLen   = win == 'zerophase' ? size / 2 : size
    this.size      = size
    this.hop       = hop
    this.olaLen    = size * 8
    this.olaMask   = this.olaLen - 1

    this.fft       = new FFT(size, hop)
    this.window    = win == 'zerophase' ? new ZeroPhaseWindow(size, winLen)
                                        : new HannWindow(size)
    this.vocoder   = vc  == 'pvdr'      ? new PhaseVocoderDR(size, seed)
                                        : new IPLVocoder(size, seed)

    this.winBuf    = new Float32Array(size)
    this.olaBuf    = new Float32Array(this.olaLen)
    this.winAccum  = new Float32Array(this.olaLen)

    this.reset()

    this.buildPipeline()
  }


  reset() {
    this.winBuf.fill(0)
    this.olaBuf.fill(0)
    this.winAccum.fill(0)
    this.olaWrite = _BLOCK_ * 24 // Without this we get clicks
    this.lastHopS = this.hop
    this.plIndex  = null
    this.vocoder.reset()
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

      if (i < this.hopS) {
        const winA   = winAccum[idx]
        olaBuf[idx] /= (1e-8 < winA ? winA : 1)
      }
    }

    this.lastHopS  = this.hopS
    this.olaWrite += this.hopS
    if (this.olaLen <= this.olaWrite) this.olaWrite -= this.olaLen
  }


  buildPipeline() {
    const pipeline = this.pipeline = []

    pipeline.push(() => {
      this.window.apply(this.input, this.winBuf)
      this.fft.fft(this.winBuf, false)
    })

    pipeline.push(() => this.vocoder.process(
      this.fft.real, this.fft.imag, this.hopA, this.hopS))

    pipeline.push(() => {
      this.fft.ifft()
      this.window.unapply(this.fft.real)
    })

    pipeline.push(() => {
      this.overlapAdd(this.fft.real)
      this.plIndex = null
    })
  }


  start(input, hopA, hopS) {
    this.input   = input
    this.hopA    = hopA
    this.hopS    = hopS
    this.plIndex = 0
  }


  step() {
    if (this.plIndex == null) return
    this.pipeline[this.plIndex++]()
    return this.plIndex != null
  }
}
