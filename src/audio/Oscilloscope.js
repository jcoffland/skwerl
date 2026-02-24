// Oscilloscope.js

export default class Oscilloscope {
  constructor() {
    this.channels  = 4
    this.size      = 1024
    this.osSize    = this.size * 4             // Circular oversample buffer depth per channel
    this.osIndex   = 0                         // Circular write-head, advances every sample
    this.last      = 0
    this.output    = new Float32Array(this.channels * this.size)
    this.outbuf    = new Uint8Array(this.output.buffer)
    this.osBuf     = new Float32Array(this.channels * this.osSize)
    this.spp       = 0                         // osBuf samples per output pixel
    this.countdown = 0                         // Samples remaining until post-trigger capture is complete
    this.startPos  = 0                         // Unwrapped osBuf position for output pixel 0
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
        time: {
          kind:    'control',
          format:  'duration',
          type:    'log',
          min:     0.0001,
          max:     8,
          default: 0.5,
        },
        pretrig: {
          kind:    'control',
          format:  'percent',
          type:    'linear',
          min:     0,
          max:     1,
          default: 0,
        }
      },
      state: {waveform: {kind: 'waveform'}}
    }
  }

  update(config, ctx) {
    ctx.update(config.state.waveform.index, this.outbuf)
  }

  // Linear interpolation from the circular osBuf at a fractional unwrapped position
  _osRead(c, absPos) {
    const size = this.osSize
    const i0   = ((Math.floor(absPos) % size) + size) % size
    const i1   = (i0 + 1) % size
    const t    = absPos - Math.floor(absPos)
    return this.osBuf[c * size + i0] * (1 - t) +
           this.osBuf[c * size + i1] * t
  }

  // Render the entire output buffer from osBuf, starting at startPos
  _render() {
    const downsample = 1 <= this.spp

    for (let c = 0; c < this.channels; c++) {
      for (let p = 0; p < this.size; p++) {
        const outIdx   = c * this.size + p
        const posStart = this.startPos + p       * this.spp
        const posEnd   = this.startPos + (p + 1) * this.spp

        if (downsample) {
          let mn = this._osRead(c, posStart)
          let mx = mn

          for (let s = Math.ceil(posStart); s < Math.ceil(posEnd); s++) {
            const v = this.osBuf[c * this.osSize + ((s % this.osSize + this.osSize) % this.osSize)]
            if (v < mn) mn = v
            if (mx < v) mx = v
          }

          const vEnd = this._osRead(c, posEnd)
          if (vEnd < mn) mn = vEnd
          if (mx < vEnd) mx = vEnd

          this.output[outIdx] = Math.abs(mn) < Math.abs(mx) ? mx : mn

        } else {
          this.output[outIdx] = this._osRead(c, posStart)
        }
      }
    }
  }

  process(inputs, outputs, ctx) {
    const trigger = inputs.trigger

    for (let i = 0; i < 128; i++) {
      const time    = Math.max(0.0001, inputs.time[0])
      const samples = Math.round(time * ctx.rate)
      const spp     = Math.min(1 << 19, Math.max(8, samples)) / this.size

      // Abort a running capture if the time-base changed dramatically
      if (spp < this.spp / 2) this.countdown = 0

      // Always write into the circular oversample buffer
      for (let c = 0; c < this.channels; c++)
        this.osBuf[c * this.osSize + this.osIndex] = inputs[`input${c}`][i]

      // Rising-edge trigger: arm a new capture
      if (this.countdown <= 0 && this.last <= 0 && 0 < trigger[i]) {
        const deltaT    = (0 - this.last) / (trigger[i] - this.last)
        const prePixels = Math.floor(this.size * Math.min(0.9999, Math.max(0, inputs.pretrig[0])))

        this.spp       = spp
        // The zero crossing is at osIndex - (1 - deltaT).
        // Subtract the pre-trigger look-back to get pixel 0's osBuf position.
        this.startPos  = this.osIndex - (1 - deltaT) - prePixels * this.spp
        // Count down until all size pixels worth of osBuf samples are written.
        // startPos is prePixels*spp before the trigger, so only the post-trigger
        // portion remains. Add 1 to ensure posEnd of the last pixel is committed.
        this.countdown = Math.ceil((this.size - prePixels) * this.spp) + 1
      }

      // Advance the write-head after the trigger check so osIndex matches what we stored
      this.osIndex = (this.osIndex + 1) % this.osSize

      // Count down; when done, render the whole frame from osBuf in one pass
      if (this.countdown > 0) {
        this.countdown--
        if (this.countdown === 0) this._render()
      }

      this.last = trigger[i]
    }
  }
}