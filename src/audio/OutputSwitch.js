// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import VoiceValues from '../engine/VoiceValues.js'
import PortFade, {fadeRate} from '../algo/PortFade.js'
import {gatePort, fadePort, pathAt} from '../algo/portSwitch.js'


// One input, two outputs: `gate` says which of them it goes to and the other is
// silent.  The other half of the Input Switch, driven the same way -- a level,
// where 0 is `signal0` and anything above it `signal1`.
//
// Both outputs are whatever came in (`auto`), so audio stays a pair and a
// signal stays a signal.  The one nobody is on holds SILENCE rather than its
// last sample: a switch that leaves a value behind on the output it left reads
// as a hold, and there is a Sample Hold for that.  `fade` is how long the input
// takes to cross from one output to the other, equal power (see
// algo/PortFade.js).
export default class OutputSwitch {
  constructor(ctx) {
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.fade  = new PortFade(ctx.voices.length, 2)
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
  }


  static get config() {
    return {
      inputs: {
        gate:   gatePort(),
        // What a disabled switch passes through (see BufferEngine, bypass)
        signal: {type: 'auto', bypass: 'signal0', bundle: true},
        fade:   fadePort(),
      },

      outputs: {
        signal0: {type: 'auto', from: 'signal', bundle: true},
        signal1: {type: 'auto', from: 'signal', bundle: true},
      },

      // Which path every voice is on, for the lamps beside the ports
      state: {sel: {}},

    }
  }


  update(config, ctx) {
    this.shown.update(config, ctx, 'sel', vo => this.at[vo])
  }


  // Silence first, then the sample into each output the fade has live: the
  // switch may move within the block, so what an output holds is whatever it
  // was given while the switch was on it and zero for the rest of it.
  //
  // The shape is read off the buffers, since the outputs take it from whatever
  // the input was wired to (see AutoBuffer).  A scalar switch is one value a
  // block, so it is read at the top of it.
  process(inputs, outputs, ctx) {
    const src  = inputs.signal
    const g    = inputs.gate
    const outs = [outputs.signal0, outputs.signal1]
    const one  = typeof src[0] == 'number'
    const chs  = Array.isArray(src[0]) ? _CHS_ : 0
    const fade = this.fade

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const gate = g[vo]
      const live = fade.live[vo]
      const w    = fade.w[vo]

      for (const buf of outs) {
        if (one) buf[vo] = 0
        else if (!chs) buf[vo].fill(0)
        else for (let ch = 0; ch < chs; ch++) buf[vo][ch].fill(0)
      }

      if (one) {
        const at = this.at[vo] = pathAt(gate[0])
        const k  = fade.step(vo, at,
          fadeRate(inputs.fade[vo], ctx.rate, _BLOCK_), 2)
        for (let j = 0; j < k; j++) outs[live[j]][vo] = w[j] * src[vo]
        continue
      }

      const from = src[vo]
      const rate = fadeRate(inputs.fade[vo], ctx.rate)

      for (let s = 0; s < _BLOCK_; s++) {
        const k = fade.step(vo, this.at[vo] = pathAt(gate[s]), rate, 2)

        for (let j = 0; j < k; j++) {
          const dst = outs[live[j]][vo]

          if (!chs) dst[s] = w[j] * from[s]
          else for (let ch = 0; ch < chs; ch++) dst[ch][s] = w[j] * from[ch][s]
        }
      }
    }
  }
}
