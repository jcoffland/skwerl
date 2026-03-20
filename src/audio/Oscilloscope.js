
/*
 * Oscilloscope — real-time waveform capture with stable triggering and
 *    pre-trigger buffer.
 *
 * Three stages connected by a circular intermediate buffer:
 *
 * 1. RATE CONVERSION (input → intermediate)
 *
 *    Incoming samples are either up or downsampled into a
 *    intermediate circular buffer so that there are 4 samples per
 *    output pixel, regardless of the time input. Depending on the
 *    input time, downsample by finding the most extreme value in
 *    input window or upsample using linear interpolation.
 *
 * 2. TRIGGER DETECTION (runs at full input sample rate)
 *
 *    Watches for threshold crossings on a dedicated trigger signal.
 *    Computes a sub-sample fractional crossing position, then maps
 *    that to a fractional position in the intermediate buffer.
 *    This fractional offset is carried into the renderer so that
 *    pixel bin boundaries are phase-locked to the trigger point,
 *    eliminating inter-frame jitter.
 *
 *    Modes: rising, falling, bidirectional edge, free-run.
 *
 * 3. RENDERING (intermediate → output)
 *
 *    On trigger, an output frame begins filling. The read position
 *    starts at the pretrigger offset, with the fractional residue
 *    seeding the pixel accumulator so bins they stay aligned.
 *    Each pixel scans 4 intermediate samples, keeping the
 *    peak value to preserve waveform extremes.  Rendering is
 *    progressive — it advances as new ibuf samples arrive — and
 *    re-arms the trigger once all pixels are filled.
 */


export default class Oscilloscope {
  constructor(ctx) {
    const CH          = 4
    const OUT         = 1024       // Must be a power of 2
    const IBUF        = OUT * 4

    this.CH           = CH
    this.OUT          = OUT
    this.IBUF         = IBUF
    this.IMASK        = IBUF - 1

    // Intermediate circular buffer: CH channels interleaved
    this.ibuf         = new Float32Array(IBUF * CH)
    this.iwr          = 0          // intermediate write position

    // Output buffer: CH channels × OUT samples
    this.outbuf       = new Float32Array(OUT * CH)
    this.output       = new Uint8Array(this.outbuf.buffer)

    // Rate conversion state
    this.acc          = 0          // fractional accumulator
    this.ratio        = 1          // input-to-intermediate ratio
    this.prevIn       = new Float32Array(CH)
    this.peakVal      = new Float32Array(CH)
    this.peakAbs      = new Float32Array(CH)

    // Trigger state
    this.prevTrig     = 0
    this.armed        = true
    this.trigPos      = -1         // intermediate pos of trigger
    this.trigFrac     = 0          // fractional trigger offset
    this.hold         = 0          // hold count down

    // Renderer state
    this.rendering    = false
    this.renderStart  = 0          // intermediate read start
    this.renderPos    = 0          // current intermediate read pos
    this.pixelIdx     = 0          // current output pixel
    this.pixelAcc     = 0          // samples accumulated for pixel
    this.pixelPeak    = new Float32Array(CH)
    this.pixelPeakAbs = new Float32Array(CH)

    this.iwrSnap      = 0          // iwr at start of input sample
    this.dirty        = false      // New data in output has not been sent
  }


  static get config() {
    return {
      cat:    'display',
      sink:   true,
      width:  5,
      height: 4,
      resize: {minX: 2, maxX: 20, minY: 4, maxY: 12},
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
          scale:   'log',
          min:     0.001,
          max:     8,
          default: 0.5,
        },
        hold: {
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
        },
        level: {
          min:     -1,
          max:     1,
          default: 0,
        },
        pretrig: {
          min:     0,
          max:     1,
          default: 0,
        },
        voice: {
          min:     0,
          max:     32,
          step:    1,
          default: 0,
        }
      },

      state: {waveform: {channels: 4}},

