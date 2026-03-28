import LUT from '../algo/LUT.js'


export default class AllpassFilter {
  constructor(stages = 1, octaveMode = true, sampleRate = 48000) {
    this.stages = stages
    this.last   = new Float32Array(stages).fill(0)

    // Configure LUT based on mode
    // Octave: 4  to 15 (~16Hz to 32kHz)
    // Freq:   20 to 20000 Hz
    const min = octaveMode ? 4 : 20
    const max = octaveMode ? 15 : 20000

    this.aLUT = new LUT((val) => {
      const freq = octaveMode ? Math.pow(2, val) : val
      const tan  = Math.tan((Math.PI * freq) / sampleRate)

      return (tan - 1) / (tan + 1)
    }, min, max)
  }


  // @param val is either octave or frequency, single value or an array
  next(x, val) {
    const isArray = Array.isArray(val)
    if (isArray & val.length != this.stages)
      throw TypeError(`Allpass freq array must match stages=${this.stages}`)

    let a = isArray ? 0 : this.aLUT.get(val)

    for (let stage = 0; stage < this.stages; stage++) {
      if (isArray) a = this.aLUT.get(val[stage])
      const out = (a * x) + this.last[stage]
      this.last[stage] = x - (a * out)
      x = out
    }

    return x
  }
}
