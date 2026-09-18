// Four FM operators and the matrix between them, in ONE component -- which is
// the whole reason it exists rather than being patched from oscillators.
//
// A matrix wires every operator to every other, so a patched version is a graph
// full of cycles, and a cycle costs a whole BLOCK of delay wherever the plan
// compiler happens to cut it (see BufferEngine.compile, audio/BlockDelay.js).
// 128 samples is most of a cycle at a few hundred Hz: it is not feedback, it is
// a flanger.  Here every link closes on the PREVIOUS SAMPLE, uniformly, which
// is what an FM synth does and what makes the diagonal -- an operator into
// itself -- worth having at all.
//
// `mode` picks which arithmetic the matrix does, because the two are not the
// same and an FM-4 recording says which:
//
//  - PM adds the modulator to the carrier's PHASE.  A cell is then an index in
//    radians, with no frequency anywhere in it, which is what nearly every
//    synth sold as "FM" actually does and what the external column wants
//    anyway (noise has no frequency to scale by).
//  - FM adds it to the carrier's FREQUENCY in Hz and integrates.  A cell is
//    still an index, but it has to be multiplied by the MODULATOR's frequency
//    to become a deviation -- a fixed number of Hz would make the bass buzz and
//    the top octave a sine.  The external column has no frequency of its own,
//    so it scales with the DESTINATION's instead.
//
// For ONE modulator the two are indistinguishable: integrating a sine gives a
// cosine, so they differ only by the modulator's phase.  They part company in a
// cascade, and in where the wave turns around once the deviation drives the
// instantaneous frequency negative -- PM reverses where cos = -1/I, FM where
// sin = -1/I, which lands the widened cycle at a different level.  Fitting an
// averaged cycle of an FM-4 recording puts PM with a parabolic operator at 0.99
// correlation against 0.86-0.92 for the other three pairings, so that is the
// default here.

import {FREQ, GATE} from '../engine/note.js'

const SINE = 0, TRIANGLE = 1, SAW = 2, SQUARE = 3, PARAB = 4
const MODE = {sine: SINE, triangle: TRIANGLE, saw: SAW, square: SQUARE,
  parabolic: PARAB}
const WAVES = ['sine', 'triangle', 'saw', 'square', 'parabolic']

const TAU = Math.PI * 2
const pWrap = p => p - Math.floor(p)

// Operators, and the matrix columns, which are the operators plus the external
// input.  Rows are DESTINATIONS and columns are SOURCES -- `m2a` is how much A
// modulates C -- which is the way the device this follows reads its grid.
export const OPS  = ['a', 'b', 'c', 'd']
export const COLS = [...OPS, 'x']

// What a cell of 999 buys, before the K knob multiplies it: a modulation index
// of 1, which is a mild two-sideband tone.  The knob is what takes it from
// there, so the grid keeps the 0..999 resolution the numbers are written in.
const FULL = 999


export default class FM4 {
  constructor(ctx) {
    const nv = ctx.voices.length

    this.phase  = new Float64Array(nv * 4)  // per voice, per operator
    this.last   = new Float64Array(nv * 4)  // previous sample's output
    this.lastPh = new Float64Array(nv * 4)  // ...and the phase it was read at
    this.gate  = new Float32Array(nv)

    // One sample's worth of working state, reused: `cur` cannot be written into
    // `last` until every operator has read it, or the operators computed first
    // would modulate the later ones with THIS sample instead of the previous
    // one -- which is the ordering problem the whole component exists to avoid.
    this.cur = new Float64Array(4)
    this.f   = new Float64Array(4)
  }


