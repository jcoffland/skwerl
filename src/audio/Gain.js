// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {GAIN}              from '../algo/MixPan.js'
import {dbToLevel, smooth} from '../algo/util.js'


// One fader, on its own: the same port a Mix Pan channel carries and the same
// dB travel, smoothed per sample in the AMPLITUDE domain so a knob dragged end
// to end takes ~46ms rather than stepping.
//
// The snap is small where a mixer strip's is the default 0.01, which drops the
// last 1% of a fade to silence in one sample -- audible on the one component
// whose whole job is fading (see algo/util.js, smooth).
const SNAP = 1e-8


export default class Gain {
  constructor(ctx) {this.gain = new Float32Array(ctx.voices.length)}


  static get config() {
    return {
      linear: true,  // summing first changes nothing (see VoiceDomains.sums)
      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        gain:  {...GAIN},
      },

      outputs: {audio: {type: 'audio'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const output = outputs.audio[vo]
      const input  = inputs.audio[vo]
      const gainIn = inputs.gain[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const tgt  = dbToLevel(gainIn[s])
        const gain = this.gain[vo] = smooth(this.gain[vo], tgt, undefined, SNAP)

        for (let ch = 0; ch < _CHS_; ch++)
          output[ch][s] = input[ch][s] * gain
      }
    }
  }
}
