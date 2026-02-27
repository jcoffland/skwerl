export default class Oscilloscope {
  constructor() {
    this.channels  = 4
    this.size      = 1024           // Must be power of 2
    this.osSize    = this.size * 4
    this.osIndex   = 0
    this.output    = new Float32Array(this.channels * this.size)
    this.outbuf    = new Uint8Array(this.output.buffer)
    this.osBuf     = new Float32Array(this.channels * this.osSize)
    this.spp       = 0
    this.countdown = 0
    this.startPos  = 0
  }


  static get config() {
    return {
      sink:   true,
      width:  5,
      height: 3,
      resize: {minX: 2, maxX: 20, minY: 2, maxY: 12},
      inputs: {
        trigger: {type: 'signal'},
        input0:  {
          type:  'audio',
          color: 'hsl(300, 70%, 60%)',
        },
        input1:  {
          type:  'audio',
          color: 'hsl(0, 70%, 60%)',
        },
        input2:  {
          type:  'audio',
          color: 'hsl(60, 70%, 60%)',
        },
        input3:  {
          type:  'audio',
          color: 'hsl(120, 70%, 60%)',
        },
        trigtype: {
          type:    'enum',
          choices: ['rising', 'falling', 'edge', 'free'],
        },
        time: {
          ui:      'knob',
          label:   'Time',
          format:  'duration',
          scale:   'log',
          min:     0.0001,
          max:     8,
          default: 0.5,
        },
        level: {
          ui:      'knob',
          label:   'Level',
          min:     -1,
          max:     1,
          default: 0,
        },
        pretrig: {
          ui:      'knob',
          label:   'Pretrig',
          format:  'percent',
          scale:   'linear',
          min:     0,
          max:     1,
          default: 0,
        }
      },

      state: {
        waveform: {ui: 'waveform', channels: 4}
      }
    }
  }


  update(config, ctx) {ctx.update(config.state.waveform._index, this.outbuf)}


  // Linear interpolation from osBuf at fractional unwrapped position
  _osRead(ch, absPos) {
    const size = this.osSize
    const mask = size - 1
    const i0   = Math.floor(absPos) & mask
    const i1   = (i0 + 1) & mask
    const t    = absPos - Math.floor(absPos)
    return this.osBuf[ch * size + i0] * (1 - t) +
           this.osBuf[ch * size + i1] * t
  }


  // Render the entire output buffer from osBuf, starting at startPos
  _render() {
    const downsample = 1 <= this.spp

    for (let ch = 0; ch < this.channels; ch++)
      for (let p = 0; p < this.size; p++) {
        const outIdx   = ch * this.size + p
        const posStart = this.startPos + p       * this.spp
        const posEnd   = this.startPos + (p + 1) * this.spp

        if (downsample) {
          let min = this._osRead(ch, posStart)
          let max = min

          const mask = this.osSize - 1
          for (let s = Math.ceil(posStart); s < Math.ceil(posEnd); s++) {
            const v = this.osBuf[ch * this.osSize + (s & mask)]
            if (v < min) min = v
            if (max < v) max = v
          }

          const vEnd = this._osRead(ch, posEnd)
          if (vEnd < min) min = vEnd
          if (max < vEnd) max = vEnd

          // Output extreme value
          this.output[outIdx] = Math.abs(min) < Math.abs(max) ? max : min

        } else this.output[outIdx] = this._osRead(ch, posStart)
      }
  }


  _trigger(type, trigger, level) {
    if (this.last == undefined) return false

    switch (type) {
    case 'rising':  return this.last <= level && level < trigger
    case 'falling': return level <= this.last && trigger < level
    case 'edge':    return (this.last <= level && level < trigger) ||
      (level <= this.last && trigger < level)
    case 'free':    return true
    }
  }


  process(inputs, outputs, ctx) {
    // Only look at the first voice
    const type    = inputs.trigtype
    const trigger = inputs.trigger[0]
    const level   = inputs.level[0]
    const pretrig = inputs.pretrig[0]

    for (let i = 0; i < 128; i++) {
      const time    = Math.max(0.0001, inputs.time[0])
      const samples = Math.round(time * ctx.rate)
      const spp     = Math.min(1 << 19, Math.max(8, samples)) / this.size

      // Abort a running capture if the time-base changed dramatically
      if (spp < this.spp / 2) this.countdown = 0

      // Always write into the circular oversample buffer
      for (let ch = 0; ch < this.channels; ch++) {
        const aCh = ch % ctx.channels // Rotate audio channels based on input
        this.osBuf[ch * this.osSize + this.osIndex] =
          inputs[`input${ch}`][0][aCh][i]
      }

      // Rising-edge trigger: arm a new capture
      if (this.countdown <= 0) {
        if (type == 'free') this.countdown = this.size
        else if (this._trigger(type, trigger[i], level)) {
          const deltaT    = (level - this.last) / (trigger[i] - this.last)
          const prePixels = Math.floor(
            this.size * Math.min(0.9999, Math.max(0, pretrig)))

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