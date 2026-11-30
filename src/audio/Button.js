// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A latching button: press it and the output stays at 1 until it is pressed
// again.  See Momentary for the one that is on only while it is held.
//
// What it says on it is the instance's, kept in `data` so the inspector can
// edit it like any other setting -- a row of buttons wants to say what each
// one does (see ui/ButtonCtrl.vue, which reads it).
export default class Button {
  static get config() {
    return {
      inputs: {
        button: {
          type:    'scalar',
          min:     0,
          max:     1,
          default: 0,
        }
      },
      outputs: {signal: {}},
      data: {label: ''},

    }
  }


  process(inputs, outputs, ctx) {
    for (let vo = 0; vo < ctx.voices.length; vo++)
      if (ctx.voices[vo].active)
        outputs.signal[vo].fill(inputs.button[vo])
  }
}
