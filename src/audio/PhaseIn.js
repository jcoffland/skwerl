// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class PhaseIn {
  static get config() {
    return {
      outputs: {phase: {type: 'signal'}},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.phase[vo].set(ctx.phase)
  }
}
