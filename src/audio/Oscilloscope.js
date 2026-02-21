// Oscilloscope.js

const TRIGGER = 0
const SAMPLE  = 1
const SEND    = 2


export default class Oscilloscope {
  constructor() {
    this.channels   = 4
    this.maxSamples = 1 << 16
    this.samples    = 0
    this.outLength  = 256
    this.state      = TRIGGER
    this.index      = 0
    this.last       = 0
    this.output     = new Float32Array(this.channels * this.outLength)
    this.outbuf     = new Uint8Array(this.output.buffer)
    this.buffers    = []

    for (let i = 0; i < this.channels; i++)
      this.buffers.push(new Float32Array(this.maxSamples))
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
        audio0:  {kind: 'audio'},
        audio1:  {kind: 'audio'},
        audio2:  {kind: 'audio'},
        audio3:  {kind: 'audio'},
        time:    {
          kind:   'control',
          format: 'duration',
          type:   'log',
          min:    0.0001,
          max:    1,
        }
      },

      state: {waveform: {kind: 'waveform'}}
    }
  }


  resample(input, inLen, inOff, output, outLen, outOff) {
    if (outLen <= inLen) {
      // Down sample with min-max (Decimation)
      const samplesPerPixel = inLen / outLen
      for (let i = 0; i < outLen; i++) {
        const start = Math.floor(i * samplesPerPixel)
        const end   = Math.floor((i + 1) * samplesPerPixel)

        let max = -1.0, min = 1.0
        for (let j = start; j < end; j++) {
          if (max < input[inOff + j]) max = input[inOff + j]
          if (input[inOff + j] < min) min = input[inOff + j]
        }

        // Use max value
        output[outOff + i] = Math.abs(min) < Math.abs(max) ? max : min
      }

    } else {
      // Up sample with linear interpolation
      const factor = (inLen - 1) / (outLen - 1)
      for (let i = 0; i < outLen; i++) {
        const fIndex = i * factor
        const iLow   = Math.floor(fIndex)
        const iHigh  = Math.min(iLow + 1, inLen - 1)
        const weight = fIndex - iLow

        output[outOff + i] =
          input[inOff + iLow] * (1 - weight) + input[inOff + iHigh] * weight
      }
    }
  }


  update(config, ctx) {
    if (this.state != SEND) return
    this.state = TRIGGER

    for (let c = 0; c < this.channels; c++)
      this.resample(this.buffers[c], this.samples, 0,
        this.output, this.outLength, c * this.outLength)

    ctx.update(config.state.waveform.index, this.outbuf)
  }


  process(inputs, outputs, ctx) {
    const trigger = inputs.trigger

    for (let i = 0; i < 128; i++) {
      // rising-edge
      if (this.state == TRIGGER && this.last <= 0 && 0 < trigger[i]) {
        this.state    = SAMPLE
        this.index    = 0
        const time    = Math.max(0.0001, inputs.time[0])
        const samples = Math.round(time * ctx.rate)
        this.samples  = Math.min(this.maxSamples, Math.max(8, samples))
      }

      if (this.state == SAMPLE) {
        const index = this.index++
        if (this.samples <= this.index) this.state = SEND

        // store channels
        for (let c = 0; c < this.channels; c++)
          this.buffers[c][index] = inputs[`audio${c}`][0][i]
      }

      this.last = trigger[i]
    }
  }
}
