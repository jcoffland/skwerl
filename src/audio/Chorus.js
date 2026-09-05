import MultiDelay from '../algo/MultiDelay.js'
import {sinLUT, makeVector, smooth} from '../algo/util.js'

// util's shared table, which takes radians.  Math.sin per line per sample is
// most of what this component would otherwise cost, and an LFO has to be
// smooth rather than pure -- which is what a table is for.
const TAU = 2 * Math.PI

const MAX_LINES = 4
const MAX_TIME  = 0.05     // s, the longest base delay
const MAX_DEPTH = 0.02     // s, the widest sweep either side of it
const MIN_TIME  = 2e-4     // ...and the closest a head may come to the writer
const BUFFER    = MAX_TIME + MAX_DEPTH + 0.01

// How close a smoother comes before it is simply set.  `smooth`'s own default
// of 0.01 is no use to either thing smoothed here: a base delay differs from
// its target by less than that with the knob swung end to end, so the smoother
// would never run at all, and on a line's gain it drops the last 1% of a fade
// in one sample, which is the click.  Inaudible on both -- a ten-thousandth of
// a sample of delay -- and setting rather than converging forever is what
// keeps a value on its way to zero out of denormals.
const SNAP = 1e-8

// Where each line sits in the cycle.  Over HALF of it, because the two
// channels are half a cycle apart: eight (line, channel) pairs then spread
// evenly over the whole cycle with none of them coinciding.  Spreading the
// lines over the full cycle instead puts line 0's left channel on exactly line
// 2's right, which is two heads reading the same delay.
//
// Keyed off MAX_LINES rather than the live count, so changing `lines` does not
// move the lines that were already sounding.
const OFFSET = Float64Array.from({length: MAX_LINES},
  (_, l) => l / (2 * MAX_LINES))


// Chorus: several delay heads sweeping around a short base delay, the two
// channels always half a cycle apart.
//
// What makes it wide is that the sweep is ANTI-PHASE across the channels: at
// any moment the left head is as far ahead of the base delay as the right one
// is behind, so the two channels disagree about pitch and about time, which is
// the pair of cues the ear reads as width.  A chorus modulated in phase is a
// vibrato.
//
// It flanges too, being the same machine: bring `time` down towards a
// millisecond and put `feedback` up, and the sweeping comb is a flanger.
//
// The heads are read with `'exact'` slew -- no slew limiting at all.  A head
// being swept on purpose wants the time it is given taken literally; a
// one-pole chasing the sweep both lags it and shallows it, which is a depth
// knob that does not reach what it says (see MultiDelay.process).  What that
// leaves exposed is a KNOB's own step, which times() smooths off before the
// sweep is added to it.
export default class Chorus {
  constructor(ctx) {
    this.mdelay = new Array(ctx.voices.length)
    this.phase  = new Float64Array(ctx.voices.length)

    // The base delay and the sweep width, smoothed per sample.  A knob writes
    // a STEP -- one value across the whole block -- and with the heads read
    // exactly, a step in either of these is the read head teleporting.  NaN is
    // "not seeded yet"; see times().
    this.sTime  = new Float64Array(ctx.voices.length).fill(NaN)
    this.sDepth = new Float64Array(ctx.voices.length)

    // Per line, per channel: the times asked for and the repeats that come
    // back.  `fbk` points at the feedback port's own buffer rather than
    // holding one -- every line and channel feeds back by the same amount.
    this.dly = Array.from({length: MAX_LINES}, () => makeVector(_CHS_, _BLOCK_))
    this.wet = Array.from({length: MAX_LINES}, () => makeVector(_CHS_, _BLOCK_))
    this.fbk = Array.from({length: MAX_LINES}, () => new Array(_CHS_))

    // A line's gain, smoothed per sample.  `lines` is a count, so a line
    // arriving or leaving is a whole delay head appearing at full level: what
    // the count changes is where each gain is HEADED, and the smoother is what
    // stops that being a click.
    this.gain = Array.from({length: ctx.voices.length},
      () => new Float64Array(MAX_LINES))

    // ...and that ramp over the block, which both channels read
    this.g    = Array.from({length: MAX_LINES},
      () => new Float64Array(_BLOCK_))
    this.norm = new Float64Array(_BLOCK_)

    for (let vo = 0; vo < ctx.voices.length; vo++)
      this.mdelay[vo] = new MultiDelay(BUFFER, MAX_LINES, ctx.rate)
  }


