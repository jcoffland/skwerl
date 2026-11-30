// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class FreqKnob {
  static get config() {
    return {
      inputs:  {
        freq: {
          note: 'freq',
          scale:   'log',
          type:    'signal',
          min:     0.1,
          max:     20000,
          default: 4,
          format:  'freq',
        }
      },
      outputs: {freq: {note: 'freq'}},

    }
  }


  process(inputs, outputs, ctx) {
    // A passthrough is as constant as what it passes: an unmodulated knob holds
    // one value, and a wire into it makes this vary again.
    outputs.freq.constant = inputs.freq.constant

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      for (let i = 0; i < outputs.freq[vo].length; i++)
        outputs.freq[vo][i] = inputs.freq[vo][i]
    }
  }
}
