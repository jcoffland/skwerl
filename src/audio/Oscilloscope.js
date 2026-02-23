// Oscilloscope.js

export default class Oscilloscope {
  constructor() {
    this.channels   = 4
    this.samples    = 0
    this.size       = 256
    this.sample     = false
    this.armed      = false
    this.index      = 0
    this.last       = 0
    this.output     = new Float32Array(this.channels * this.size)
    this.outbuf     = new Uint8Array(this.output.buffer)
    this.spp        = 0
    this.mins       = new Float32Array(this.channels)
    this.maxs       = new Float32Array(this.channels)
    this.prevValues = new Float32Array(this.channels)
    this.prevInputs = new Float32Array(this.channels)
  }

  get config() {
    return {
      sink:   true,
      width:  5,
      height: 3,
      dims: {
        width:  {min: 2, max: 20, default: 5},
        height: {min: 2, max: 12, default: 3},
      },
      inputs: {
        trigger: {},
        input0:  {},
        input1:  {},
        input2:  {},
        input3:  {},
        time:    {
          kind:    'control',
          format:  'duration',
          type:    'log',
          min:     0.0001,
          max:     8,
          default: 0.5,
        }
      },
      state: {waveform: {kind: 'waveform'}}
    }
  }

  update(config, ctx) {
    ctx.update(config.state.waveform.index, this.outbuf)
  }

  process(inputs, outputs, ctx) {
    const trigger = inputs.trigger

    for (let i = 0; i < 128; i++) {
      const time    = Math.max(0.0001, inputs.time[0])
      const samples = Math.round(time * ctx.rate)
      if (2 * samples < this.samples) this.sample = false

      // Hysteresis: Arm when signal is clearly negative
      if (!this.armed) this.armed = !this.sample && trigger[i] < -0.01

      // Rising edge trigger (only if armed)
      if (!this.sample && this.armed && this.last <= 0 && 0 < trigger[i]) {
        this.sample  = true
        this.armed   = false
        const deltaT = (0 - this.last) / (trigger[i] - this.last)
        this.index   = 1 - deltaT
        this.samples = Math.min(1 << 19, Math.max(8, samples))
        this.spp     = this.samples / this.size

        for (let c = 0; c < this.channels; c++) {
          this.mins[c] =  1.0
          this.maxs[c] = -1.0
          // Stabilize the start point by interpolating at the 0V crossing
          const cur = inputs[`input${c}`][i]
          this.prevValues[c] = this.prevInputs[c] * (1 - deltaT) + cur * deltaT
        }
      }

      if (this.sample) {
        const p0 = Math.floor(this.index++ / this.spp)
        const p1 = Math.floor(this.index   / this.spp)
        const downsample = 1 <= this.spp

        for (let c = 0; c < this.channels; c++) {
          const val = inputs[`input${c}`][i]

          if (downsample) {
            if (val < this.mins[c]) this.mins[c] = val
            if (this.maxs[c] < val) this.maxs[c] = val

            if (p0 != p1 || this.samples <= this.index) {
              const outIdx = c * this.size + Math.min(p0, this.size - 1)
              const maxL = Math.abs(this.mins[c]) < Math.abs(this.maxs[c])
              this.output[outIdx] = maxL ? this.maxs[c] : this.mins[c]

              this.mins[c] =  1.0
              this.maxs[c] = -1.0
            }

          } else {
            for (let p = Math.max(0, p0); p < p1 && p < this.size; p++) {
              const outIdx = c * this.size + p
              const t = (p * this.spp - (this.index - 1))
              this.output[outIdx] = this.prevValues[c] * (1 - t) + val * t
            }

            this.prevValues[c] = val
          }
        }

        if (this.samples <= this.index) this.sample = false
      }

      // Preserve current inputs for the next iteration/block
      for (let c = 0; c < this.channels; c++)
        this.prevInputs[c] = inputs[`input${c}`][i]

      this.last = trigger[i]
    }
  }
}
