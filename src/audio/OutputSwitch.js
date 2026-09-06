import VoiceValues from '../engine/VoiceValues.js'
import {portStack, PX_STACK, gatePort, pathAt}
  from '../algo/portSwitch.js'

const {dot, led} = portStack(PX_STACK)


// One input, two outputs: `gate` says which of them it goes to and the other is
// silent.  The other half of the Input Switch, driven the same way -- a level,
// where 0 is `signal0` and anything above it `signal1`.
//
// Both outputs are whatever came in (`auto`), so audio stays a pair and a
// signal stays a signal.  The one nobody is on holds SILENCE rather than its
// last sample: a switch that leaves a value behind on the output it left reads
// as a hold, and there is a Sample Hold for that.
export default class OutputSwitch {
  constructor(ctx) {
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
  }


  static get config() {
    return {
      name:   'Output Switch',
      cat:    'utility',
      width:  1,
      height: 1,

      inputs: {
        gate:   gatePort(),
        // What a disabled switch passes through (see BufferEngine, bypass)
        signal: {type: 'auto', bypass: 'signal0'},
      },

      outputs: {
        signal0: {type: 'auto', from: 'signal'},
        signal1: {type: 'auto', from: 'signal'},
      },

      // Which path every voice is on, for the lamps beside the ports
      state: {sel: {}},

      ui: [
        dot('input', 'gate', 0),
        dot('input', 'signal', 1.5),    // between the two it feeds
        dot('output', 'signal0', 1), led('output', 0, 1),
        dot('output', 'signal1', 2), led('output', 1, 2),
      ],
    }
  }


  update(config, ctx) {
    this.shown.update(config, ctx, 'sel', vo => this.at[vo])
  }


  // Silence first, then the one sample that is on: the switch may move within
  // the block, so what an output holds is whatever it was given while the
  // switch was on it and zero for the rest of it.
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

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const gate = g[vo]

      for (const buf of outs) {
        if (one) buf[vo] = 0
        else if (!chs) buf[vo].fill(0)
        else for (let ch = 0; ch < chs; ch++) buf[vo][ch].fill(0)
      }

      if (one) {
        outs[this.at[vo] = pathAt(gate[0])][vo] = src[vo]
        continue
      }

      const from = src[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const dst = outs[this.at[vo] = pathAt(gate[s])][vo]

        if (!chs) dst[s] = from[s]
        else for (let ch = 0; ch < chs; ch++) dst[ch][s] = from[ch][s]
      }
    }
  }
}