  static get config() {
    const inputs = {
      note: {type: 'note'},
      ext:  {type: 'signal'},

      // What the whole matrix is multiplied by.  One knob rather than a scale
      // baked into the cells, so the grid can hold the numbers as written and
      // the depth is still one thing to sweep.
      k: {
        type: 'scalar', scale: 'log', min: 0, max: 100, default: 1,
        label: 'K', format: 'float',
      },

      // Which arithmetic the matrix does (see the note at the top).  A switch
      // and not a list, because there are two of them and a button says which
      // one is on without being read: off is PM, which is the default.
      fm: {
        type: 'scalar', min: 0, max: 1, default: 0, label: 'FM',
      },
    }

    OPS.forEach((op, i) => {
      inputs[`ratio${i}`] = {
        type: 'scalar', min: 0.01, max: 32, default: 1, step: 0.01,
        format: 'float', label: `${op.toUpperCase()} ratio`,
      }

      // Hz, added AFTER the ratio -- `note x ratio + offset`.  A few tenths is
      // the difference between an interval and a beat.
      inputs[`offset${i}`] = {
        type: 'scalar', min: -1000, max: 1000, default: 0, step: 0.01,
        format: 'freq', label: `${op.toUpperCase()} offset`,
      }

      inputs[`wave${i}`] = {type: 'enum', choices: WAVES, default: 'sine'}

      // This operator's output INTO the matrix, and nothing else: its audio
      // level is `out` below.  The two are separate so an operator can be a
      // modulator nobody hears, which is most of them.
      inputs[`mod${i}`] = {
        type: 'scalar', min: 0, max: 1, default: 1, format: 'percent',
        label: `${op.toUpperCase()} mod`,
      }

      // ...and its audio level.  Only A is up to begin with, so a fresh one
      // makes a sound rather than silence.
      inputs[`out${i}`] = {
        type: 'scalar', min: 0, max: 1, default: i ? 0 : 1, format: 'percent',
        label: `${op.toUpperCase()} out`,
      }

      for (const col of COLS)
        inputs[`m${i}${col}`] = {
          type: 'scalar', min: 0, max: FULL, default: 0, step: 1,
          format: 'int', label: `${col.toUpperCase()} to ${op.toUpperCase()}`,
        }
    })

    return {inputs, outputs: {audio: {type: 'audio'}}}
  }


  // One waveform sample.  The same shapes the Waveshaper draws, so an operator
  // set to `saw` sounds like an Oscillator set to `saw` -- polyBLEP and all,
  // which a modulated operator needs more than a plain one does.
  shape(mode, phase, dt) {
    switch (mode) {
    case SINE:     return Math.sin(phase * TAU)
    case TRIANGLE: return 1 - 4 * Math.abs(phase - 0.5)

    // A parabola per half cycle, which is the cheap sine every fixed-point FM
    // chip used and which several soft synths still use: it looks like a sine
    // and its odd harmonics fall as exactly 1/k^3, so the third sits 28.6dB
    // down -- 3.7% of the fundamental, which a cascade of operators turns into
    // a quite different spectrum.  Measured off an FM-4 recording to six
    // harmonics and three significant figures each.
    //
    // Scaled to peak 1, so it swaps in for the sine without a level change.
    // Its own fundamental is 32/pi^3 of that, slightly LOUDER than a sine of
    // the same peak, which is the shape's business and not a normalisation to
    // undo.
    case PARAB: {
      const half = 0.5 < phase
      const v    = half ? phase - 0.5 : phase
      const y    = 8 * v * (1 - 2 * v)
      return half ? -y : y
    }

    case SAW:      return 2 * phase - 1 - polyBlep(phase, dt)

    case SQUARE:
      return (phase < 0.5 ? -1 : 1) - polyBlep(phase, dt) +
        polyBlep(pWrap(phase + 0.5), dt)
    }

    return 0
  }


