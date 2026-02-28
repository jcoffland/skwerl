import FastResample from '../algo/FastResample.js'


export default class Oscilloscope {
  constructor() {
    this.channels  = 4
    this.size      = 1024           // Must be power of 2
    this.osSize    = this.size * 4
    this.osIndex   = 0
    this.osMask    = this.osSize - 1
    this.osResamp  = new FastResample(this.osSize)
    this.output    = new Float32Array(this.channels * this.size)
    this.outbuf    = new Uint8Array(this.output.buffer)
    this.osBuf     = new Float32Array(this.channels * this.osSize)
    this.spp       = 0
    this.countdown = 0
    this.startPos  = 0
    this.osSpp     = 4             // osBuf samples per output pixel
    this.osWritten = 0             // osBuf samples written since capture start
    this.rendered  = 0             // output pixels rendered so far

    // Decimation state (spp >= 4: multiple input samples per osBuf sample)
    this.decRate   = 1             // Input samples per osBuf sample (spp / 4)
    this.decCount  = 0             // Input samples accumulated so far
    this.decMin    = new Float32Array(this.channels)
    this.decMax    = new Float32Array(this.channels)

    // Upsampling state (spp < 4: multiple osBuf samples per input sample)
    this.upRate    = 0             // osBuf samples per input sample (4 / spp)
    this.upAccum   = 0             // Fractional osBuf position accumulator
    this.prevSample = new Float32Array(this.channels)
    this.upsample  = false         // true when upsampling path is active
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
    const i0 = Math.floor(absPos) & mask
    const i1 = (i0 + 1) & mask
    const t  = absPos - Math.floor(absPos)
    return this.osBuf[ch * size + i0] * (1 - t) +
           this.osBuf[ch * size + i1] * t
  }


  // Render output pixels [from, to) from osBuf
  _render(from, to) {
    const osSpp      = this.osSpp
    const downsample = 1 <= osSpp

    for (let ch = 0; ch < this.channels; ch++)
      for (let p = from; p < to; p++) {
        const outIdx   = ch * this.size + p
        const posStart = this.startPos + p       * osSpp
        const posEnd   = this.startPos + (p + 1) * osSpp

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


  // Write the current decimation window into osBuf
  _decWrite() {
    for (let ch = 0; ch < this.channels; ch++) {
      const less = Math.abs(this.decMin[ch]) < Math.abs(this.decMax[ch])
      const v    = less ? this.decMax[ch] : this.decMin[ch]
      this.osBuf[ch * this.osSize + this.osIndex] = v
    }

    this.osIndex = (this.osIndex + 1) & (this.osSize - 1)
    this.decCount = 0
  }


  // Upsample: write interpolated osBuf samples between prev and current input
  // Returns number of osBuf samples written
  _upWrite(curSamples) {
    const prevAccum = this.upAccum
    this.upAccum += this.upRate
    const count = Math.floor(this.upAccum) - Math.floor(prevAccum)

    for (let n = 0; n < count; n++) {
      // t: fractional position within this input sample interval [0, 1)
      const osPos = Math.floor(prevAccum) + n + 1
      const t = (osPos - prevAccum) / this.upRate

      for (let ch = 0; ch < this.channels; ch++) {
        const v = this.prevSample[ch] * (1 - t) + curSamples[ch] * t
        this.osBuf[ch * this.osSize + this.osIndex] = v
      }
      this.osIndex = (this.osIndex + 1) & (this.osSize - 1)
    }

    // Store current samples as prev for next iteration
    for (let ch = 0; ch < this.channels; ch++)
      this.prevSample[ch] = curSamples[ch]

    return count
  }


  process(inputs, outputs, ctx) {
    // Only look at the first voice
    const type    = inputs.trigtype
    const trigger = inputs.trigger[0]
    const level   = inputs.level[0]
    const pretrig = inputs.pretrig[0]

    const time    = Math.max(0.0001, inputs.time[0])
    const samples = Math.round(time * ctx.rate)
    const spp     = Math.min(1 << 19, Math.max(8, samples)) / this.size
    const upsample = spp < 4
    const decRate  = upsample ? 1 : Math.max(1, Math.floor(spp / 4))
    const upRate   = upsample ? 4 / spp : 0

    // Abort a running capture if the time-base changed dramatically
    if (spp < this.spp / 2) this.countdown = 0

    // If decimation rate changed, reset the accumulation window
    if (decRate != this.decRate) {
      this.decRate  = decRate
      this.decCount = 0
    }

    // If switching between upsample/decimate modes, reset state
    if (upsample != this.upsample) {
      this.upsample = upsample
      this.upAccum  = 0
    }
    this.upRate = upRate

    // Temp buffer for current sample values (used in upsample path)
    const curSamples = upsample ? new Float32Array(this.channels) : null

    // Accumulate this input sample
    for (let i = 0; i < 128; i++) {

      let wrote = 0  // Number of osBuf samples written this input tick

      if (upsample) {
        // Upsampling path: interpolate multiple osBuf samples per input sample
        for (let ch = 0; ch < this.channels; ch++) {
          const aCh = ch % ctx.channels
          curSamples[ch] = inputs[`input${ch}`][0][aCh][i]
        }
        wrote = this._upWrite(curSamples)

      } else {
        // Decimation path: accumulate input samples, write one osBuf sample
        for (let ch = 0; ch < this.channels; ch++) {
          const aCh = ch % ctx.channels
          const v   = inputs[`input${ch}`][0][aCh][i]

          if (!this.decCount) this.decMin[ch] = this.decMax[ch] = v
          else {
            if (v < this.decMin[ch]) this.decMin[ch] = v
            if (this.decMax[ch] < v) this.decMax[ch] = v
          }
        }
        this.decCount++

        if (decRate <= this.decCount) {
          this._decWrite()
          wrote = 1
        }
      }

      // Trigger detection runs at the full sample rate
      if (this.countdown <= 0) {
        this.spp      = spp
        this.osSpp    = upsample ? 4 : spp / decRate
        this.rendered = 0

        if (type == 'free') {
          this.startPos  = this.osIndex - 1
          this.osWritten = 0
          this.countdown = Math.ceil(this.size * this.osSpp) + 1

        } else if (this._trigger(type, trigger[i], level)) {
          const deltaT    = (level - this.last) / (trigger[i] - this.last)
          const prePixels = Math.floor(
            this.size * Math.min(0.9999, Math.max(0, pretrig)))

          const trigDelta = upsample ? deltaT * upRate : deltaT / decRate
          const trigPos   = this.osIndex - 1 + trigDelta
          this.startPos   = trigPos - prePixels * this.osSpp

          // Pre-trigger pixels can be rendered immediately
          this.osWritten = prePixels * this.osSpp
          this.countdown = Math.ceil((this.size - prePixels) * this.osSpp) + 1

          // Render pre-trigger region now
          if (0 < prePixels) {
            this._render(0, prePixels)
            this.rendered = prePixels
          }
        }
      }

      // Progressive render: render newly complete pixels
      if (0 < this.countdown && wrote) {
        this.countdown  -= wrote
        this.osWritten  += wrote
        if (this.countdown < 0) this.countdown = 0

        // How many output pixels are now fully captured?
        const pixelsDone = Math.min(this.size,
          Math.floor(this.osWritten / this.osSpp))

        if (pixelsDone > this.rendered) {
          this._render(this.rendered, pixelsDone)
          this.rendered = pixelsDone
        }

        // End of capture: render any remaining pixels
        if (!this.countdown && this.rendered < this.size) {
          this._render(this.rendered, this.size)
          this.rendered = this.size
        }
      }

      this.last = trigger[i]
    }
  }
}