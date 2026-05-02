/*
 * Oscilloscope — real-time waveform capture with stable triggering.
 *
 * Each of channels channels has two circular buffers, both continuously fed
 * with incoming audio. One is "current" (holds the displayed trigger);
 * the other is the spare. A buffer is considered stale once 8s have
 * elapsed since its trigger fired — at that point it stops writing,
 * preserving its post-trigger contents.
 *
 * On a new trigger:
 *   - If the current buffer is stale (>=8s since its trigger), swap
 *     to the spare and start it fresh.
 *   - Otherwise, just update the trigger pointer in place; pre-trigger
 *     history is still intact because the buffer has been writing
 *     continuously.
 *
 * `update()` reads a [offset, offset+time] window from the current
 * buffer and resamples it into outSize pixels: peak-tracking when
 * downsampling, linear interpolation when upsampling. Source positions
 * beyond `trigPos + postTrigCount` read as zero so stale data past the
 * end of the captured window is never shown.
 *
 * Free-run mode treats every incoming sample as a trigger, which keeps
 * postTrigCount pinned at 0 and prevents swaps — the display tracks
 * "now" continuously.
 */

import {makeVector, nextPowerOf2} from '../algo/util.js'


export default class Oscilloscope {
  constructor(ctx) {
    const channels     = 4
    const outSize      = 1024       // Must be a power of 2
    const maxSecs      = 8
    const size         = nextPowerOf2(2 * maxSecs * ctx.rate)

    this.channels      = channels
    this.size          = size
    this.mask          = size - 1
    this.outSize       = outSize
    this.postMax       = maxSecs * ctx.rate

    this.trigger       = new Float32Array(_BLOCK_)
    this.signals       = makeVector(channels, _BLOCK_)
    this.bufs          = makeVector(2, channels, size)
    this.wrPos         = 0

    this.outbuf        = new Float32Array(outSize * channels)
    this.output        = new Uint8Array(this.outbuf.buffer)

    // Trigger state
    this.prevTrig      = 0
    this.armed         = true
    this.hold          = 0         // hold count down

    // Display state
    this.currentBuf    = 0         // which buffer holds the active trigger
    this.trigPos       = 0         // wrPos value when trigger fired
    this.postTrigCount = 0         // samples written since trigPos
    this.triggered     = false     // ever triggered?
    this.time          = 0.5       // stashed by process() for update()
    this.offset        = 0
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
        offset: {
          min:     -8,
          max:     8,
          default: 0,
        },
        scale: {
          scale:   'log',
          min:     0,
          max:     100000,
          default: 1,
        },
        sum: {
          min:     0,
          max:     1,
          default: 0,
        },
      },

      state: {waveform: {channels: 4}},

