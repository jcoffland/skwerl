// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {hold} from '../algo/meter.js'


export default class Meter {
  constructor(ctx) {
    this.levels = new Float32Array(ctx.voices.length * _CHS_)
    this.outbuf = new Uint8Array(this.levels.buffer)
    this.blk    = new Float32Array(_CHS_)   // this block's, before release
  }


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      // The plan is walked back from the sinks, so without this a Meter with
      // its output left unwired -- a TAP, which is what a meter invites -- is
      // never in it and both ladders stay black.  The cost is the pass-through
      // copy below going nowhere in that case.
      sink:    true,

      inputs:  {audio: {type: 'audio', bypass: 'audio'}},
      outputs: {audio: {type: 'audio'}},
      state:   {levels: {}},
}
  }


  update(config, ctx) {ctx.update(config.state.levels._index, this.outbuf)}


  process(inputs, outputs, ctx) {
    const blk = this.blk
    blk.fill(0)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let ch = 0; ch < _CHS_; ch++) {
        const block = inputs.audio[vo][ch]
        outputs.audio[vo][ch].set(block)

        let sum = 0
        for (let i = 0; i < _BLOCK_; i++)
          sum += block[i] * block[i]

        blk[ch] += Math.sqrt(sum / _BLOCK_)
      }
    }

    // Released rather than replaced: what the UI sees is one 2.7ms block out of
    // every 67ms, and a transient has to outlive that gap (see algo/meter.js)
    const scale = 1 / Math.sqrt(ctx.voices.length)
    for (let ch = 0; ch < _CHS_; ch++)
      this.levels[ch] = hold(this.levels[ch], blk[ch] * scale)
  }
}
