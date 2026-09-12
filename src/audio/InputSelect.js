import PortSelect   from '../algo/PortSelect.js'
import VoiceValues  from '../engine/VoiceValues.js'
import {growCount}  from '../engine/grow.js'
import {portStack, CELL_STACK, sample} from '../algo/portSwitch.js'

const INS = 32

// The face every port switch wears, in cells: a port takes a fifth of a block,
// so five of them share one and the box grows a block at every fifth -- the
// count's own two (`gate` and `phase`) and the spare included, which is what
// `base` is.
const {dot, led} = portStack(CELL_STACK)
const PORT  = CELL_STACK.pitch   // a port's share of a block
const FIXED = 2                  // ports above the inputs it selects between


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
      // How many choices there are, which is what decides the port set (see
      // engine/strips.js).  How big a choice IS, and which wire reveals the
      // next, are layout and live on the face below.
      grow: {count: 'ins', max: INS},

      inputs: {
        gate:  {type: 'signal', note: 'gate'},   // rising edge = the next input
        phase: {type: 'signal'},   // ...or 0..1 across them, which wins

        // One input per choice: `#` is the index, so this is `in0`, `in1`, ...
        // up to the count.  `in0` is declared again to say what only IT does --
        // a literal name overrides that one strip (see engine/strips.js).
        'in#': {type: 'auto', bundle: true},
        in0:   {bypass: 'out'},
      },

      outputs: {out: {type: 'auto', from: 'in*', bundle: true}},
      // Where every voice's switch is, for the lamps beside the ports
      state:   {sel: {}},
      data:    {ins: 1},

      // Its layout stays here rather than in a file: a strip's place is a
      // function of the index, which data cannot hold (see engine/faces.js).
      face: {
        name:   'Input Select',
        cat:    'utility',
        width:  1,
        height: 1,     // one block of the stack; `grow` keeps this in step

        // The spare is one of the choices, so it is always there to be wired:
        // the box has to hold it as well as the count (see grow.js, growSize)
        grow: {port: 'in', y: PORT, base: (FIXED + 1) * PORT, noun: 'input'},

        // The two fixed dots and the output, then one choice per strip: its own
        // dot under them, and the lamp beside it that is lit while the switch
        // is on it.  Both step a slot at a time down the stack, which is what
        // makes their places functions of the index.
        ui: [dot('input', 'gate', 0), dot('input', 'phase', 1),
          dot('output', 'out', 0),
          dot('input', 'in#', i => FIXED + i, {spare: true}),
          led('input', i => i, i => FIXED + i)],
      },
    }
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
