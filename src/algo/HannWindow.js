// Natural Hann window: applied to buf[0, size), no shifting. For algorithms
// (e.g. IPL phase vocoder) that don't need a special phase convention.

export default class NaturalWindow {
  constructor(size) {
    this.size   = size
    this.winLen = size
    this.win    = new Float32Array(size)

    for (let i = 0; i < size; i++)
      this.win[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (size - 1)))
  }


  apply(inBuf, outBuf) {
    const win  = this.win
    const size = this.size
    for (let i = 0; i < size; i++) outBuf[i] = inBuf[i] * win[i]
  }


  unapply(buf) {}
}
