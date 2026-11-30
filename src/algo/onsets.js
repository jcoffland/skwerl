// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where the attacks are, in a buffer.
//
// What it is FOR is chopping a sample up: the boundaries a break should be cut
// on, so each hit becomes a region of its own with its own effects (see
// ui/kinds/sample/SampleEditor.detect).  That is a narrower job than onset detection
// in general, and it decides the design:
//
//  - It runs on the MAIN THREAD over a whole file, so it is one pass of
//    arithmetic over an envelope and not an FFT per frame.  A spectral flux
//    detector hears a pitch change with no attack in it, which is not
//    something anyone wants to cut on.
//  - A cut lands just BEFORE the attack, never on it: half a millisecond late
//    and the transient is on the end of the region before, which is the one
//    audible way to get this wrong.
//  - It is deliberately conservative.  A missed hit is one drag to fix; a
//    false one is a region to find and merge, and a break chopped into sixty
//    pieces is worse than not chopping it.
//
// The method is energy flux with an adaptive floor, which is the oldest
// percussive onset detector there is and still the right one for drums:
//
//   0. a high-pass, because low frequency PHASE is not an onset
//   1. a log-energy envelope, one value per hop
//   2. its positive difference -- energy that ARRIVED, ignoring decay
//   3. a threshold that follows the local median, so a quiet passage is judged
//      against quiet and a loud one against loud
//   4. peak picking with a minimum gap, and a walk back to the foot of the rise
//
// Step 0 is not optional and it is not tidying.  A block is 5ms and one cycle
// of a 50Hz kick is 20ms, so consecutive blocks catch different parts of the
// same cycle and the energy between them swings by a factor of five -- which
// reads as an attack every other block, all the way down the tail.  Measured on
// one bass drum: seventeen onsets, sixteen of them in the decay (2026-09-22).

// One value per HOP of the envelope, measured over the WIN before it.
//
// BACKWARD, which is the whole reason the answer is where the attack is.  A
// window that reaches forward sees a hit up to its own length early, and every
// onset came out 30ms before the sound; one that reaches back sees it no more
// than a hop late, and the walk to the foot of the rise takes that off again
// (measured, 2026-09-22).
//
// 20ms over 5ms.  The hop is what the answer is rounded to; the window has to
// span a CYCLE of the lowest thing it will meet, or consecutive windows catch
// different parts of one and the envelope alternates every block -- which is a
// drum roll to a flux detector, and was exactly what a bass drum's tail came
// out as (env 4.9, 2.9, 4.9, 2.8 ... on a 100Hz kick, 2026-09-22).
const HOP = 0.005
const WIN = 0.020

// How close two onsets may be.  A drum roll is the limit case and 30ms is
// about where a human stops hearing two hits as two.
const GAP = 0.030

// What the high-pass leaves.  Above the fundamental of anything anyone calls
// bass and below the click of the attack itself: an attack is broadband and
// survives this, a decaying low tone does not.
const HIGH = 200

// How far over the local median a rise has to be, and the floor under that --
// so silence with a little noise in it does not produce an onset per hop.
//
// The floor is measured and not guessed: white noise at -10dBFS tops out at a
// flux of 0.25, and the quietest hit worth finding -- one at -34dBFS -- gives
// 0.83.  0.4 sits between them with room either side (2026-09-22).
const MULT = 1.6
const FLOOR = 0.4

// How far either side the median is taken over, in hops: a little under half a
// second, which is longer than a hit and shorter than an arrangement.
const MED = 40


// Every channel summed and high-passed, which is what the envelope is taken
// over.  Two one-pole sections, so 50Hz comes back 24dB down against 200Hz and
// the tail of a kick stops looking like a drum roll.
export function highOf(chans, rate, fc = HIGH) {
  const n = chans[0]?.length ?? 0
  const out = new Float32Array(n)
  const a = 1 / (1 + 2 * Math.PI * fc / rate)

  let y1 = 0, x1 = 0, y2 = 0, x2 = 0

  for (let i = 0; i < n; i++) {
    let x = 0
    for (const ch of chans) x += ch[i]
    x /= chans.length

    y1 = a * (y1 + x - x1)
    x1 = x
    y2 = a * (y2 + y1 - x2)
    x2 = y1
    out[i] = y2
  }

  return out
}