  static get config() {
    return {
      name:   'Chorus',
      cat:    'delay',
      width:  3,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},

        rate: {
          type:    'signal',
          scale:   'log',
          min:     0.02,
          max:     10,
          default: 0.6,
          format:  'freq',
        },

        depth: {
          type:    'signal',
          scale:   'linear',
          min:     0,
          max:     MAX_DEPTH,
          default: 0.004,
          format:  'duration',
        },

        time: {
          type:    'signal',
          scale:   'log',
          min:     0.0005,
          max:     MAX_TIME,
          default: 0.014,
          format:  'duration',
        },

        lines: {
          type:    'scalar',
          scale:   'linear',
          min:     1,
          max:     MAX_LINES,
          step:    1,
          default: 3,
          format:  'int',
        },

        feedback: {
          type:    'signal',
          min:     0,
          max:     0.95,
          default: 0,
          format:  'percent',
        },

        mix: {
          type:    'signal',
          min:     0,
          max:     1,
          default: 0.5,
          format:  'percent',
        },
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'rate',  ui: 'knob', l: 0, t: 0, w: 1, h: 1},
        {input: 'depth', ui: 'knob', l: 1, t: 0, w: 1, h: 1},
        {input: 'time',  ui: 'knob', l: 2, t: 0, w: 1, h: 1},
        {input: 'lines', ui: 'knob', l: 0, t: 1, w: 1, h: 1},
        {input: 'feedback', ui: 'knob', l: 1, t: 1, w: 1, h: 1},
        {input: 'mix',   ui: 'knob', l: 2, t: 1, w: 1, h: 1},
      ],
    }
  }


  // Every line's time for the block, and the LFO phase left where it ended.
  //
  // One table read per line per sample, and the right channel is its negative:
  // half a cycle apart IS a negated sine, so the anti-phase costs nothing.
  //
  // The base and the width are smoothed; the sweep laid over them is not.  A
  // head swept on purpose is what exact reading is for, and a knob being
  // turned is not that.
  times(inputs, vo, rate) {
    const rIn = inputs.rate[vo]
    const dIn = inputs.depth[vo]
    const tIn = inputs.time[vo]
    const inv = 1 / rate
    let ph    = this.phase[vo]
    let time  = this.sTime[vo]
    let depth = this.sDepth[vo]

    // Seeded from the block rather than started at zero, which would put the
    // head on the write pointer and glide it out to the delay it was asked for
    if (Number.isNaN(time)) {time = tIn[0]; depth = dIn[0]}

    for (let s = 0; s < _BLOCK_; s++) {
      ph += rIn[s] * inv
      if (1 <= ph) ph -= Math.floor(ph)

      time  = smooth(time,  tIn[s], undefined, SNAP)
      depth = smooth(depth, dIn[s], undefined, SNAP)

      for (let l = 0; l < MAX_LINES; l++) {
        const at    = ph + OFFSET[l]
        const sweep = depth * sinLUT.get((at < 1 ? at : at - 1) * TAU)

        const a = time + sweep
        const b = time - sweep

        this.dly[l][0][s] = a < MIN_TIME ? MIN_TIME : a
        this.dly[l][1][s] = b < MIN_TIME ? MIN_TIME : b
      }
    }

    this.phase[vo]  = ph
    this.sTime[vo]  = time
    this.sDepth[vo] = depth
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) {
        this.mdelay[vo].reset()
        this.sTime[vo] = NaN   // ...so a knob moved while it was silent is
        continue               // where the head starts, not where it glides to
      }

      const fbIn  = inputs.feedback[vo]
      const mix   = inputs.mix[vo]
      const gain  = this.gain[vo]
      const lines = Math.round(inputs.lines[vo])

      for (let l = 0; l < MAX_LINES; l++)
        this.fbk[l][0] = this.fbk[l][1] = fbIn

      this.times(inputs, vo, ctx.rate)

      this.mdelay[vo].process(inputs.audio[vo], this.wet, this.dly, this.fbk,
        [], 'cubic', 'exact', 15000)

      // The gains, and what to normalize by: ahead of the channels, because
      // both of them read the same ramp.  Smoothing inside the channel loop
      // leaves the right channel reading whatever the left one finished on,
      // which is a channel imbalance for as long as a fade lasts.
      for (let s = 0; s < _BLOCK_; s++) {
        let sum = 0

        // ...and all the way to the end of the fade, not to within `smooth`'s
        // default 1%: a line that stops 0.01 short and is then set is a step
        for (let l = 0; l < MAX_LINES; l++) {
          const to = l < lines ? 1 : 0
          const g  = gain[l] = smooth(gain[l], to, undefined, SNAP)
          this.g[l][s] = g
          sum += g
        }

        // Power normalized by the lines that are actually up, so a count that
        // changes does not change the level of what was already there.  Below
        // one line's worth there is nothing to share out, and dividing by the
        // root of it would turn a line fading in into a line fading UP.
        this.norm[s] = 1 < sum ? 1 / Math.sqrt(sum) : 1
      }

      for (let ch = 0; ch < _CHS_; ch++) {
        const dry = inputs.audio[vo][ch]
        const out = outputs.audio[vo][ch]

        for (let s = 0; s < _BLOCK_; s++) {
          let wet = 0

          for (let l = 0; l < MAX_LINES; l++)
            wet += this.wet[l][ch][s] * this.g[l][s]

          wet *= this.norm[s]
          out[s] = dry[s] + (wet - dry[s]) * mix[s]
        }
      }
    }
  }
}
