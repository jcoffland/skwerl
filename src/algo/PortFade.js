// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {sample} from './portSwitch.js'

const FRESH = -2     // nothing heard yet, so the first port is snapped to


// The step a fade of `ms` takes at `sr`, for a step of `n` samples.  A cut is
// Infinity, and so is anything not a length.
export const fadeRate = (ms, sr, n = 1) =>
  0 < ms ? n * 1e3 / (ms * sr) : Infinity


// The crossfade a port switch makes as it moves, per voice: one gain per port
// slewing toward the port the switch is on, by `rate` a step -- 1 over the
// fade's length in steps, so Infinity is a cut.
//
// Equal power: a weight is its gain over the root of the gains' squares, so a
// fade between two uncorrelated sources holds its level.  Every gain moves from
// where it is, so a switch made part way through a fade carries on from there
// rather than stepping.
//
// What a switch reads is the LIVE list: the ports with a weight, and the weight
// each has.  Settled, that is one port at 1, so a switch that is not fading is
// the copy it was before it could fade.  Shared by all four port switches (see
// audio/InputSelect.js).
export default class PortFade {
  constructor(voices, ports) {
    const per = T => Array.from({length: voices}, () => new T(ports))
    this.g    = per(Float32Array)    // each port's gain, 0..1
    this.w    = per(Float32Array)    // ...the live ports' weights
    this.live = per(Int32Array)      // ...and which ports those are
    this.on   = new Int32Array(voices).fill(FRESH)  // settled port, -1 fading
  }


  // Advance voice `vo` one step toward port `at` of `n`, and say how many ports
  // are live
  step(vo, at, rate, n) {
    if (this.on[vo] == at) return 1
    if (this.on[vo] == FRESH || !(rate < 1)) return this.settle(vo, at)

    const g    = this.g[vo]
    const w    = this.w[vo]
    const live = this.live[vo]
    let k  = 0
    let sq = 0

    for (let i = 0; i < n; i++) {
      const v = g[i] = i == at ? Math.min(1, g[i] + rate)
        : Math.max(0, g[i] - rate)
      if (!v) continue

      live[k] = i
      w[k++]  = v
      sq     += v * v
    }

    if (k == 1 && g[at] == 1) return this.settle(vo, at)

    this.on[vo] = -1
    const norm = 1 / Math.sqrt(sq)
    for (let j = 0; j < k; j++) w[j] *= norm

    return k
  }


  // On `at` alone.  The whole bank is cleared, since a count that shrank
  // mid-fade leaves gains above `n` that a step never reaches.
  settle(vo, at) {
    this.g[vo].fill(0)
    this.g[vo][at] = this.w[vo][0] = 1
    this.live[vo][0] = at
    this.on[vo] = at
    return 1
  }


  // One sample of an input switch: the `k` live ports of `srcs`, the voice's
  // buffer for each port, at their weights
  mix(vo, k, srcs, ch, s) {
    const w    = this.w[vo]
    const live = this.live[vo]
    let v = 0

    for (let j = 0; j < k; j++) v += w[j] * sample(srcs[live[j]], ch, s)

    return v
  }
}
