// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Two mono signals made a stereo pair: the channels themselves, or mid and
// side with `ms` on -- L = M+S, R = M-S, which is exactly what a Stereo Split
// takes apart (see audio/StereoSplit.js).
export default class StereoJoin {
  static get config() {
    return {
      inputs: {
        left:  {type: 'signal', bypass: 'audio'},
        right: {type: 'signal'},
        ms:    {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {audio: {type: 'audio'}},
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const output = outputs.audio[vo]
      const left   = inputs.left[vo]
      const right  = inputs.right[vo]
      const ms     = inputs.ms[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const a = left[s]
        const b = right[s]

        output[0][s] = ms ? a + b : a
        output[1][s] = ms ? a - b : b
      }
    }
  }
}
