// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const DENORM = 1e-20    // Keeps the states off the denormal cliff after silence


// A cascade of peaking biquads.  A box's response is a flat path with humps in
// it, so bells in series say it directly -- a parallel bank of bandpasses would
// throw away everything falling between the resonances, which on an instrument
// body is most of the sound.
//
// Coefficients are set from outside and only when something moves them: a body
// holds its resonances still, so recomputing a pow and a sin per sample would
// be paying an oscillator's price for a cabinet.
export default class ResBank {
  constructor(n) {
    this.n  = n
    this.co = new Float64Array(n * 5)         // b0, b1, b2, a1, a2 per stage
    this.st = new Float64Array(n * _CHS_ * 2) // Transposed direct form II
  }


  reset() {this.st.fill(0)}


  // RBJ peaking EQ: `db` of boost at `f` Hz, as wide as `q` is small.
  set(i, f, q, db, rate) {
    const A  = Math.pow(10, db / 40)
    const w  = 2 * Math.PI * Math.min(f, rate * 0.49) / rate
    const al = Math.sin(w) / (2 * q)
    const cw = Math.cos(w)
    const a0 = 1 + al / A

    this._put(i, (1 + al * A) / a0, -2 * cw / a0, (1 - al * A) / a0,
      -2 * cw / a0, (1 - al / A) / a0)
  }


  // RBJ low shelf: `db` below `f` Hz.  A stage of its own rather than a mode,
  // because what is under a box's lowest air resonance is not a dip -- it is
  // everything, and it does not radiate.  At 0 dB it is a bypass, which is what
  // keeps "every control flat is transparent" true of the whole bank.
  shelf(i, f, q, db, rate) {
    const A  = Math.pow(10, db / 40)
    const w  = 2 * Math.PI * Math.min(f, rate * 0.49) / rate
    const cw = Math.cos(w)
    const al = Math.sin(w) / (2 * q)
    const sq = 2 * Math.sqrt(A) * al
    const a0 = (A + 1) + (A - 1) * cw + sq

    this._put(i,
      A * ((A + 1) - (A - 1) * cw + sq) / a0,
      2 * A * ((A - 1) - (A + 1) * cw) / a0,
      A * ((A + 1) - (A - 1) * cw - sq) / a0,
      -2 * ((A - 1) + (A + 1) * cw) / a0,
      ((A + 1) + (A - 1) * cw - sq) / a0)
  }


  _put(i, b0, b1, b2, a1, a2) {
    const co = this.co
    const at = i * 5

    co[at]     = b0
    co[at + 1] = b1
    co[at + 2] = b2
    co[at + 3] = a1
    co[at + 4] = a2
  }


  process(input, output) {
    const {n, co, st} = this

    for (let ch = 0; ch < _CHS_; ch++) {
      const x = input[ch]
      const y = output[ch]

      for (let s = 0; s < _BLOCK_; s++) y[s] = x[s]

      // Stage by stage over the whole block rather than all stages per sample:
      // five sets of coefficients do not fit in registers, one set does
      for (let i = 0; i < n; i++) {
        const c  = i * 5
        const at = (i * _CHS_ + ch) * 2
        const b0 = co[c], b1 = co[c + 1], b2 = co[c + 2]
        const a1 = co[c + 3], a2 = co[c + 4]
        let s1 = st[at], s2 = st[at + 1]

        for (let s = 0; s < _BLOCK_; s++) {
          const xn = y[s]
          const yn = b0 * xn + s1

          s1   = b1 * xn - a1 * yn + s2
          s2   = b2 * xn - a2 * yn + DENORM
          y[s] = yn
        }

        st[at]     = s1
        st[at + 1] = s2
      }
    }
  }
}