      ui: [
        {
          state:  'waveform',
          ui:     'waveform',
          markers: [
            {input: 'level',   vertical: false},
            {input: 'pretrig', vertical: true},
          ],
          x: 0,  y: 0, h: 0, w: -1
        },
        {
          input:  'trigtype',
          ui:     'select',
          x: -1, y: 0, h: 0.25
        },
        {
          input:  'time',
          ui:     'knob',
          format: 'duration',
          x: -1, y: 0.15,
        },
        {
          input:  'hold',
          ui:     'knob',
          format: 'duration',
          x: -1, y: 0.9,
        },
        {
          input:  'level',
          ui:     'knob',
          x: -1, y: 1.65
        },
        {
          input:  'pretrig',
          ui:     'knob',
          format: 'percent',
          x: -1, y: 2.4,
        },
        {
          input:  'voice',
          ui:     'knob',
          format: 'uint',
          x: -1, y: 3.15,
        },
      ]
    }
  }


  update(config, ctx) {
    if (this.dirty) ctx.update(config.state.waveform._index, this.output)
    this.dirty = false
  }


  _startRender(pretrig, trigIbufFrac) {
    // Render window starts preSamples before trigger
    const preSamples = pretrig * this.OUT * 4
    const startFrac  = trigIbufFrac - preSamples
    const startInt   = Math.floor(startFrac)

    this.renderStart = startInt
    this.renderPos   = startInt
    this.pixelIdx    = 0
    this.pixelAcc    = startFrac - startInt // Start with fractional residue
    this.rendering   = true

    this.pixelPeak.fill(0)
    this.pixelPeakAbs.fill(0)
  }


  _advanceRender() {
    if (!this.rendering) return

    const CH     = this.CH
    const OUT    = this.OUT
    const IMASK  = this.IMASK
    const ibuf   = this.ibuf
    const outbuf = this.outbuf

    // Process available intermediate samples
    while (this.renderPos < this.iwr && this.pixelIdx < OUT) {
      const rp  = this.renderPos & IMASK
      const off = rp * CH

      // Find peak samples
      for (let ch = 0; ch < CH; ch++) {
        const v = ibuf[off + ch]
        const a = v < 0 ? -v : v

        if (this.pixelPeakAbs[ch] < a) {
          this.pixelPeak[ch]    = v
          this.pixelPeakAbs[ch] = a
        }
      }

      this.renderPos++
      this.pixelAcc++

      // Render a pixel to outbuf
      if (4 <= this.pixelAcc) {
        this.dirty = true

        for (let ch = 0; ch < CH; ch++) {
          outbuf[ch * OUT + this.pixelIdx] = this.pixelPeak[ch]
          this.pixelPeak[ch] = this.pixelPeakAbs[ch] = 0
        }

        this.pixelIdx++
        this.pixelAcc -= 4
      }
    }

    // Frame complete
    if (OUT <= this.pixelIdx) this.rendering = false
  }


  process(inputs, outputs, ctx) {
    const vo = inputs.voice[0] % ctx.voices.length
    if (!ctx.voices[vo].active) return

    const trigger   = inputs.trigger[vo]
    const ins       = [inputs.input0[vo][0], inputs.input1[vo][1],
      inputs.input2[vo][0], inputs.input3[vo][1]]
    const trigtype  = inputs.trigtype
    const level     = inputs.level[vo]
    const time      = inputs.time[vo]
    const hold      = inputs.hold[vo]
    const pretrig   = inputs.pretrig[vo]

    const CH        = this.CH
    const OUT       = this.OUT
    const IMASK     = this.IMASK
    const ibuf      = this.ibuf

    // Compute rate ratio: how many input samples per
    // intermediate sample. intermediate buffer = 4 * OUT
    // samples spanning `time` seconds of input.
    const inputSamples = time * ctx.rate || 1
    const ratio        = inputSamples / (OUT * 4)
    this.ratio         = ratio
    const holdSamples  = (hold * ctx.rate) | 0

    for (let i = 0; i < _BLOCK_; i++) {
      const tv = trigger ? trigger[i] : 0

      if (1 <= ratio) { // Downsample: many inputs per intermediate sample
        // Find peak samples
        for (let ch = 0; ch < CH; ch++) {
          const s   = ins[ch][i]
          const abs = s < 0 ? -s : s

          if (this.peakAbs[ch] < abs) {
            this.peakVal[ch] = s
            this.peakAbs[ch] = abs
          }
        }

        this.acc++

        // Write peak sample to ibuf
        if (ratio <= this.acc) {
          const wp  = this.iwr & IMASK
          const off = wp * CH

          for (let ch = 0; ch < CH; ch++) {
            ibuf[off + ch]   = this.peakVal[ch]
            this.peakVal[ch] = this.peakAbs[ch] = 0
          }

          this.iwr++
          this.acc -= ratio

          this._advanceRender()
        }

      } else { // Upsample: one input produces multiple intermediate samples
        this.iwrSnap = this.iwr

        while (this.acc < 1) {
          const off = (this.iwr & IMASK) * CH

          for (let ch = 0; ch < CH; ch++) {
            const cur  = ins[ch][i]
            const prev = this.prevIn[ch]
            ibuf[off + ch] = prev + (cur - prev) * this.acc
          }

          this.iwr++
          this.acc += ratio

          this._advanceRender()
        }

        this.acc--

        for (let ch = 0; ch < CH; ch++)
          this.prevIn[ch] = ins[ch][i]
      }

      if (this.hold) this.hold--
      if (holdSamples < this.hold) this.hold = holdSamples
      if (!this.rendering && !this.hold) this.armed = true

      // Trigger detection at full input rate
      if (this.armed) {
        let fired = false

        if (trigtype == 'free') fired = true // trigger immediately
        else {
          const prev    = this.prevTrig
          const rising  = prev  < level && level <= tv
          const falling = level < prev && tv <= level

          if      (trigtype == 'rising')  fired = rising
          else if (trigtype == 'falling') fired = falling
          else fired = rising || falling

          if (fired) {
            // Sub-sample fractional crossing position
            const denom   = tv - prev
            this.trigFrac = denom !== 0 ? (level - prev) / denom : 0
          }
        }

        if (fired) {
          this.armed = false
          this.hold  = holdSamples

          // Compute trigger position in ibuf space.
          // trigFrac is [0,1) within current input sample.
          let trigIbufFrac

          if (trigtype == 'free') trigIbufFrac = this.iwr
          else if (1 <= ratio)
            // Decimation: acc counts input samples into current bin.
            // Trigger is at fractional input (acc - 1 + trigFrac) mapped to
            // ibuf.
            trigIbufFrac = this.iwr + (this.acc - 1 + this.trigFrac) / ratio
          else
            // Interpolation: iwrSnap is iwr before this input sample. trigFrac
            // within this sample maps to trigFrac/ratio intermediate samples.
            trigIbufFrac = this.iwrSnap + this.trigFrac / ratio

          this._startRender(pretrig, trigIbufFrac)
        }
      }

      this.prevTrig = tv
    }
  }
}