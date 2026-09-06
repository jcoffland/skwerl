import VoiceValues from '../engine/VoiceValues.js'
import {portStack, PX_STACK, gatePort, pathAt, sample}
  from '../algo/portSwitch.js'

const {dot, led} = portStack(PX_STACK)


// Two inputs, one output: `gate` says which of them is on.  A level rather than
// an edge -- 0 is `signal0`, anything above it `signal1` -- so an unwired gate
// rests on the first and the switch is something you set as much as something
// you clock.  The Input Select is the same idea over N inputs stepped by an
// edge; this is the pair, named outright.
//
// Both inputs take their type from what is wired to them (`auto`) and the
// output is the wider of the two: one audio input makes it a stereo switch,
// both of them signals and it is a signal one.  Nothing is mixed and nothing is
// faded -- at any sample exactly one input is on the output, which is what
// makes this a switch rather than a crossfader.
export default class InputSwitch {
  constructor(ctx) {
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
  }


  static get config() {
    return {
      name:   'Input Switch',
      cat:    'utility',
      width:  1,
      height: 1,

      inputs: {
        gate:    gatePort(),
        // `signal0` is also what a disabled switch passes through, as the first
        // operand of a Math is (see BufferEngine, bypass)
        signal0: {type: 'auto', bypass: 'signal'},
        signal1: {type: 'auto'},
      },

      outputs: {signal: {type: 'auto', from: ['signal0', 'signal1']}},

      // Which path every voice is on, for the lamps beside the ports
      state: {sel: {}},

      ui: [
        dot('input', 'gate', 0),
        dot('input', 'signal0', 1), led('input', 0, 1),
        dot('input', 'signal1', 2), led('input', 1, 2),
        dot('output', 'signal', 1.5),   // between the two it chooses between
      ],
    }
  }


  update(config, ctx) {
    this.shown.update(config, ctx, 'sel', vo => this.at[vo])
  }


  // The shape is read off the buffers, since the ports take it from whatever
  // they were wired to (see AutoBuffer).  A scalar switch is one value a block,
  // so it is read at the top of it; the rest switch per sample, which is what
  // makes an audio-rate gate a switch and not a setting.
  process(inputs, outputs, ctx) {
    const out = outputs.signal
    const g   = inputs.gate
    const ins = [inputs.signal0, inputs.signal1]

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const gate = g[vo]

      if (typeof out[vo] == 'number') {
        out[vo] = ins[this.at[vo] = pathAt(gate[0])][vo]
        continue
      }

      const dst = out[vo]
      const chs = Array.isArray(dst) ? _CHS_ : 0

      for (let s = 0; s < _BLOCK_; s++) {
        const src = ins[this.at[vo] = pathAt(gate[s])][vo]

        if (!chs) dst[s] = sample(src, 0, s)
        else for (let ch = 0; ch < chs; ch++) dst[ch][s] = sample(src, ch, s)
      }
    }
  }
}
