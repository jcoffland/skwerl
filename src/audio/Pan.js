// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {smooth} from '../algo/util.js'


// A balance, not a pan, and the same one a Mix Pan channel has: the far
// channel is multiplied by (1-|pan|)² and the near one is left alone, so the
// centre costs nothing and nothing crosses over.
//
// Smoothed per sample, with a snap small enough that arriving at a hard pan
// does not step the far channel (see algo/util.js, smooth).
const SNAP = 1e-8


export default class Pan {
  constructor(ctx) {this.pan = new Float32Array(ctx.voices.length)}


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        pan:   {type: 'signal', min: -1, max: 1, default: 0,
          format: 'percent'},
      },

      outputs: {audio: {type: 'audio'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const output = outputs.audio[vo]
      const input  = inputs.audio[vo]
      const panIn  = inputs.pan[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const pan   = this.pan[vo] =
          smooth(this.pan[vo], panIn[s], undefined, SNAP)
        const drop  = 1 - Math.abs(pan)
        const curve = drop * drop

        for (let ch = 0; ch < _CHS_; ch++) {
          const balance = Math.min(1.0, ((ch & 1) == pan < 0) ? curve : 1)
          output[ch][s] = input[ch][s] * balance
        }
      }
    }
  }
}
