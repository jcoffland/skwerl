// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class BPMOut {
  static get config() {
    return {
      sink:   true,

      inputs: {
        bpm: {
          type:    'signal',
          scale:   'log',
          format:  'number',
          min:     1,
          max:     1e6,
          default: 120,
        }
      },
}
  }


  // Holding the bus is what keeps the override alive: the block after the last
  // one this ran, the transport goes back to the project's own tempo (see
  // AudioProcessor.computeBlockCtx).
  process(inputs, outputs, ctx) {
    ctx.bpmOut.set(inputs.bpm[0])
    ctx.bpmHeld = true
  }
}
