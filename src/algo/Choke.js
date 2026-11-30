// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A `mute` gate silences a voice that is still sounding -- a closed hat cutting
// an open one, the one thing a drum kit cannot express with a gate alone.
//
// A fade, not a cut: zeroing a ringing envelope in one sample is a step of
// whatever it was at, which clicks.  3 ms is the shortest ramp that does not,
// and short enough that the choke still reads as instant.
export const CHOKE_SEC = 0.003


export default class Choke {
  constructor(nv) {this.gain = new Float32Array(nv).fill(1)}


  // This sample's gain for voice `vo`.  Ramps down while the gate is high and
  // snaps back the moment it falls, so nothing has to be reset between notes.
  at(vo, mute, rate) {
    if (mute <= 0) return this.gain[vo] = 1

    return this.gain[vo] =
      Math.max(0, this.gain[vo] - 1 / (CHOKE_SEC * rate))
  }
}
