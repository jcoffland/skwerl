// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class Constant {
  static get config() {
    return {
      inputs:  {
        value: {
          default: 1,
          min:     -10000,
          max:     10000
        }
      },
      outputs: {value: {type: 'scalar'}},
}
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.value[vo] = inputs.value[vo]
  }
}
