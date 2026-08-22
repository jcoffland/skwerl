import ResBank from '../algo/ResBank.js'

// The violin family's signature modes, at a cello's frequencies: the two air
// resonances, the two main corpus modes, the cluster above them, the transition
// hill and the bridge hill.  Representative of the family rather than measured
// off any one instrument.
//
// `q` is the mode's own.  `hz` scales with the box, and the hill does NOT -- it
// is the bridge rocking, and a violin's bridge is not much smaller than a
// cello's, which is why every instrument in the family has its hill in the same
// octave.  `w` is the mode's share of its band's control, so that adding modes
// makes the response denser instead of louder.
const MODES = [
  {hz: 98,   q: 13,  band: 0, w: 1.0,  box: true},   // A0, the Helmholtz
  {hz: 145,  q: 11,  band: 0, w: 0.45, box: true},   // A1
  {hz: 175,  q: 18,  band: 1, w: 1.0,  box: true},   // B1-, main corpus
  {hz: 213,  q: 16,  band: 1, w: 0.9,  box: true},   // B1+
  {hz: 260,  q: 11,  band: 1, w: 0.5,  box: true},   // the cluster
  {hz: 315,  q: 10,  band: 1, w: 0.45, box: true},
  {hz: 390,  q: 9,   band: 1, w: 0.5,  box: true},
  {hz: 470,  q: 8,   band: 1, w: 0.4,  box: true},
  {hz: 580,  q: 7,   band: 1, w: 0.35, box: true},
  {hz: 850,  q: 4,   band: 2, w: 0.4,  box: true},   // the transition hill
  {hz: 2300, q: 1.3, band: 2, w: 1.0,  box: false},  // the bridge hill
]

// The low shelf sits under the lowest air mode, where a box radiates almost
// nothing -- which is most of why a real cello's bottom C has so little
// fundamental in it.
const LO_Q = 0.7

// What `damp` multiplies every Q by, at 0 and at 1.  A live instrument and a
// plywood box are the same modes with different Qs.
const Q_HI = 3
const Q_LO = 0.3


// An instrument body: the resonances between a string and the air.  This is the
// acoustic counterpart to Pickup, and it is outside the string for the same
// reason a guitar cabinet is -- one set of rails then makes a violin, a viola
// or a bass by changing the box in front of it.
//
// There is no dry/wet control because there is nothing to mix: bells and
// shelves in series pass everything they are not boosting, so every level at
// 0 dB is already the bare string.  Worth keeping -- it is what lets the mode
// set grow without the component quietly becoming a gain.
export default class Body {
  constructor(ctx) {
    this.banks = Array.from({length: ctx.voices.length},
      () => new ResBank(MODES.length + 1))     // + the low shelf
    this.last = new Float64Array(ctx.voices.length * 6)
  }


  static get config() {
    return {
      name:   'Body',
      cat:    'fx',
      width:  2,
      height: 2,

      inputs: {
        audio: {type: 'audio', bypass: 'audio'},
        // How big the box is, as a multiple of a cello's.  A violin is near
        // 0.55, a viola 0.75, a double bass 1.6 -- and the range runs well past
        // both ends, to a matchbox resonating at 1.2kHz and a shed at 20.  It
        // stops at 5 because beyond that the air mode is under hearing and the
        // knob is only turning off the bottom of the bank.
        size: {
          type:    'signal',
          scale:   'log',
          min:     0.08,
          max:     5,
          default: 1,
          format:  'float',
        },
        air:  {type: 'signal', min: -24, max: 24, default: 8,  format: 'db'},
        wood: {type: 'signal', min: -24, max: 24, default: 10, format: 'db'},
        hill: {type: 'signal', min: -24, max: 24, default: 5,  format: 'db'},
        // How much less the box radiates below its lowest air mode -- or more,
        // above 0, which no box does and which is exactly why the range goes
        // there.  0 dB is flat either way, so the bank is still a bypass with
        // everything at rest.
        lo:   {type: 'signal', min: -36, max: 18, default: -9, format: 'db'},
        damp: {type: 'signal', min: 0, max: 1, default: 0.5, format: 'percent'},
      },

      outputs: {audio: {type: 'audio'}},

      ui: [
        {input: 'size', ui: 'knob', l: 0.02, t: 0.05, w: 0.64, h: 0.90},
        {input: 'air',  ui: 'knob', l: 0.68, t: 0.05, w: 0.64, h: 0.90},
        {input: 'wood', ui: 'knob', l: 1.34, t: 0.05, w: 0.64, h: 0.90},
        {input: 'hill', ui: 'knob', l: 0.02, t: 1.00, w: 0.64, h: 0.90},
        {input: 'lo',   ui: 'knob', l: 0.68, t: 1.00, w: 0.64, h: 0.90},
        {input: 'damp', ui: 'knob', l: 1.34, t: 1.00, w: 0.64, h: 0.90},
      ]
    }
  }


  reset() {
    for (const bank of this.banks) bank.reset()
    this.last.fill(0)
  }


  process(inputs, outputs, ctx) {
    const last = this.last

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const size = inputs.size[vo][0]
      const air  = inputs.air[vo][0]
      const wood = inputs.wood[vo][0]
      const hill = inputs.hill[vo][0]
      const lo   = inputs.lo[vo][0]
      const damp = inputs.damp[vo][0]
      const at   = vo * 6

      // A box holds its resonances still, so the transcendentals behind them
      // are paid for when a knob moves and not otherwise
      if (last[at] != size || last[at + 1] != air || last[at + 2] != wood ||
        last[at + 3] != hill || last[at + 4] != damp || last[at + 5] != lo) {
        const bank = this.banks[vo]
        const qk   = Q_LO * Math.pow(Q_HI / Q_LO, 1 - damp)

        for (let i = 0; i < MODES.length; i++) {
          const m  = MODES[i]
          const db = m.band ? (m.band == 1 ? wood : hill) : air
          bank.set(i, m.box ? m.hz / size : m.hz, m.q * qk, db * m.w, ctx.rate)
        }

        bank.shelf(MODES.length, MODES[0].hz / size, LO_Q, lo, ctx.rate)

        last[at]     = size
        last[at + 1] = air
        last[at + 2] = wood
        last[at + 3] = hill
        last[at + 4] = damp
        last[at + 5] = lo
      }

      this.banks[vo].process(inputs.audio[vo], outputs.audio[vo])
    }
  }
}
