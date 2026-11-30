// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Fresh PRNG seeds, for the components that want a stream of their own -- one
// per voice, per channel, per instance.
//
// The state advances by an LCG, but what comes OUT goes through an avalanche
// first, and that is the whole point.  Consumers run the SAME LCG onward from
// the seed they are handed (`RandomWalk`, `Noise`), so handing out consecutive
// STATES put every generator in a patch on one shared orbit a step or two
// apart.  Two measured consequences:
//
//  - two voices of Random Walk walked the same walk offset by one draw.  A walk
//    is a running sum, so they could differ only by the terms that did not
//    overlap -- bounded by twice the step size for ever, where independent
//    walks diverge as sqrt(k).  Measured spread across 4 voices: 0.63 of the
//    2.0 range, against 1.16 for independent streams.
//  - Noise's right channel was its left delayed by ONE SAMPLE, correlation
//    1.0000.  A comb filter rather than stereo, and N voices summing
//    coherently rather than as sqrt(N).
//
// The avalanche is murmur3's 32-bit finalizer.  A bijection, so no seed is
// lost; it just means successive seeds land at unrelated points on the orbit
// rather than next door to each other.
export function mix32(h) {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}


export default function seedSource(state) {
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return mix32(state)
  }
}
