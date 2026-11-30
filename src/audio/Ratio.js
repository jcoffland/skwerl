// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class Ratio {
  static get config() {
    return {
      inputs: {
        signal: {},
        numer: {
          type:    'scalar',
          step:    1,
          min:     1,
          max:     100,
          default: 1,
          format:  'uint',
        },
        denom: {
          type:    'scalar',
          step:    1,
          min:     1,
          max:     100,
          default: 1,
          format:  'uint',
        }
      },
      outputs: {signal: {}},
}
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const scale = inputs.numer[vo] / inputs.denom[vo]
      for (let s = 0; s < _BLOCK_; s++)
        outputs.signal[vo][s] = inputs.signal[vo][s] * scale
    }
  }
}
