// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import VoiceValues from '../engine/VoiceValues.js'
import PortFade, {fadeRate} from '../algo/PortFade.js'
import {gatePort, fadePort, pathAt} from '../algo/portSwitch.js'


// Two inputs, one output: `gate` says which of them is on.  A level rather than
// an edge -- 0 is `signal0`, anything above it `signal1` -- so an unwired gate
// rests on the first and the switch is something you set as much as something
// you clock.  The Input Select is the same idea over N inputs stepped by an
// edge; this is the pair, named outright.
//
// Both inputs take their type from what is wired to them (`auto`) and the
// output is the wider of the two: one audio input makes it a stereo switch,
// both of them signals and it is a signal one.  Settled, exactly one input is
// on the output, which is what makes this a switch rather than a crossfader;
// `fade` is how long it takes to cross, equal power (see algo/PortFade.js).
export default class InputSwitch {
  constructor(ctx) {
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.fade  = new PortFade(ctx.voices.length, 2)
    this.srcs  = new Array(2)      // one voice's input buffers
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
  }


  static get config() {
    return {
      inputs: {
        gate:    gatePort(),
        // `signal0` is also what a disabled switch passes through, as the first
        // operand of a Math is (see BufferEngine, bypass)
        signal0: {type: 'auto', bypass: 'signal', bundle: true},
        signal1: {type: 'auto', bundle: true},
        fade:    fadePort(),
      },

      outputs: {signal: {type: 'auto', from: ['signal0', 'signal1'], bundle: true}},

      // Which path every voice is on, for the lamps beside the ports
      state: {sel: {}},

    }
  }


  update(config, ctx) {
    this.shown.update(config, ctx, 'sel', vo => this.at[vo])
  }


  // The shape is read off the buffers, since the ports take it from whatever
  // they were wired to (see AutoBuffer).  A scalar switch is one value a block,
  // so it is read at the top of it; the rest switch per sample, which is what
  // makes an audio-rate gate a switch and not a setting.  A scalar's fade
  // steps a block at a time for the same reason.
  process(inputs, outputs, ctx) {
    const out  = outputs.signal
    const g    = inputs.gate
    const fade = this.fade
    const srcs = this.srcs

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const gate = g[vo]
      srcs[0] = inputs.signal0[vo]
      srcs[1] = inputs.signal1[vo]

      if (typeof out[vo] == 'number') {
        const at = this.at[vo] = pathAt(gate[0])
        const k  = fade.step(vo, at,
          fadeRate(inputs.fade[vo], ctx.rate, _BLOCK_), 2)
        out[vo] = fade.mix(vo, k, srcs, 0, 0)
        continue
      }

      const dst  = out[vo]
      const chs  = Array.isArray(dst) ? _CHS_ : 0
      const rate = fadeRate(inputs.fade[vo], ctx.rate)

      for (let s = 0; s < _BLOCK_; s++) {
        const k = fade.step(vo, this.at[vo] = pathAt(gate[s]), rate, 2)

        if (!chs) dst[s] = fade.mix(vo, k, srcs, 0, s)
        else for (let ch = 0; ch < chs; ch++)
          dst[ch][s] = fade.mix(vo, k, srcs, ch, s)
      }
    }
  }
}
