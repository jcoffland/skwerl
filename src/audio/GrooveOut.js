// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

export default class GrooveOut {
  static get config() {
    return {
      sink:   true,

      inputs: {phase: {type: 'signal'}},

    }
  }


  // Claimed only while something is wired.  An unwired Groove Out is not asking
  // for an offset of zero, it is not asking for anything -- so it does not hold
  // the bus, and the engine puts it back rather than leaving the last offset in
  // force for the session (see AudioProcessor.computeBlockCtx).
  process(inputs, outputs, ctx) {
    if (!inputs.phase.connected) return

    ctx.grooveOut.set(inputs.phase[0])
    ctx.grooveHeld = true
  }
}
