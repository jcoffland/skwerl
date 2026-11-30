// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {LUT, smooth} from '../algo/util.js'


// Equal-power crossfade.  One curve does both sides: sin((x + 1)π/4) is
// cos((-x + 1)π/4), so the far side is this read at -x.
const powLUT = new LUT(x => Math.cos((x + 1) * Math.PI / 4), -1, 1)


export default class Crossfader {
  constructor(ctx) {
    this.fade = new Float32Array(ctx.voices.length)
  }


  static get config() {
    return {
      mix:    true,   // a mono input is added once (VoicePool.voiceMap)

      inputs: {
        audio0: {type: 'audio', bypass: 'audio'},
        audio1: {type: 'audio'},
        fade:   {type: 'signal', min: -1, max: 1, default: 0,
          format: 'percent'},
        // Equal power holds an uncorrelated pair steady across the travel, at
        // -3 dB in the middle; linear is -6 dB there, which is what the same
        // signal on both sides wants.
        linear: {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {audio: {type: 'audio'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const output = outputs.audio[vo]
      const in0    = inputs.audio0[vo]
      const in1    = inputs.audio1[vo]
      const fadeIn = inputs.fade[vo]
      const linear = inputs.linear[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const fade = this.fade[vo] = smooth(this.fade[vo], fadeIn[s])
        const g0   = linear ? (1 - fade) / 2 : powLUT.get(fade)
        const g1   = linear ? (1 + fade) / 2 : powLUT.get(-fade)

        for (let ch = 0; ch < _CHS_; ch++)
          output[ch][s] = in0[ch][s] * g0 + in1[ch][s] * g1
      }
    }
  }
}
