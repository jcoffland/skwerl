import FFT from '../algo/FFT.js'


export default class FFTAnalyzer {
  constructor() {
    this.fft = new FFT(4096, 2048, 0.85, -100, 0)
    this.buf = new Float32Array(128)
  }


  static get config() {
    return {
      sink:   true,
      width:  5,
      height: 3,
      resize: {minX: 2, maxX: 20, minY: 2, maxY: 12},
      inputs: {audio: {type: 'audio'}},
      state:  {fft:   {ui:   'fft'}},
    }
  }


  update(config, ctx) {
    const buf = new Uint8Array(this.fft.bins.buffer)
    ctx.update(config.state.fft._index, buf)
  }


  process(inputs, outputs, ctx) {
    // Only look at the first voice
    const audio = inputs.audio[0]

    this.buf.fill(0)

    for (let ch = 0; ch < ctx.channels; ch++)
      for (let s = 0; s < 128; s++)
        this.buf[s] += audio[ch][s]

    for (let s = 0; s < 128; s++)
      this.buf[s] /= ctx.channels

    this.fft.add(this.buf)
  }
}
