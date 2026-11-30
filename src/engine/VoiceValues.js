// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// One value per voice, for a display: `[current voice, ...values]`, NaN where a
// voice is silent.  The same shape the engine publishes a watched port in (see
// BufferEngine._pub), so a view reads either with one set of accessors
// (src/ui/voiceValues.js).
//
// A component sends its own rather than leaving the view to read the port when
// the view has to work on a LINKED compound's face: that face is hoisted
// configs and nothing else, with no inner component to subscribe a port on, and
// state is the only channel that reaches it.  It is also the only route for a
// number the DSP derives rather than reads -- a play position, a phase.
export default class VoiceValues {
  constructor(voices) {
    this.out   = new Float32Array(voices + 1).fill(NaN)
    this.bytes = new Uint8Array(this.out.buffer)
  }


  // Once a block, from the component's update().  `value(vo)` is what that
  // voice is worth; only a change puts a message on the queue.
  update(config, ctx, key, value) {
    const out = this.out
    let dirty = out[0] !== ctx.lastVoice

    out[0] = ctx.lastVoice

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      const v = ctx.voices[vo].active ? value(vo) : NaN

      // NaN is never equal to itself, so a silent voice would look changed for
      // ever and send a message every tick for a patch sitting still
      if (isNaN(v) ? isNaN(out[vo + 1]) : out[vo + 1] === v) continue

      out[vo + 1] = v
      dirty = true
    }

    if (dirty) ctx.update(config.state[key]._index, this.bytes)
  }
}