      ui: [
        {
          state:  'waveform',
          ui:     'waveform',
          markers: [
            {input: 'level', vertical: false},
          ],
          l: 0, t: 0, b: 0, r: 0.7
        },
        {
          input:  'trigtype',
          ui:     'select',
          r: -0.1, t: 0, h: 0.25, w: 0.75,
        },
        {
          input:  'time',
          ui:     'knob',
          format: 'duration',
          r: -0.1, t: 0.3, h: 0.65, w: 0.65,
        },
        {
          input:  'hold',
          ui:     'knob',
          format: 'duration',
          r: -0.1, t: 0.95, h: 0.65, w: 0.65,
        },
        {
          input:  'level',
          ui:     'knob',
          r: -0.1, t: 1.6, h: 0.65, w: 0.65,
        },
        {
          input:  'offset',
          ui:     'knob',
          format: 'duration',
          r: -0.1, t: 2.25, h: 0.65, w: 0.65,
        },
        {
          input:  'scale',
          ui:     'knob',
          r: -0.1, t: 2.9, h: 0.65, w: 0.65,
        },
        {
          input:  'sum',
          ui:     'button',
          icon:   'sum',
          r: 0.05, b: 0, h: 0.4, w: 0.4,
        },
      ]
    }
  }


  update(config, ctx) {
    if (!this.triggered) return

    const channels = this.channels
    const size     = this.size
    const mask     = this.mask
    const outSize  = this.outSize
    const outbuf   = this.outbuf
    const chBufs   = this.bufs[this.currentBuf]

    // Read window in input-sample space
    // offset shifts the trigger point on the screen
    const len   = Math.round(this.time   * ctx.rate)
    const off   = Math.round(this.offset * ctx.rate)
    const start = this.trigPos - off - len * 0.5
    const end   = this.trigPos + this.postTrigCount
    const ratio = len / outSize

    if (1 <= ratio) {
      // Downsample: Find extreme values within each pixel's window
      for (let p = 0; p < outSize; p++) {
        const a = Math.round(start + (p + 0) * ratio)
        const b = Math.round(start + (p + 1) * ratio)

        for (let ch = 0; ch < channels; ch++) {
          const buf   = chBufs[ch]
          let peak    = 0
          let extreme = 0

          for (let n = a; n < b; n++) {
            const value = end <= n ? 0 : buf[(n + size) & mask]
            const abs   = value < 0 ? -value : value

            if (extreme < abs) {
              peak    = value
              extreme = abs
            }
          }

          outbuf[ch * outSize + p] = peak * this.scale
        }
      }

    } else {
      // Upsample: linear interpolation
      for (let p = 0; p < outSize; p++) {
        const pos  = start + p * ratio
        const i0   = Math.floor(pos)
        const i1   = i0 + 1
        const frac = pos - i0

        for (let ch = 0; ch < channels; ch++) {
          const buf = chBufs[ch]
          const s0  = end <= i0 ? 0 : buf[(i0 + size) & mask]
          const s1  = end <= i1 ? 0 : buf[(i1 + size) & mask]
          outbuf[ch * outSize + p] = (s0 + (s1 - s0) * frac) * this.scale
        }
      }
    }

    ctx.update(config.state.waveform._index, this.output)
  }


  _triggered(type, curTrig, level) {
    const prev    = this.prevTrig
    this.prevTrig = curTrig

    if (type == 'free') return true

    const rising  = prev  <= level && level   < curTrig
    const falling = level <= prev  && curTrig < level

    if (type == 'rising')  return rising
    if (type == 'falling') return falling
    return rising || falling
  }


  process(inputs, outputs, ctx) {
    const trigtype  = inputs.trigtype
    const level     = inputs.level[0]
    const hold      = inputs.hold[0]
    const channels  = this.channels
    const mask      = this.mask
    const postMax   = this.postMax
    const trigger   = this.trigger
    const signals   = this.signals
    const bufs      = this.bufs

    // Stash values for update()
    this.time   = inputs.time[0]
    this.offset = inputs.offset[0]
    this.scale  = inputs.scale[0]

    // Either sum active voices or choose most recent voice
    const sumVoices = inputs.sum[0]
    if (sumVoices) ctx.util.sumSignals(trigger, inputs.trigger, false)
    else trigger.set(inputs.trigger[ctx.lastVoice])

    for (let i = 0; i < channels; i++) {
      const input = inputs[`input${i}`]

      if (sumVoices) {
        for (let vo = 0; vo < ctx.voices.length; vo++) {
          if (!vo) signals[i].fill(0)

          if (ctx.voices[vo].active)
            for (let s = 0; s < _BLOCK_; s++)
              signals[i][s] += input[vo][i & 1][s]
        }

      } else signals[i].set(input[ctx.lastVoice][i & 1])
    }

    const holdSamples = Math.max(hold, this.time * 0.5) * ctx.rate | 0

    for (let i = 0; i < _BLOCK_; i++) {
      // Write incoming sample to both buffers (current pauses when full)
      const curFrozen = postMax <= this.postTrigCount
      for (let ch = 0; ch < channels; ch++) {
        const s = signals[ch][i]
        if (!curFrozen) bufs[this.currentBuf][ch][this.wrPos] = s
        bufs[this.currentBuf ^ 1][ch][this.wrPos] = s
      }
      this.wrPos = (this.wrPos + 1) & mask

      if (this.postTrigCount < postMax) this.postTrigCount++

      // Sample hold
      if (this.hold) this.hold--
      if (holdSamples < this.hold) this.hold = holdSamples
      if (!this.hold) this.armed = true

      // Trigger detection
      if (this.armed && this._triggered(trigtype, trigger[i], level)) {
        this.armed = false
        this.hold  = holdSamples

        // Swap buffers only if current is stale
        if (postMax <= this.postTrigCount) this.currentBuf ^= 1
        this.trigPos       = this.wrPos
        this.postTrigCount = 0
        this.triggered     = true
      }
    }
  }
}
