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
      expand: true,        // its face fills the bottom panel (see PanelFace)
      inputs: {audio: {type: 'audio'}},
      state:  {fft: {}},
      ui: [{state: 'fft', ui: 'fft', l: 0, t: 0, r: 0, b: 0}]
    }
  }


  update(config, ctx) {ctx.update(config.state.fft._index, this.fftbytes)}


  process(inputs, outputs, ctx) {
    this.buf.fill(0)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const audio = inputs.audio[vo]

      for (let ch = 0; ch < _CHS_; ch++)
        for (let s = 0; s < _BLOCK_; s++)
          this.buf[s] += audio[ch][s]
    }

    const scale = 1 / Math.sqrt(_CHS_ * ctx.voices.length)
    for (let s = 0; s < _BLOCK_; s++)
      this.buf[s] *= scale

    this.fft.add(this.buf)
  }
}
