import ResBank      from '../algo/ResBank.js'
import {trim}       from '../algo/gainStage.js'
import {SMOOTH}     from '../algo/SVF.js'
import {formantsAt, TABLES, FORMANTS, STRIDE, FREQ, LEVEL, BW}
  from '../algo/vowels.js'


// The vowel filter: five resonances from algo/vowels.js laid over whatever
// comes in.  A voice out of FOF is one thing to put through it, but the reason
// it is a filter and not part of that class is everything else -- a saw, a pad,
// a drum loop, a whole mix -- all of which can be made to sing a vowel this way
// and none of which has a phase bus to hand.
//
// Bells in series, as Body does, and for the same reason: a parallel bank of
// bandpasses would throw away everything falling between the resonances, which
// on anything but a pulse train is most of the sound.  So there is no dry/wet
// control, because there is nothing to mix -- a bank of bells is a bypass until
// one of them is boosted, which is what keeps `depth` at 0 exactly transparent.
//
// What it CANNOT do is the two things FOF's grain window does -- damp the
// splatter at a cycle's onset, and dry out F1's tail by ending early.  A filter
// rings from the first sample and for as long as its bandwidth says.  See the
// note at the top of FOF.js.
export default class Formant {
  constructor(ctx) {
    this.banks = Array.from({length: ctx.voices.length},
      () => new ResBank(FORMANTS))

    this.fmt  = new Float32Array(FORMANTS * STRIDE)
    this.last = new Float64Array(ctx.voices.length * 5).fill(NaN)
    this.trm  = new Float32Array(ctx.voices.length)
    this.started = false
  }


  static get config() {
    return {
      name:   'Formant',
      cat:    'fx',
      width:  3,
      height: 3,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},

        // Scalar: the bank's coefficients are set once a block, so a port
        // offering a value per sample would be promising a resolution nothing
        // here reads.  A block is 2.7ms at 48k, which no vowel moves in.
        vowel: {
          type: 'scalar', min: 0, max: 1, default: 0, format: 'vowel',
        },
        register: {
          type: 'scalar', min: 0, max: 1, default: 0, format: 'register',
        },
        shift: {
          type: 'scalar', min: -24, max: 24, default: 0, format: 'semitones',
        },
        bw: {
          type: 'scalar', scale: 'log', min: 0.25, max: 4, default: 1,
        },
        // How far F1 is lifted; the rest follow at the table's levels below it.
        // 0 dB is a bypass, so the component is transparent at rest.
        depth: {
          type: 'scalar', min: 0, max: 36, default: 18, format: 'db',
        },
        trim: {
          type: 'signal', min: -24, max: 24, default: 0, format: 'db',
        },

        // Which set of formants (see algo/vowels.js).  `lama` is the original
        // Delay Lama's own three -- a different voice, not a second opinion
        // about these vowels.
        table: {type: 'enum', choices: TABLES, default: 'sung'},
      },

      outputs: {audio: {type: 'audio'}},

      // The curve is a view of the ports around it and holds nothing itself
      state: {response: {}},

      ui: [
        {state: 'response', ui: 'formant', l: 0, t: 0, w: 3, h: 1.5},

        {input: 'vowel',    ui: 'knob', l: 0,   t: 1.55, w: 0.95, h: 0.7},
        {input: 'register', ui: 'knob', l: 1.0, t: 1.55, w: 0.95, h: 0.7},
        {input: 'depth',    ui: 'knob', l: 2.0, t: 1.55, w: 0.95, h: 0.7},
        {input: 'shift',    ui: 'knob', l: 0,   t: 2.28, w: 0.95, h: 0.7},
        {input: 'bw',       ui: 'knob', label: 'width',
          l: 1.0, t: 2.28, w: 0.95, h: 0.7},
        {input: 'trim',     ui: 'knob', l: 2.0, t: 2.28, w: 0.95, h: 0.7},
        {input: 'table',    ui: 'select', l: 0, b: 0, w: 1.4, h: 0.28},
      ],
    }
  }


  // One voice's bank, off the vowel table.  Q is the formant's centre over its
  // bandwidth, which is what both of those mean.
  //
  // A band's boost is `depth` plus the table's own level for it, and FLOORED at
  // 0 dB: the table says -60 dB where a formant is simply not there, and a bell
  // cutting 42 dB out of the spectrum is not what "not there" means.  At the
  // floor the band is a bypass, which is the right nothing.
  _setBank(vo, ins, rate) {
    const bank = this.banks[vo]
    const fmt  = formantsAt(this.fmt, ins.vowel[vo], ins.register[vo],
      ins.shift[vo], ins.bw[vo], ins.table)
    const depth = ins.depth[vo]

    for (let i = 0; i < FORMANTS; i++) {
      const f  = fmt[i * STRIDE + FREQ]
      const bw = fmt[i * STRIDE + BW]
      const q  = Math.min(60, Math.max(0.5, f / bw))

      bank.set(i, f, q, Math.max(0, depth + fmt[i * STRIDE + LEVEL]), rate)
    }
  }


  process(inputs, outputs, ctx) {
    const tCfg = inputs.trim
    const sm   = 1 - Math.exp(-1 / (ctx.rate * SMOOTH))
    const last = this.last

    // One enum for the whole component, so a change to it moves every voice's
    // bank -- there is nothing per-voice to compare it against
    const swapped  = this.lastTable != inputs.table
    this.lastTable = inputs.table

    // The trim smoother starts where its port is, not at 0dB, or a patch loads
    // with a level ramp nobody asked for (as Filter SVF's does)
    if (!this.started) {
      this.started = true
      for (let vo = 0; vo < ctx.voices.length; vo++)
        this.trm[vo] = tCfg[vo][0]
    }

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      // A vowel holds still, so the transcendentals behind five bells are paid
      // for when something moves them and not otherwise
      const at = vo * 5
      if (swapped ||
        last[at] != inputs.vowel[vo] || last[at + 1] != inputs.register[vo] ||
        last[at + 2] != inputs.shift[vo] || last[at + 3] != inputs.bw[vo] ||
        last[at + 4] != inputs.depth[vo]) {
        this._setBank(vo, inputs, ctx.rate)

        last[at]     = inputs.vowel[vo]
        last[at + 1] = inputs.register[vo]
        last[at + 2] = inputs.shift[vo]
        last[at + 3] = inputs.bw[vo]
        last[at + 4] = inputs.depth[vo]
      }

      this.banks[vo].process(inputs.audio[vo], outputs.audio[vo])

      this.trm[vo] = trim(outputs.audio[vo], this.trm[vo], tCfg[vo],
        !!tCfg.constant, sm)
    }
  }
}
