// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Delay, {delayPorts, delayUI, MAX_DELAY} from './Delay.js'
import {beatsFor}                              from '../engine/MusicalTime.js'


// A Delay whose times are note divisions of the transport tempo instead of
// seconds.  The DSP is Delay's, unchanged; only the times differ -- the beats a
// division is worth become seconds at the tempo of each sample, so a tempo
// change moves the read head as a delay-time knob would, MultiDelay slew
// limiting it (see `smooth`).

export default class Echo extends Delay {
  constructor(ctx) {
    super(ctx)

    for (let ch = 0; ch < _CHS_; ch++)
      this.dly[ch] = new Float32Array(_BLOCK_)
  }


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      // ...near enough: its feedback is soft-clipped, so a sum is shaped a
      // little differently than its voices one by one -- as any bus echo is
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        divL:  {type: 'enum', choices: ['<divisions>'], default: '1/4'},
        divR:  {type: 'enum', choices: ['<divisions>'], default: '1/4'},
        ...delayPorts(),
      },

      outputs: {
        audio: {type: 'audio'}
      },

}
  }


  // The times are the same for every voice, so they are made once per block.
  // An unknown division holds the head at zero rather than passing a NaN into
  // the delay line.
  process(inputs, outputs, ctx) {
    for (let ch = 0; ch < _CHS_; ch++) {
      const secs = 60 * (beatsFor(ch & 1 ? inputs.divR : inputs.divL) || 0)
      const out  = this.dly[ch]

      for (let s = 0; s < _BLOCK_; s++)
        out[s] = Math.min(secs / ctx.bpm[s], MAX_DELAY)
    }

    super.process(inputs, outputs, ctx)
  }


  times() {return this.dly}
}
