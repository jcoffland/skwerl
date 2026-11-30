// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Which port a switch is on, per voice.
//
// A rising gate steps to the next one and wraps -- a round robin, one step per
// edge, so a switch driven by a note gate walks its ports as the notes come.
// A wired phase names one outright instead, dividing 0..1 evenly between them,
// and wins where it is there: a position is a position, and stepping through
// one would be two answers to the same question.
//
// The edge is still tracked while phase is driving, so unplugging it carries on
// from where the gate has got to rather than firing on a level that was already
// high.  Shared by the two selectors (see audio/InputSelect.js).
export default class PortSelect {
  constructor(voices) {
    this.sel = new Int32Array(voices)
    this.was = new Float32Array(voices)
  }


  reset() {
    this.sel.fill(0)
    this.was.fill(0)
  }


  // The port for this sample.  `phase` is null where nothing is wired to it.
  at(vo, n, gate, phase) {
    const was = this.was[vo]
    this.was[vo] = gate

    if (0 < gate && was <= 0) this.sel[vo] = (this.sel[vo] + 1) % n

    if (phase == null) return this.sel[vo] % n

    // The top of the range belongs to the last port rather than to one past it
    return Math.max(0, Math.min(n - 1, Math.floor(phase * n)))
  }
}
