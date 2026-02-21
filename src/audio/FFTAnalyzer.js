import FFT from '../algo/FFT.js'


export default class FFTAnalyzer {
  constructor() {
    this.fft = new FFT(4096, 2048, 0.85, -100, 0)
    this.buf = new Float32Array(128)
  }


  get config() {
    return {
      sink:      true,
      width:     5,
      height:    3,
      dims: {
        width:  {min: 2, max: 20, default: 5},
        height: {min: 2, max: 12, default: 3},
      },
      inputs: {audio: {kind: 'audio'}},
      state:  {fft: {kind: 'fft'}},
    }
  }


  update(config, ctx) {
    const buf = new Uint8Array(this.fft.bins.buffer)
    ctx.update(config.state.fft.index, buf)
  }


  process(inputs, outputs, ctx) {
    this.buf.fill(0)

    for (let i = 0; i < inputs.audio.length; i++)
      for (let j = 0; j < this.buf.length; j++)
        this.buf[j] += inputs.audio[i][j]

    for (let i = 0; i < this.buf.length; i++)
      this.buf[i] /= inputs.audio.length

    this.fft.add(this.buf)
  }
}
