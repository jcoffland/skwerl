export default class Oscilloscope {
  constructor(ctx) {
    const CH = 4
    const OUT = 1024
    const IBUF = OUT * 4

    this.CH = CH
    this.OUT = OUT
    this.IBUF = IBUF
    this.IMASK = IBUF - 1

    // Intermediate circular buffer: CH channels interleaved
    this.ibuf = new Float32Array(IBUF * CH)
    this.iwr = 0;            // intermediate write position

    // Output buffer: CH channels × OUT samples
    this.outbuf = new Float32Array(OUT * CH)
    this.output = new Uint8Array(this.outbuf.buffer)

    // Rate conversion state
    this.acc = 0;            // fractional accumulator
    this.ratio = 1;          // input-to-intermediate ratio
    this.prevIn = new Float32Array(CH)
    this.peakVal = new Float32Array(CH)
    this.peakAbs = new Float32Array(CH)

    // Trigger state
    this.prevTrig = 0
    this.armed = true
    this.trigPos = -1;       // intermediate pos of trigger
    this.trigFrac = 0;       // fractional trigger offset

    // Renderer state
    this.rendering = false
    this.renderStart = 0;    // intermediate read start
    this.renderPos = 0;      // current intermediate read pos
    this.pixelIdx = 0;       // current output pixel
    this.pixelAcc = 0;       // samples accumulated for pixel
    this.pixelPeak = new Float32Array(CH)
    this.pixelPeakAbs = new Float32Array(CH)

    this.sampleRate = ctx.sampleRate || 44100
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


  update(config, ctx) {ctx.update(config.state.waveform._index, this.output)}


  _startRender(pretrig) {
    const OUT = this.OUT
    const preSamples = (pretrig * OUT * 4) | 0
    // Start reading from preSamples before current write
    this.renderStart = this.iwr - preSamples
    this.renderPos = this.renderStart
    this.pixelIdx = 0
    this.pixelAcc = 0
    this.rendering = true
    for (let c = 0; c < this.CH; c++) {
      this.pixelPeak[c] = 0
      this.pixelPeakAbs[c] = 0
    }
  }


  _advanceRender() {
    if (!this.rendering) return

    const CH = this.CH
    const OUT = this.OUT
    const IMASK = this.IMASK
    const ibuf = this.ibuf
    const outbuf = this.outbuf

    // Process available intermediate samples
    while (this.renderPos < this.iwr
           && this.pixelIdx < OUT) {
      const rp = this.renderPos & IMASK
      const off = rp * CH

      for (let c = 0; c < CH; c++) {
        const v = ibuf[off + c]
        const a = v < 0 ? -v : v
        if (this.pixelPeakAbs[c] < a) {
          this.pixelPeak[c] = v
          this.pixelPeakAbs[c] = a
        }
      }

      this.renderPos++
      this.pixelAcc++

      if (4 <= this.pixelAcc) {
        const px = this.pixelIdx
        for (let c = 0; c < CH; c++) {
          outbuf[c * OUT + px] = this.pixelPeak[c]
          this.pixelPeak[c] = 0
          this.pixelPeakAbs[c] = 0
        }
        this.pixelIdx++
        this.pixelAcc = 0
      }
    }

    // Frame complete
    if (OUT <= this.pixelIdx) {
      this.rendering = false
      this.armed = true
    }
  }


  process(inputs, outputs, ctx) {
    const trigger = inputs.trigger[0]
    const ins = [inputs.input0[0][0], inputs.input1[0][1],
                 inputs.input2[0][0], inputs.input3[0][1]]
    const trigtype = inputs.trigtype | 0
    const level = inputs.level[0]
    const time = inputs.time[0]
    const pretrig = inputs.pretrig[0]
    const sr = this.sampleRate
    const CH = this.CH
    const OUT = this.OUT
    const IMASK = this.IMASK
    const ibuf = this.ibuf
    const blockSize = trigger ? trigger.length : 128

    // Compute rate ratio: how many input samples per
    // intermediate sample. intermediate buffer = 4 * OUT
    // samples spanning `time` seconds of input.
    const inputSamples = time * sr
    const ratio = inputSamples / (OUT * 4)
    this.ratio = ratio

    for (let i = 0; i < blockSize; i++) {
      const tv = trigger ? trigger[i] : 0
      const ch0 = ins[0] ? ins[0][i] : 0
      const ch1 = ins[1] ? ins[1][i] : 0
      const ch2 = ins[2] ? ins[2][i] : 0
      const ch3 = ins[3] ? ins[3][i] : 0

      if (1 <= ratio) {
        // Decimation: many inputs per intermediate sample.
        // Track peak (max abs) across the window.
        const a0 = ch0 < 0 ? -ch0 : ch0
        const a1 = ch1 < 0 ? -ch1 : ch1
        const a2 = ch2 < 0 ? -ch2 : ch2
        const a3 = ch3 < 0 ? -ch3 : ch3
        if (this.peakAbs[0] < a0)
          { this.peakVal[0] = ch0; this.peakAbs[0] = a0; }
        if (this.peakAbs[1] < a1)
          { this.peakVal[1] = ch1; this.peakAbs[1] = a1; }
        if (this.peakAbs[2] < a2)
          { this.peakVal[2] = ch2; this.peakAbs[2] = a2; }
        if (this.peakAbs[3] < a3)
          { this.peakVal[3] = ch3; this.peakAbs[3] = a3; }

        this.acc += 1
        if (ratio <= this.acc) {
          const wp = this.iwr & IMASK
          const off = wp * CH
          ibuf[off]     = this.peakVal[0]
          ibuf[off + 1] = this.peakVal[1]
          ibuf[off + 2] = this.peakVal[2]
          ibuf[off + 3] = this.peakVal[3]
          this.iwr++
          this.acc -= ratio
          this.peakVal[0] = 0; this.peakAbs[0] = 0
          this.peakVal[1] = 0; this.peakAbs[1] = 0
          this.peakVal[2] = 0; this.peakAbs[2] = 0
          this.peakVal[3] = 0; this.peakAbs[3] = 0

          this._advanceRender()
        }
      } else {
        // Interpolation: one input produces multiple
        // intermediate samples.
        const step = ratio;  // < 1
        while (this.acc < 1) {
          const t = this.acc
          const wp = this.iwr & IMASK
          const off = wp * CH
          ibuf[off]     = this.prevIn[0]
            + (ch0 - this.prevIn[0]) * t
          ibuf[off + 1] = this.prevIn[1]
            + (ch1 - this.prevIn[1]) * t
          ibuf[off + 2] = this.prevIn[2]
            + (ch2 - this.prevIn[2]) * t
          ibuf[off + 3] = this.prevIn[3]
            + (ch3 - this.prevIn[3]) * t
          this.iwr++
          this.acc += step

          this._advanceRender()
        }
        this.acc -= 1
        this.prevIn[0] = ch0
        this.prevIn[1] = ch1
        this.prevIn[2] = ch2
        this.prevIn[3] = ch3
      }

      // --- Trigger detection at full input rate ---
      if (this.armed) {
        let fired = false
        // trigtype: 0=rising, 1=falling, 2=edge, 3=free
        if (trigtype === 3) {
          // Free-run: trigger immediately
          fired = true
        } else {
          const prev = this.prevTrig
          const rising = prev < level && level <= tv
          const falling = level < prev && tv <= level
          if (trigtype === 0)
            fired = rising
          else if (trigtype === 1)
            fired = falling
          else
            fired = rising || falling

          if (fired) {
            // Sub-sample fractional crossing position
            const denom = tv - prev
            this.trigFrac = denom !== 0
              ? (level - prev) / denom : 0
          }
        }

        if (fired) {
          this.armed = false
          this._startRender(pretrig)
        }
      }
      this.prevTrig = tv
    }
  }
}