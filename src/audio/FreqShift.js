// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class FreqShift {
  static get config() {
    return {
      inputs:  {
        freq: {note: 'freq'},
        cents: {
          min:     -4 * 1200,
          max:      4 * 1200,
          step:    1,
          default: 0,
          format:  'int',
        }
      },
      outputs: {freq: {note: 'freq'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const f = Math.pow(2, inputs.cents[vo] / 1200)
      for (let i = 0; i < outputs.freq[vo].length; i++)
        outputs.freq[vo][i] = inputs.freq[vo][i] * f
    }
  }
}
