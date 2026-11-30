// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import FFT             from './FFT.js'
import OverlapAdd      from './OverlapAdd.js'
import IPLVocoder      from './IPLVocoder.js'
import PhaseVocoderDR  from './PhaseVocoderDR.js'
import HannWindow      from './HannWindow.js'
import ZeroPhaseWindow from './ZeroPhaseWindow.js'


const createWindow = (type, size) => {
  switch (type) {
  case 'zerophase': return new ZeroPhaseWindow(size, size / 2)
  case 'hann':      return new HannWindow(size)
  default: throw TypeError(`Unsupported window type '${type}'`)
  }
}


const createVocoder = (type, size, seed) => {
  switch (type) {
  case 'pvdr': return new PhaseVocoderDR(size, seed)
  case 'ipl':  return new IPLVocoder(size)
  default: throw TypeError(`Unsupported vocoder type '${type}'`)
  }
}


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
  constructor(size, vc, win, seed = 1) {
    this.size    = size
    this.fft     = new FFT(size)
    this.window  = createWindow(win, size)
    this.vocoder = createVocoder(vc, size, seed)
    this.winBuf  = new Float32Array(size)
    this.ola     = new OverlapAdd(size, this.window)
    this.output  = this.ola.output

    this.reset()
    this.buildPipeline()
  }


  reset() {
    this.step = null
    this.ola.reset()
    this.vocoder.reset()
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
      this.ola.process(this.fft.real, this.hopS)
      this.step = null
    })
  }


  start(input, hopA, hopS) {
    this.input = input
    this.hopA  = hopA
    this.hopS  = hopS
    this.step  = 0
  }


  next() {
    if (this.step == null) return
    this.pipeline[this.step++]()
    return this.step != null
  }
}
