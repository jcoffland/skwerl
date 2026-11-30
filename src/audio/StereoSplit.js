// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A stereo pair taken apart into two mono signals: the channels themselves, or
// mid and side with `ms` on -- M = (L+R)/2, S = (L-R)/2, which is the encode
// the EQ and the Compressor use and what a Stereo Join puts back.
export default class StereoSplit {
  static get config() {
    return {
      inputs: {
        audio: {type: 'audio', bypass: 'left'},
        ms:    {type: 'scalar', min: 0, max: 1, default: 0},
      },

      outputs: {
        left:  {type: 'signal'},
        right: {type: 'signal'},
      },
    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const input = inputs.audio[vo]
      const left  = outputs.left[vo]
      const right = outputs.right[vo]
      const ms    = inputs.ms[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const l = input[0][s]
        const r = input[1][s]

        left[s]  = ms ? (l + r) * 0.5 : l
        right[s] = ms ? (l - r) * 0.5 : r
      }
    }
  }
}