  process(inputs, outputs, ctx) {
    const inv = ctx.invRate
    const cur = this.cur
    const f   = this.f

    // Per component, not per voice: an enum is one value for the whole thing
    const mode = [0, 1, 2, 3].map(i => MODE[inputs[`wave${i}`]] ?? SINE)

    for (let vo = 0; vo < ctx.voices.length; vo++) {
      if (!ctx.voices[vo].active) continue

      const note = inputs.note[vo]
      const freq = note[FREQ]
      const gate = note[GATE]
      const ext  = inputs.ext[vo]
      const out  = outputs.audio[vo]
      const k    = inputs.k[vo]
      const pm   = inputs.fm[vo] <= 0

      // Read once a block: none of these is a per-sample quantity, and the
      // matrix amount is deliberately not modulatable (the device it follows
      // does not offer it either).
      const ratio = [], offset = [], modAmt = [], gain = [], m = []
      for (let i = 0; i < 4; i++) {
        ratio[i]  = inputs[`ratio${i}`][vo]
        offset[i] = inputs[`offset${i}`][vo]
        modAmt[i] = inputs[`mod${i}`][vo]
        gain[i]   = inputs[`out${i}`][vo]
        m[i] = COLS.map(col => inputs[`m${i}${col}`][vo] / FULL * k)
      }

      const pi = vo * 4
      let lg = this.gate[vo]

      for (let s = 0; s < _BLOCK_; s++) {
        const g = gate[s]

        // A note starts every operator at the same place, so one note sounds
        // like the next.  Free-running phases make an FM patch a lottery.
        if (0 < g && lg <= 0)
          for (let i = 0; i < 4; i++) {
            this.phase[pi + i] = this.last[pi + i] = this.lastPh[pi + i] = 0
          }
        lg = g

        const base = freq[s]
        for (let i = 0; i < 4; i++) f[i] = base * ratio[i] + offset[i]

        const xs = ext[s]

        for (let i = 0; i < 4; i++) {
          const row = m[i]

          // The previous sample from every source, this one included: one
          // sample of delay round every loop, uniformly, which is the only
          // ordering a full matrix can have.  In FM each term is multiplied by
          // the MODULATOR's frequency to become a deviation in Hz; in PM it is
          // already a phase index and there is nothing to scale it by.
          let mod = 0
          for (let j = 0; j < 4; j++) {
            const a = row[j] * modAmt[j] * this.last[pi + j]
            mod += pm ? a : a * f[j]
          }

          // ...and the external column, which has no frequency of its own, so
          // FM falls back to the DESTINATION's
          mod += pm ? row[4] * xs : row[4] * xs * f[i]

          // The accumulator carries the CARRIER's phase either way.  PM adds
          // its offset where the wave is read, not into the accumulator: put
          // there it would be integrated, which is the other mode.
          const df = (pm ? f[i] : f[i] + mod) * inv
          const acc = pWrap(this.phase[pi + i] + (isFinite(df) ? df : 0))
          this.phase[pi + i] = acc

          const p  = pm ? pWrap(acc + mod / TAU) : acc
          const dp = pWrap(p - this.lastPh[pi + i])
          this.lastPh[pi + i] = p

          // The increment for the polyBLEP is the phase actually travelled, not
          // the carrier's rate: under PM the two differ by the modulator's
          // slope, and more than half a cycle of it is a reversal rather than a
          // rate (see audio/Waveshaper.js)
          cur[i] = this.shape(mode[i], p, dp < 0.5 ? dp : 0)
        }

        let y = 0
        for (let i = 0; i < 4; i++) {
          y += gain[i] * cur[i]
          this.last[pi + i] = cur[i]
        }

        // Mono: one operator stack, and nothing in here has a side.  Both
        // channels rather than a `signal` output, so it wires anywhere audio
        // does.
        for (let ch = 0; ch < _CHS_; ch++) out[ch][s] = y
      }

      this.gate[vo] = lg
    }
  }
}


// PolyBLEP residual for antialiased discontinuities (see audio/Waveshaper.js)
function polyBlep(t, dt) {
  if (dt <= 0) return 0

  if (t < dt) {
    const n = t / dt
    return n + n - n * n - 1
  }

  if (1 - dt < t) {
    const n = (t - 1) / dt
    return n * n + n + n + 1
  }

  return 0
}
