// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PortSelect   from '../algo/PortSelect.js'
import PortFade, {fadeRate} from '../algo/PortFade.js'
import VoiceValues  from '../engine/VoiceValues.js'
import {growCount}  from '../engine/grow.js'
import {portStack, PX_STACK, stackGrow, fadePort} from '../algo/portSwitch.js'

const OUTS = 32

// The face every port switch wears.  The three inputs are on the other edge
// and fit the smallest box, so they never decide the size.
const {dot, led, knob} = portStack(PX_STACK)


// One input, N outputs: the input goes to whichever output the switch is on and
// the rest are silent.  The other half of the Input Select, driven the same
// way: `gate` steps it on every rising edge and wraps, a wired `phase` names an
// output outright by dividing 0..1 evenly between them, and phase wins where it
// is there (see algo/PortSelect.js).
//
// The ports take their type from what is wired to the input (`auto`), so every
// output is whatever came in -- audio stays a pair, a signal stays a signal.
// An output nobody is on holds SILENCE rather than its last sample: a switch
// that leaves a value behind on the output it left reads as a hold, and there
// is a Sample Hold for that.  `fade` is how long the input takes to cross from
// one output to the next, equal power (see algo/PortFade.js).
//
// Outputs are created as they are reached, one spare at a time (see
// engine/strips.js); a middle one is deleted from the component's own menu.
export default class OutputSelect {
  constructor(ctx) {
    this.pick  = new PortSelect(ctx.voices.length)
    this.fade  = new PortFade(ctx.voices.length, OUTS)
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
    this.n     = 1     // outputs to choose between; onEdit says
    this.ports = []    // ...and their names, so the loop builds none
  }


  static get config() {
    return {
      // How many choices there are, which is what decides the port set (see
      // engine/strips.js).  How big a choice IS, and which wire reveals the
      // next, are layout and live on the face below.
      grow: {count: 'outs', max: OUTS},

      inputs: {
        in:    {type: 'auto', bypass: 'out0', bundle: true},
        gate:  {type: 'signal', note: 'gate'},   // rising edge = the next output
        phase: {type: 'signal'},   // ...or 0..1 across them, which wins
        fade:  fadePort(),
      },

      // One output per choice: `#` is the index, so this is `out0`, `out1`,
      // ... up to the count (see engine/strips.js)
      outputs: {'out#': {type: 'auto', from: 'in', bundle: true}},

      // Where every voice's switch is, for the lamps beside the ports
      state: {sel: {}},
      data:  {outs: 1},

      // Its layout stays here rather than in a file: a strip's place is a
      // function of the index, which data cannot hold (see engine/faces.js).
      face: {
        name:   'Output Select',
        cat:    'utility',
        width:  1,
        height: 1,     // one block of the stack; `grow` keeps this in step

        // The spare is one of the choices, so it is always there to be wired:
        // the box has to hold it as well as the count (see grow.js, growSize)
        grow: {port: 'out', side: 'output', ...stackGrow(0), noun: 'output'},

        // The three fixed dots down the left, then one choice per strip on the
        // right: its own dot, and the lamp beside it that is lit while the
        // switch is on it.  Both step a slot at a time down the stack, which is
        // what makes their places functions of the index.
        ui: [dot('input', 'in', 0), dot('input', 'gate', 1),
          dot('input', 'phase', 2),
          dot('output', 'out#', i => i, {spare: true}),
          led('output', i => i, i => i), knob()],
      },
    }
  }


  update(config, ctx) {
    this.shown.update(config, ctx, 'sel', vo => this.at[vo])
  }


  onEdit(config) {
    this.n = growCount(config)
    while (this.ports.length < this.n)
      this.ports.push(`out${this.ports.length}`)
  }


  // Silence first, then the sample into each output the fade has live: the
  // switch may move within the block, so what an output holds is whatever it
  // was given while the switch was on it and zero for the rest of the block.
  //
  // The shape is read off the buffers, since the ports take it from whatever
  // the input was wired to (see AutoBuffer).  A scalar switch is one value a
  // block, so it is read at the top of it.
  process(inputs, outputs, ctx) {
    const src   = inputs.in
    const gate  = inputs.gate
    const phase = inputs.phase
    const wired = phase.connected
    const n     = this.n
    const one   = typeof src[0] == 'number'
    const chs   = Array.isArray(src[0]) ? _CHS_ : 0
    const fade  = this.fade

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const g    = gate[vo]
      const p    = phase[vo]
      const live = fade.live[vo]
      const w    = fade.w[vo]

      for (let i = 0; i < n; i++) {
        const buf = outputs[this.ports[i]]

        if (one) buf[vo] = 0
        else if (!chs) buf[vo].fill(0)
        else for (let ch = 0; ch < chs; ch++) buf[vo][ch].fill(0)
      }

      if (one) {
        const at = this.at[vo] = this.pick.at(vo, n, g[0], wired ? p[0] : null)
        const k  = fade.step(vo, at,
          fadeRate(inputs.fade[vo], ctx.rate, _BLOCK_), n)
        for (let j = 0; j < k; j++)
          outputs[this.ports[live[j]]][vo] = w[j] * src[vo]
        continue
      }

      const from = src[vo]
      const rate = fadeRate(inputs.fade[vo], ctx.rate)

      for (let s = 0; s < _BLOCK_; s++) {
        const at = this.at[vo] = this.pick.at(vo, n, g[s], wired ? p[s] : null)
        const k  = fade.step(vo, at, rate, n)

        for (let j = 0; j < k; j++) {
          const dst = outputs[this.ports[live[j]]][vo]

          if (!chs) dst[s] = w[j] * from[s]
          else for (let ch = 0; ch < chs; ch++) dst[ch][s] = w[j] * from[ch][s]
        }
      }
    }
  }
}
