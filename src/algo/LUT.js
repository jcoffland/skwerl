export const isPowerOfTwo = n => 0 < n && (n & (n - 1)) === 0


export default class LUT {
  constructor(fn, min = 0, max = 1, size = 1024) {
    if (!isPowerOfTwo(size)) TypeError(`LUT size ${size} is not a power of 2`)
    this.size = size
    this.min  = min
    this.max  = max

    this.lut  = new Float32Array(size + 1)
    this.r    = size / (max - min)
    this.mask = size - 1

    for (let i = 0; i <= this.size; i++)
      this.lut[i] = fn(i / this.r + min)
  }


  get(x) {
    const clamped = x < this.min ? this.min : (this.max < x ? this.max : x)
    const p       = this.r * (clamped - this.min)
    const i       = p | 0 // Fast floor
    const frac    = p - i
    const s0      = this.lut[i]
    const s1      = this.lut[i + 1] || s0

    return s0 + frac * (s1 - s0)
  }
}