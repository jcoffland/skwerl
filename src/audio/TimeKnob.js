// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class TimeKnob {
  static get config() {
    return {
      inputs:  {
        value: {
          scale:   'log',
          min:     0,
          max:     8,
          default: 0,
        },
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
