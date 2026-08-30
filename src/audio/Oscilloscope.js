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

// Pixels a trace is resampled to.  Must be a power of 2, and it is published on
// the state so the view can tell a trace of one value per pixel from one of a
// min and a max per pixel (see update, and ui/ScopeView.vue).
const OUT_SIZE = 1024


export default class Oscilloscope {
  constructor(ctx) {
    const channels     = 4
    const outSize      = OUT_SIZE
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

    // Downsampling sends a min AND a max per pixel, so the buffer is twice the
    // pixel count and the view sent is picked to match (see update).
    this.outbuf        = new Float32Array(2 * outSize * channels)
    this.outPairs      = new Uint8Array(this.outbuf.buffer)
    this.outPoints     = new Uint8Array(this.outbuf.buffer, 0, outSize * channels * 4)

    // Which inputs are wired, rebuilt per block; an unwired one is not captured
    this.chList        = []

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
          format:  'duration',
        },
        hold: {
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
          format:  'duration',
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
          format:  'duration',
        },
        // Display gain: the window is +/-1, so this is what fits a signal that
        // is not.  True geometric rather than `log`, whose shift-by-1 form put
        // unity a twentieth of the way round the knob -- here it is the middle
        // of the travel, and the same range the Signal Scope uses.
        scale: {
          scale:   'ratio',
          min:     0.001,
          max:     1000,
          default: 1,
          rest:    1,     // a multiplier rests at unity, not at its floor
        },
        sum: {
          min:     0,
          max:     1,
          default: 0,
        },
        // Holds what is on screen by blocking the trigger, not the writing:
        // the rings go on taking audio, so the capture stays where it was and
        // a zoom or a pan still reads it (see process).
        freeze: {
          min:     0,
          max:     1,
          default: 0,
        },
      },

      state: {waveform: {channels: 4, points: OUT_SIZE}},

      ui: [
        // The trigger level and the trigger itself are drawn by the view: they
        // are what a scope is, not decoration on a plot (see ui/ScopeView.vue)
        {
          state:  'waveform',
          ui:     'scopeview',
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
          r: -0.1, t: 0.3, h: 0.65, w: 0.65,
        },
        {
          input:  'hold',
          ui:     'knob',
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
          r: 0, b: 0, h: 0.4, w: 0.3,
        },
        {
          input:  'freeze',
          ui:     'button',
          icon:   'Snowflake',
          r: 0.3, b: 0, h: 0.4, w: 0.3,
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
    const ratio  = len / outSize
    const chList = this.chList
    const down   = 1 <= ratio

    // A pixel covers `ratio` samples, and past ~64Hz that is a whole cycle or
    // more -- so one value per pixel cannot describe it.  Taking the largest
    // magnitude picked the same side of the wave in every pixel whenever the
    // signal was the least bit asymmetric, and drew the positive envelope as if
    // it were the waveform.  Both bounds go out instead, and the polyline spans
    // between them, which is what a scope shows.
    const n = down ? 2 * outSize : outSize

    // Only what the newly captured samples reach is recomputed.  `start` is
    // fixed between triggers -- a pixel's sample range never moves -- and the
    // only thing `postTrigCount` changes is how far `end` has got, so every
    // pixel left of where `end` was still holds what it held.  At Time=8s that
    // is ~2 pixels of 1024 per frame against a full 1024-pixel rescan.
    //
    // Everything else in the key either moves a pixel's range or scales its
    // value, so any of it changing rebuilds the lot.
    let chMask = 0
    for (let c = 0; c < chList.length; c++) chMask |= 1 << chList[c]

    const key  = this._key
    const same = key != undefined       && key.trigPos == this.trigPos &&
      key.buf    == this.currentBuf     && key.time    == this.time    &&
      key.offset == this.offset         && key.scale   == this.scale   &&
      key.mask   == chMask              && key.end     <= end

    this._key = {trigPos: this.trigPos, buf: this.currentBuf, time: this.time,
      offset: this.offset, scale: this.scale, mask: chMask, end}

    // A pixel changed if its range holds a sample that was past `end` last time
    // and is not now.  The margin covers the rounding at both edges.
    const from = same
      ? Math.max(0, Math.floor((key.end - start) / ratio) - 1) : 0
    const to = same
      ? Math.min(outSize, Math.ceil((end - start) / ratio) + 1) : outSize

    if (down)
      for (let p = from; p < to; p++) {
        const a = Math.round(start + (p + 0) * ratio)
        const b = Math.round(start + (p + 1) * ratio)

        for (let c = 0; c < chList.length; c++) {
          const ch  = chList[c]
          const buf = chBufs[ch]
          let lo = 0, hi = 0

          for (let m = a; m < b; m++) {
            const value = end <= m ? 0 : buf[(m + size) & mask]

            if (m == a) {lo = hi = value; continue}
            if (value < lo) lo = value
            if (hi < value) hi = value
          }

          outbuf[ch * n + p * 2]     = lo * this.scale
          outbuf[ch * n + p * 2 + 1] = hi * this.scale
        }
      }

    else
      // Upsample: linear interpolation
      for (let p = from; p < to; p++) {
        const pos  = start + p * ratio
        const i0   = Math.floor(pos)
        const i1   = i0 + 1
        const frac = pos - i0

        for (let c = 0; c < chList.length; c++) {
          const ch  = chList[c]
          const buf = chBufs[ch]
          const s0  = end <= i0 ? 0 : buf[(i0 + size) & mask]
          const s1  = end <= i1 ? 0 : buf[(i1 + size) & mask]
          outbuf[ch * n + p] = (s0 + (s1 - s0) * frac) * this.scale
        }
      }

    // An unwired channel is not captured, so it draws flat rather than whatever
    // its ring last held.  Only on a rebuild: which channels are wired is in
    // the key, so while it holds these are already zero.
    if (!same)
      for (let ch = 0; ch < channels; ch++)
        if (!chList.includes(ch)) outbuf.fill(0, ch * n, ch * n + n)

    ctx.update(config.state.waveform._index,
      down ? this.outPairs : this.outPoints)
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
    const freeze    = inputs.freeze[0]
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

    // Only the wired channels are captured.  An unwired one costs two stores
    // per sample into a 4 MB ring -- the dominant cost here is memory traffic,
    // not arithmetic -- and has nothing to show for them.
    const chList  = this.chList
    chList.length = 0

    for (let ch = 0; ch < channels; ch++)
      if (inputs[`input${ch}`].connected) chList.push(ch)

    const nCh = chList.length

    // Either sum active voices or choose most recent voice
    const sumVoices = inputs.sum[0]

    for (let c = 0; c < nCh; c++) {
      const i     = chList[c]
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

    // An unwired trigger takes the first wired input, so a scope watching one
    // signal triggers on what it is drawing without a second lead.  That trace
    // is already summed or picked by voice, so this follows `sum` too.
    let trig = trigger

    if (!inputs.trigger.connected && nCh) trig = signals[chList[0]]
    else if (sumVoices) ctx.util.sumSignals(trigger, inputs.trigger, false)
    else trigger.set(inputs.trigger[ctx.lastVoice])

    const holdSamples = Math.max(hold, this.time * 0.5) * ctx.rate | 0

    for (let i = 0; i < _BLOCK_; i++) {
      // Write incoming sample to both buffers (current pauses when full).
      // Re-read per sample: a trigger below can swap them mid-block.
      const curFrozen = postMax <= this.postTrigCount
      const cur       = bufs[this.currentBuf]
      const spare     = bufs[this.currentBuf ^ 1]

      for (let c = 0; c < nCh; c++) {
        const ch = chList[c]
        const s  = signals[ch][i]
        if (!curFrozen) cur[ch][this.wrPos] = s
        spare[ch][this.wrPos] = s
      }
      this.wrPos = (this.wrPos + 1) & mask

      if (this.postTrigCount < postMax) this.postTrigCount++

      // Sample hold
      if (this.hold) this.hold--
      if (holdSamples < this.hold) this.hold = holdSamples
      if (!this.hold) this.armed = true

      // Trigger detection.  Frozen, the edge is still detected -- what it fires
      // is what is held back, so `prevTrig` stays current and running again
      // does not trigger on an edge that passed while it was stopped.
      if (this.armed && this._triggered(trigtype, trig[i], level) &&
          !freeze) {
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
