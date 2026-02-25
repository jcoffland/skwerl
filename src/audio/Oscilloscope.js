export default class Oscilloscope {
  constructor() {
    this.trigtype  = 'rising'
    this.channels  = 4
    this.size      = 1024
    this.osSize    = this.size * 4
    this.osIndex   = 0
    this.output    = new Float32Array(this.channels * this.size)
    this.outbuf    = new Uint8Array(this.output.buffer)
    this.osBuf     = new Float32Array(this.channels * this.osSize)
    this.spp       = 0
    this.countdown = 0
    this.startPos  = 0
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
        trigtype: {
          kind:    'enum',
          choices: ['rising', 'falling', 'edge', 'free'],
        },
        time: {
          kind:    'control',
          format:  'duration',
          type:    'log',
          min:     0.0001,
          max:     8,
          default: 0.5,
        },
        level: {
          kind:    'control',
          min:     -1,
          max:     1,
          default: 0,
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
    this.trigtype = config.inputs.trigtype.value
    ctx.update(config.state.waveform.index, this.outbuf)
  }


  // Linear interpolation from osBuf at fractional unwrapped position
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

    for (let c = 0; c < this.channels; c++)
      for (let p = 0; p < this.size; p++) {
        const outIdx   = c * this.size + p
        const posStart = this.startPos + p       * this.spp
        const posEnd   = this.startPos + (p + 1) * this.spp

        if (downsample) {
          let min = this._osRead(c, posStart)
          let max = min

          for (let s = Math.ceil(posStart); s < Math.ceil(posEnd); s++) {
            const index = c * this.osSize + (s + this.osSize % this.osSize)
            const v     = this.osBuf[index]
            if (v < min) min = v
            if (max < v) max = v
          }

          const vEnd = this._osRead(c, posEnd)
          if (vEnd < min) min = vEnd
          if (max < vEnd) max = vEnd

          // Output extreme value
          this.output[outIdx] = Math.abs(min) < Math.abs(max) ? max : min

        } else this.output[outIdx] = this._osRead(c, posStart)
      }
  }


  _trigger(trigger, level) {
    if (this.last == undefined) return false

    switch (this.trigtype) {
    case 'rising':  return this.last <= level && level < trigger
    case 'falling': return level <= this.last && trigger < level
    case 'edge':    return (this.last <= level && level < trigger) ||
      (level <= this.last && trigger < level)
    case 'free':    return true
    }
  }


  process(inputs, outputs, ctx) {
    const trigger = inputs.trigger
    const level   = inputs.level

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
      if (this.countdown <= 0) {
        if (this.trigtype == 'free') this.countdown = this.size
        else if (this._trigger(trigger[i], level[i])) {
          const deltaT    = (level[i] - this.last) / (trigger[i] - this.last)
          const prePixels = Math.floor(this.size * Math.min(0.9999, Math.max(0, inputs.pretrig[0])))

          this.spp       = spp
          // Trigger is at osIndex - (1 - deltaT)
          // Subtract pre-trigger to get osBuf position
          this.startPos  = this.osIndex - (1 - deltaT) - prePixels * this.spp
          // Count down until all osBuf samples are written
          this.countdown = Math.ceil((this.size - prePixels) * this.spp) + 1
        }
      }

      // Advance write-head
      this.osIndex = (this.osIndex + 1) % this.osSize

      // Render whole frame from osBuf in one pass
      if (0 < this.countdown) {
        this.countdown--
        if (!this.countdown) this._render()
      }

      this.last = trigger[i]
    }
  }
}