// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {LUT, smooth} from './util.js'
import {hold}        from './meter.js'


// One fader's input, shared with the Console it grew into.  A fader rests at
// silence rather than at unity: that is what its fill is drawn from and where
// `scale` modulation departs from (see portCurve.rest).  -60 dB is the floor
// the gain LUT zeroes at, so resting there really is off.
export const GAIN =
  {type: 'signal', min: -60, max: 20, default: 0, rest: -60, format: 'db'}


// Whether a port holds one value all block
export const flat = a => {
  const x = a[0]
  for (let s = 1; s < _BLOCK_; s++) if (a[s] !== x) return false
  return true
}


// The summing, and nothing else: `n` is how many channels it is BUILT for, and
// `this.strips` how many of those are in use.  Both components that wear this
// grow a strip at a time, so they build it at the maximum and say what they are
// counting (see audio/MixPan.js and audio/Console.js, and engine/strips.js for
// what a strip costs).
//
// No config here.  What the ports are called, what a channel looks like and
// what else is on the face are the component's, and the two answer differently
// -- a Console has a master and this has not.
export default n => {
  const INPUTS = n

  class MixPan {
    // `meter` gives every input a post-fader RMS level, filled as the mix is
    // made: the sum is the only place an input's own contribution exists, and
    // only one sample at a time.  Each level is laid out as the Meter
    // component's state is, so the same view draws them with nothing added --
    // see Console, which appends the master's.
    constructor(ctx, meter) {
      // How many inputs to mix.  All of them, unless the component says
      // otherwise: a Console's strips are created as they are counted, so past
      // the last one there is no port to read (see engine/strips.js).
      this.strips = INPUTS
      this.dbLUT  = new LUT(x => x <= -60 ? 0 : Math.pow(10, x / 20), -60, 20)
      this.pan    = new Float32Array(ctx.voices.length * INPUTS)
      this.gain   = new Float32Array(ctx.voices.length * INPUTS)
      this.levels = null
      this.sums   = null   // one input's squares, while it is being mixed
      this.blk    = null   // every input's level for this block, before release

      if (meter) {
        this.levels =
          Array.from({length: INPUTS}, () => new Float32Array(_CHS_))
        this.sums = new Float32Array(_CHS_)
        this.blk  = new Float32Array(INPUTS * _CHS_)
      }
    }


    process(inputs, outputs, ctx) {
      const sums  = this.sums   // null unless metering
      const blk   = this.blk
      const scale = sums ? 1 / Math.sqrt(ctx.voices.length) : 0

      if (blk) blk.fill(0)

      const n = this.strips

      let isSolo = false
      for (let i = 0; i < n; i++)
        if (1 < INPUTS && inputs[`solo${i}`][0]) isSolo = true

      for (let vo = 0; vo < ctx.voices.length; vo++) {
        if (!ctx.voices[vo].active) continue

        const output = outputs.audio[vo]

        for (let ch = 0; ch < _CHS_; ch++)
          output[ch].fill(0)

        for (let i = 0; i < n; i++) {
          if (!inputs[`audio${i}`].connected) continue

          const enable = inputs[`enable${i}`][vo]
          const solo   = 1 < INPUTS ? inputs[`solo${i}`][vo] : false
          const off    = !solo && (!enable || isSolo)

          const input  = inputs[`audio${i}`][vo]
          const gainIn = inputs[`gain${i}`][vo]
          const panIn  = inputs[`pan${i}`][vo]

          if (sums) sums.fill(0)

          // Settled and held: the gain and pan are the same all block and near
          // enough that the smoothing snaps to them, so the strip is one gain a
          // channel, worked out once -- and nothing at all where that gain is
          // zero.  The same arithmetic as below, in the same order, so the same
          // samples.
          const vi    = INPUTS * vo + i
          const gain0 = off ? 0 : this.dbLUT.get(gainIn[0])
          const pan0  = panIn[0]

          if (smooth(this.gain[vi], gain0) === gain0 &&
            smooth(this.pan[vi], pan0) === pan0 &&
            (off || flat(gainIn)) && flat(panIn)) {
            this.gain[vi] = gain0
            this.pan[vi]  = pan0
            if (!gain0) continue
            const drop  = 1 - Math.abs(pan0)
            const curve = drop * drop

            for (let ch = 0; ch < _CHS_; ch++) {
              const balance = Math.min(1.0, ((ch & 1) == pan0 < 0)? curve : 1)
              const inp = input[ch], out = output[ch]

              for (let s = 0; s < _BLOCK_; s++) {
                const v = inp[s] * gain0 * balance
                out[s] += v
                if (sums) sums[ch] += v * v
              }
            }

          } else for (let s = 0; s < _BLOCK_; s++) {
            const gainTgt = off ? 0 : this.dbLUT.get(gainIn[s])
            const panTgt  = panIn[s]

            const gain  = this.gain[vi] = smooth(this.gain[vi], gainTgt)
            const pan   = this.pan[vi]  = smooth(this.pan[vi],  panTgt)
            const drop  = 1 - Math.abs(pan)
            const curve = drop * drop

            for (let ch = 0; ch < _CHS_; ch++) {
              const balance = Math.min(1.0, ((ch & 1) == pan < 0)? curve : 1)
              const v = input[ch][s] * gain * balance
              output[ch][s] += v
              if (sums) sums[ch] += v * v
            }
          }

          // This voice's share of the input's level, summed across the voices
          // exactly as a master meter over the mix is (see Console)
          if (blk)
            for (let ch = 0; ch < _CHS_; ch++)
              blk[i * _CHS_ + ch] += Math.sqrt(sums[ch] / _BLOCK_) * scale
        }
      }

      // Released rather than replaced, so a transient is still there when the
      // UI next looks -- an unconnected input just fades out
      if (blk)
        for (let i = 0; i < n; i++) {
          const level = this.levels[i]
          for (let ch = 0; ch < _CHS_; ch++)
            level[ch] = hold(level[ch], blk[i * _CHS_ + ch])
        }
    }
  }

  return MixPan
}