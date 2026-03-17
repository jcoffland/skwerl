import FFT from '../algo/FFT.js'


export default class FFTAnalyzer {
  constructor() {
    this.fft      = new FFT(4096, 2048, 0.85, -100, 0)
    this.buf      = new Float32Array(_BLOCK_)
    this.fftbytes = new Uint8Array(this.fft.bins.buffer)
  }


  static get config() {
    return {
      cat:    'display',
      name:   'Analyzer',
      sink:   true,
      width:  2,
      height: 2,
      resize: {minX: 2, maxX: 20, minY: 2, maxY: 12},
      inputs: {audio: {type: 'audio'}},
      state:  {fft: {}},
      ui: [{state: 'fft', ui: 'fft', x: 0, y: 0, w: 0, h: 0}]
    }
  }


  update(config, ctx) {ctx.update(config.state.fft._index, this.fftbytes)}


  process(inputs, outputs, ctx) {
    // Only look at the first voice
    const audio = inputs.audio[0]

    this.buf.fill(0)

    for (let ch = 0; ch < _CHS_; ch++)
      for (let s = 0; s < _BLOCK_; s++)
        this.buf[s] += audio[ch][s]

    for (let s = 0; s < _BLOCK_; s++)
      this.buf[s] /= _CHS_

    this.fft.add(this.buf)
  }
}
