import PortSelect   from '../algo/PortSelect.js'
import VoiceValues  from '../engine/VoiceValues.js'
import {growCount}  from '../engine/grow.js'

const INS = 16

// Face geometry, in cells.  A port takes a quarter of a block, so four of them
// share one and the box grows a block at every fourth -- the count's own two
// (`gate` and `phase`) and the spare included, which is what `base` is.
const PORT  = 0.25   // a port's share of a block
const DOT   = 0.12   // ...and what the dot is worth, for centring it
const LED   = 0.1    // ...and the lamp beside it
const FIXED = 2      // ports above the inputs it selects between


// One sample of an input, whatever shape it arrived in: a channel of an audio
// pair, a signal's own sample, or a scalar's one value -- which is read into
// every channel, so a mono source through a stereo switch is centred rather
// than left-only.  The inputs resolve their types one by one, so a switch may
// hold a mix of them (see AutoBuffer).
const sample = (buf, ch, s) => typeof buf == 'number' ? buf
  : Array.isArray(buf) ? buf[ch][s] : buf[s]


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
  [side == 'input' ? 'l' : 'r']: 0.5 - LED / 2,
  t: (k + 0.5) * PORT - LED / 2, w: LED + 0.02, h: LED,
})


// N inputs, one output: whichever input the switch is on is what leaves.
//
// `gate` steps it to the next input on every rising edge and wraps; a wired
// `phase` names one outright instead, dividing 0..1 evenly between them, and
// wins where it is there (see algo/PortSelect.js).  Both are per voice, so a
// switch behind a keyboard walks its inputs a note at a time.
//
// The ports take their type from what is wired to them (`auto`), and the output
// is the widest of the inputs -- one audio input makes it a stereo switch, all
// of them signals and it is a signal one.  Nothing is mixed and nothing is
// faded: at any sample exactly one input is on the output, which is what makes
// this a switch rather than a mixer.
//
// Inputs are created as they are reached, one spare at a time (see
// engine/strips.js); a middle one is deleted from the component's own menu.
export default class InputSelect {
  constructor(ctx) {
    this.pick  = new PortSelect(ctx.voices.length)
    this.at    = new Int32Array(ctx.voices.length)   // where each voice ended
    this.shown = new VoiceValues(ctx.voices.length)  // ...for the lamps
    this.n     = 1     // inputs to choose between; onEdit says
    this.ports = []    // ...and their names, so the loop builds none
  }


  static get config() {
    return {
      name:   'Input Select',
      cat:    'utility',
      width:  1,
      height: 1,       // four ports; `grow` keeps this in step
      // The spare is one of the four, so it is always there to be wired: the
      // box has to hold it as well as the count (see engine/grow.js, growSize)
      grow: {count: 'ins', port: 'in', max: INS, y: PORT,
        base: (FIXED + 1) * PORT, noun: 'input'},
      resize: {minX: 1, minY: 1, maxX: 6, maxY: Math.ceil(INS * PORT) + 1},

      inputs: {
        gate:  {type: 'signal'},   // rising edge = the next input
        phase: {type: 'signal'},   // ...or 0..1 across them, which wins
      },

      outputs: {out: {type: 'auto', from: 'in*'}},
      // Where every voice's switch is, for the lamps beside the ports
      state:   {sel: {}},
      data:    {ins: 1},

      ui: [dot('input', 'gate', 0), dot('input', 'phase', 1),
        dot('output', 'out', 0)],
    }
  }


  // What input `i` owns: its port, under the two the switch is driven by.
  // Input 0 is what a disabled switch passes through, as the first operand of
  // a Math is (see BufferEngine, bypass).
  static strip(i) {
    return {
      inputs: {[`in${i}`]: {type: 'auto', ...(i ? null : {bypass: 'out'})}},
      ui: [dot('input', `in${i}`, FIXED + i, {spare: true}),
        led('input', i, FIXED + i)],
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
    while (this.ports.length < this.n) this.ports.push(`in${this.ports.length}`)
  }


  // The shape is read off the buffers, since the ports take it from whatever
  // they were wired to (see AutoBuffer).  A scalar switch is one value a block,
  // so it is read at the top of it; the rest switch per sample, which is what
  // makes an audio-rate gate a switch and not a setting.
  process(inputs, outputs, ctx) {
    const out   = outputs.out
    const gate  = inputs.gate
    const phase = inputs.phase
    const wired = phase.connected
    const n     = this.n

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const g = gate[vo]
      const p = phase[vo]

      if (typeof out[vo] == 'number') {
        const at = this.at[vo] = this.pick.at(vo, n, g[0], wired ? p[0] : null)
        out[vo] = inputs[this.ports[at]][vo]
        continue
      }

      const dst = out[vo]
      const chs = Array.isArray(dst) ? _CHS_ : 0

      for (let s = 0; s < _BLOCK_; s++) {
        const at  = this.at[vo] = this.pick.at(vo, n, g[s], wired ? p[s] : null)
        const src = inputs[this.ports[at]][vo]

        if (!chs) dst[s] = sample(src, 0, s)
        else for (let ch = 0; ch < chs; ch++) dst[ch][s] = sample(src, ch, s)
      }
    }
  }
}