// The log-energy envelope: one value per hop over a signal already high-passed.
// LOG, so a threshold means the same thing at -40dB as at -6dB -- which is the
// whole of what makes the adaptive floor work.
export function envelopeOf(chans, rate, hop, win = Math.round(WIN * rate)) {
  const x = Array.isArray(chans) ? highOf(chans, rate) : chans
  const out = new Float32Array(Math.max(0, Math.floor(x.length / hop) + 1))

  for (let i = 0; i < out.length; i++) {
    const end  = Math.min(x.length, i * hop)
    const from = Math.max(0, end - win)
    let sum = 0

    for (let j = from; j < end; j++) sum += x[j] * x[j]

    out[i] = Math.log(1 + sum / Math.max(1, end - from) * 1e4)
  }

  return out
}


// ...and what ARRIVED between one hop and the next.  Positive only: a decay is
// not an onset, and half of what an envelope does is decay.
export function fluxOf(env) {
  const out = new Float32Array(env.length)

  for (let i = 1; i < env.length; i++)
    out[i] = Math.max(0, env[i] - env[i - 1])

  return out
}


// The median of `f` over [i - MED, i + MED], which is what each rise is judged
// against.  A median and not a mean: one big hit must not lift the bar for the
// hits around it, and that is exactly what an average does.
function medianAt(f, i, half, scratch) {
  const lo = Math.max(0, i - half)
  const hi = Math.min(f.length, i + half + 1)
  const n  = hi - lo

  for (let j = 0; j < n; j++) scratch[j] = f[lo + j]

  const part = scratch.subarray(0, n)
  part.sort()

  return part[n >> 1]
}


// Every hop that is a local maximum, over the floor, and far enough from the
// last one taken
export function pickPeaks(flux, gapHops, {mult = MULT, floor = FLOOR,
  med = MED} = {}) {
  const out = []
  const scratch = new Float32Array(med * 2 + 1)
  let last = -Infinity

  for (let i = 1; i < flux.length - 1; i++) {
    const v = flux[i]
    if (v <= flux[i - 1] || v < flux[i + 1]) continue
    if (v < floor) continue
    if (v < medianAt(flux, i, med, scratch) * mult + floor) continue
    if (i - last < gapHops) continue

    out.push(i)
    last = i
  }

  return out
}


// ...and where each of those really begins: the foot of the rise, which is the
// lowest the envelope gets in the hop or two before the peak.  A cut placed on
// the peak itself leaves the attack on the end of the piece before it, which is
// the one mistake here that is actually audible -- so the bias is always EARLY,
// by a block at most.
function footOf(env, i, back) {
  let best = i
  for (let j = Math.max(0, i - back); j < i; j++)
    if (env[j] < env[best]) best = j

  return best
}


// The onsets in a buffer, as FILE FRAMES.
//
// `chans` is every channel, `rate` what it is at.  Everything else has a
// default that suits a drum loop; the options are here for the test, which is
// the only caller that has ever wanted anything else.
export function onsetsIn(chans, rate, opts = {}) {
  if (!chans?.length || !rate) return []

  const hop = Math.max(1, Math.round((opts.hop ?? HOP) * rate))
  const win = Math.max(hop, Math.round((opts.win ?? WIN) * rate))
  const gap = Math.max(1, Math.round((opts.gap ?? GAP) * rate / hop))

  const env  = envelopeOf(chans, rate, hop, win)
  const flux = fluxOf(env)

  return pickPeaks(flux, gap, opts).map(i => footOf(env, i, 1) * hop)
}
