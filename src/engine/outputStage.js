// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What the whole project leaves through: one headroom trim and one soft clip,
// applied once to the summed bus.
//
// These were an AudioOut concern, and could not be.  A project may hold several
// Audio Outs -- they share `ctx.outputs`, so each one summed its own voices and
// then scaled the entire bus, attenuating everything the outputs before it had
// already added.  Two measured 1.34x instead of 2x, three 1.46x instead of 3x,
// and the result moved with the order the plan happened to run them in.  There
// is one bus, so there is one place to trim it.
//
// Headroom exists because a patch's level follows its voice count, and summing
// N voices at unity is how you arrive at a clipped mix.  It used to be
// 1/sqrt(voices) inside AudioOut, which sounds adaptive but never was --
// `voices.length` is the fixed pool size, so it only ever produced a constant.
// Now it is a project parameter, in dB, and it holds still while voices come
// and go.
//
// The soft clip is the backstop for what headroom cannot predict: resonance,
// feedback, a patch simply built loud.  Below the knee it is exactly unity --
// it does not colour a mix that never reaches it -- and above, it bends to an
// asymptote at full scale rather than shearing off.  tanh' is 1 at the origin,
// so the handover at the knee is smooth in value and slope both.

export const DEFAULT_HEADROOM   = -9      // dB
export const DEFAULT_SOFT_CLIP  = true
export const MIN_HEADROOM       = -40     // dB; 0 is the most it can ever be

const KNEE = 0.7                          // unity below this, -3.1 dBFS
const SPAN = 1 - KNEE

export const dBToGain = db => Math.pow(10, db / 20)


// In place, over the channels of one block.  Returns whether anything
// non-finite had to be silenced -- the last place a NaN can be caught before it
// leaves the engine, and one the block is walked at anyway.  The caller stops
// and says where it came from (see AudioProcessor.onBadAudio).
export function outputStage(chans, gain, clip) {
  let bad = false

  for (let ch = 0; ch < chans.length; ch++) {
    const buf = chans[ch]

    for (let i = 0; i < buf.length; i++) {
      const s = buf[i] * gain

      if (!isFinite(s)) {
        buf[i] = 0
        bad    = true
        continue
      }

      const m = s < 0 ? -s : s

      if (!clip || m <= KNEE) {buf[i] = s; continue}

      const y = KNEE + SPAN * Math.tanh((m - KNEE) / SPAN)
      buf[i]  = s < 0 ? -y : y
    }
  }

  return bad
}
