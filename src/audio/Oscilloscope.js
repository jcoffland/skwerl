// Oscilloscope.js

export default class Oscilloscope {
  constructor() {
    this.channels   = 4
    this.samples    = 0
    this.outLength  = 256
    this.sample     = false
    this.index      = 0
    this.last       = 0
    this.output     = new Float32Array(this.channels * this.outLength)
    this.outbuf     = new Uint8Array(this.output.buffer)
    this.spp        = 0 // samples per pixel
    this.mins       = new Float32Array(this.channels)
    this.maxs       = new Float32Array(this.channels)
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
      // rising-edge
      if (!this.sample && this.last <= 0 && 0 < trigger[i]) {
        this.sample   = true
        this.index    = 0
        const time    = Math.max(0.0001, inputs.time[0])
        const samples = Math.round(time * ctx.rate)
        this.samples  = Math.min(1 << 19, Math.max(8, samples))
        this.spp      = this.samples / this.outLength

        this.outbuf.fill(0)
        for (let c = 0; c < this.channels; c++) {
          this.mins[c] =  1.0
          this.maxs[c] = -1.0
        }
      }

      if (this.sample) {
        const p0 = Math.floor(this.index++ / this.spp)

        for (let c = 0; c < this.channels; c++) {
          const val = inputs[`input${c}`][i]

          // Update min/max for the current pixel bucket
          if (val < this.mins[c]) this.mins[c] = val
          if (this.maxs[c] < val) this.maxs[c] = val

          // If we are about to cross into a new pixel bucket, or finish
          const p1 = Math.floor(this.index / this.spp)
          if (p0 != p1 || this.samples <= this.index) {
            const outIdx = c * this.outLength + Math.min(p0, this.outLength - 1)
            const maxLarger = Math.abs(this.mins[c]) < Math.abs(this.maxs[c])
            this.output[outIdx] = maxLarger ? this.maxs[c] : this.mins[c]

            // Reset for next pixel
            this.mins[c] =  1.0
            this.maxs[c] = -1.0
          }
        }

        if (this.samples <= this.index) this.sample = false
      }

      this.last = trigger[i]
    }
  }
}
