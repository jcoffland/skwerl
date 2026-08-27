import PortSelect   from '../algo/PortSelect.js'
import VoiceValues  from '../engine/VoiceValues.js'
import {growCount}  from '../engine/grow.js'

const OUTS = 16

// Face geometry, in cells.  A port takes a quarter of a block, so four of them
// share one and the box grows a block at every fourth -- the spare included,
// which is what `base` is.  The three inputs are one block's worth on the other
// edge, so they never decide the size.
const PORT = 0.25    // a port's share of a block
const DOT  = 0.12    // ...and what the dot is worth, for centring it
const LED  = 0.08    // ...and the lamp beside it


// A port's dot, centred in its own quarter of a block
const dot = (side, name, k, extra) => ({
  ui: 'port', [side]: name, units: 'cells',
  [side == 'input' ? 'l' : 'r']: -0.13,
  t: (k + 0.5) * PORT - DOT / 2, ...extra,
})


// ...and its lamp, just inside the edge beside it: lit while that port is the
// one the switch is on (see ui/PortLED.vue)
const led = (side, i, k) => ({
  ui: 'led', state: 'sel', index: i, units: 'cells',
  [side == 'input' ? 'l' : 'r']: 0.04,
  t: (k + 0.5) * PORT - LED / 2, w: LED, h: LED,
})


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
// is a Sample Hold for that.
//
// Outputs are created as they are reached, one spare at a time (see
// engine/strips.js); a middle one is deleted from the component's own menu.
export default class OutputSelect {
  constructor(ctx) {
    this.pick  = new PortSelect(ctx.voices.length)
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
    this.n     = 1     // outputs to choose between; onEdit says
    this.ports = []    // ...and their names, so the loop builds none
  }


  static get config() {
    return {
      name:   'Output Select',
      cat:    'utility',
      width:  1,
      height: 1,       // four ports; `grow` keeps this in step
      // The spare is one of the four, so it is always there to be wired: the
      // box has to hold it as well as the count (see engine/grow.js, growSize)
      grow: {count: 'outs', port: 'out', side: 'output', max: OUTS, y: PORT,
        base: PORT, noun: 'output'},
      resize: {minX: 1, minY: 1, maxX: 6, maxY: Math.ceil(OUTS * PORT) + 1},

      inputs: {
        in:    {type: 'auto', bypass: 'out0'},
        gate:  {type: 'signal'},   // rising edge = the next output
        phase: {type: 'signal'},   // ...or 0..1 across them, which wins
      },

      // Where every voice's switch is, for the lamps beside the ports
      state: {sel: {}},
      data:  {outs: 1},

      ui: [dot('input', 'in', 0), dot('input', 'gate', 1),
        dot('input', 'phase', 2)],
    }
  }


  // What output `i` owns: its port.  Output 0 is what a disabled switch passes
  // through (see BufferEngine, bypass).
  static strip(i) {
    return {
      outputs: {[`out${i}`]: {type: 'auto', from: 'in'}},
      ui: [dot('output', `out${i}`, i, {spare: true}), led('output', i, i)],
    }
  }


  reset() {
    this.pick.reset()
    this.at.fill(0)
  }


  update(config, ctx) {
    this.shown.update(config, ctx, 'sel', vo => this.at[vo])
  }


  onEdit(config) {
    this.n = growCount(config)
    while (this.ports.length < this.n)
      this.ports.push(`out${this.ports.length}`)
  }


  // Silence first, then the one sample that is on: the switch may move within
  // the block, so what an output holds is whatever it was given while the
  // switch was on it and zero for the rest of the block.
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

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const g = gate[vo]
      const p = phase[vo]

      for (let i = 0; i < n; i++) {
        const buf = outputs[this.ports[i]]

        if (one) buf[vo] = 0
        else if (!chs) buf[vo].fill(0)
        else for (let ch = 0; ch < chs; ch++) buf[vo][ch].fill(0)
      }

      if (one) {
        const at = this.at[vo] = this.pick.at(vo, n, g[0], wired ? p[0] : null)
        outputs[this.ports[at]][vo] = src[vo]
        continue
      }

      const from = src[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const at  = this.at[vo] = this.pick.at(vo, n, g[s], wired ? p[s] : null)
        const dst = outputs[this.ports[at]][vo]

        if (!chs) dst[s] = from[s]
        else for (let ch = 0; ch < chs; ch++) dst[ch][s] = from[ch][s]
      }
    }
  }
}
