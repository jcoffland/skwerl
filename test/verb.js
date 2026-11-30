// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Freeverb, measured directly rather than through a graph: the component is
// driven with hand-made buffers so an impulse can be a single sample.
//
// The FDN is in fdn.js and the Schroeder primitives in comb.js; they were all
// one file until it became the slowest test in the suite at 15s, and the three
// share nothing but an impulse.
//
//   test/build.sh && node test/verb.js
import {driver} from './lib/driver.js'
import {peak, rms, finite, decayTime} from './lib/measure.js'
import {check, done} from './lib/check.js'

const BLOCK = 128
const CHS   = 2
const RATE  = 48000

const impulse = (ch, s, b) => (!b && !s) ? 1 : 0


// Non-zero samples over a window, as a fraction.  A Schroeder tank fills in
// once the combs have circulated; a sparse multi-tap delay never does.
function density(buf, from = 0.2, to = 0.45) {
  const a = (from * RATE) | 0
  const b = (to * RATE) | 0
  let hits = 0
  for (let i = a; i < b; i++) if (1e-7 < Math.abs(buf[i])) hits++
  return hits / (b - a)
}


console.log('\nFreeverb: decay time tracks `decay`')
{
  const times = []

  for (const decay of [0.5, 0.7, 0.84, 0.92, 0.98]) {
    const d = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
    d.set('decay', decay)
    const [L] = d.run(1400, impulse)   // ~3.7s
    const t   = decayTime(L)
    times.push(t)
    console.log(`    decay ${decay.toFixed(2)}   RT60 ${
      (t == Infinity ? '>3.7' : t.toFixed(2)).padStart(5)}s   peak ${
      peak(L).toFixed(4)}`)
  }

  let mono = true
  for (let i = 1; i < times.length; i++) if (times[i] <= times[i - 1]) mono = false
  check('RT60 rises monotonically with decay', mono)
  check('a short decay is under a second', times[0] < 1, `${times[0].toFixed(2)}s`)
}


console.log('\nFreeverb: the tail is dense, not a handful of taps')
{
  const d = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
  const [L] = d.run(200, impulse)
  const fv  = density(L)

  console.log(`    200-450ms non-zero: Freeverb ${(100 * fv).toFixed(1)}%`)
  check('the tank has filled in by 200ms', 0.98 < fv, `${(100 * fv).toFixed(1)}%`)

  // Freeverb has no early reflections: the combs come first, so nothing at all
  // arrives until the shortest one circulates
  const onset = L.findIndex(x => 1e-7 < Math.abs(x))
  console.log(`    onset at sample ${onset} (${
    (1000 * onset / RATE).toFixed(1)}ms) -- the shortest comb`)
}


console.log('\nFreeverb: wet level across the decay range')
{
  for (const decay of [0.5, 0.84, 0.98]) {
    const d = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
    d.set('decay', decay)
    // A second of white noise in, so the tank reaches its steady state
    let seed = 1
    const noise = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return (seed / 2147483648) - 1
    }
    const [L] = d.run(400, noise)
    const tail = rms(L, L.length - BLOCK * 20, L.length)
    console.log(`    decay ${decay.toFixed(2)}   wet RMS ${
      tail.toFixed(4)}  (${(20 * Math.log10(tail / 0.577)).toFixed(1)} dB vs input)`)
  }
}


console.log('\nFreeverb: freeze holds, and nothing diverges')
{
  const d = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
  d.set('decay', 0.98)
  d.run(40, impulse)          // Fill the tank
  d.set('freeze', 1)
  const [L, R] = d.run(1800)  // ~5s of nothing but the frozen tail

  const early = rms(L, 0, BLOCK * 40)
  const late  = rms(L, L.length - BLOCK * 40, L.length)

  console.log(`    early ${early.toFixed(4)}   late ${late.toFixed(4)}   ratio ${
    (late / early).toFixed(3)}`)
  check('frozen tail is still sounding after 5s', 0.5 < late / early)
  check('frozen tail does not grow', late / early < 1.05)
  check('freeze stays finite', finite([L, R]))
}


console.log('\nFreeverb: a live size sweep')
{
  const d = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
  d.set('decay', 0.9)
  let seed = 7
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return ((seed / 2147483648) - 1) * 0.3
  }

  d.run(200, noise)                    // Settle
  const before = d.run(100, noise)
  d.set('size', 0.25)                  // Slam it from 1.0 to the minimum
  const during = d.run(100, noise)

  // A discontinuity in a delay line shows up as a sample-to-sample jump far
  // larger than the signal's own slew
  const jump = buf => {
    let m = 0
    for (let i = 1; i < buf.length; i++)
      m = Math.max(m, Math.abs(buf[i] - buf[i - 1]))
    return m
  }

  const a = jump(before[0]), b = jump(during[0])
  console.log(`    max step: settled ${a.toFixed(4)}   sweeping ${b.toFixed(4)}`)
  check('a size slam adds no discontinuity', b < a * 3, `${(b / a).toFixed(2)}x`)
  check('size sweep stays finite', finite(during))
}


console.log('\nFreeverb: stereo')
{
  const d = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
  const [L, R] = d.run(300, (ch, s, b) => (!b && !s && !ch) ? 1 : 0)
  check('a left-only impulse leaves the channels different',
    1e-4 < peak(L) - peak(R) || rms(L, 0, L.length) != rms(R, 0, R.length))

  const w = await driver('Freeverb', {mix: 1, mod: 0, pre: 0, width: 0})
  const [WL, WR] = w.run(300, impulse)
  let same = true
  for (let i = 0; i < WL.length; i++)
    if (1e-6 < Math.abs(WL[i] - WR[i])) {same = false; break}
  check('width 0 sums the tanks to the middle', same)
}


console.log('\nFreeverb: every line is allocated for its worst case')
{
  // A read head past the end of its buffer wraps and reads the wrong era of
  // the signal -- silently, and only at the extremes of three controls at once
  const d = await driver('Freeverb',
    {mix: 1, size: 2, spread: 1, mod: 1, decay: 0.98})
  d.run(300, impulse)

  let worst = 0, where = ''

  for (let ch = 0; ch < CHS; ch++) {
    const tank = d.comp.voices[0].tanks[ch]

    for (const [kind, lines] of [['comb', tank.combs], ['ap', tank.aps]])
      lines.forEach((line, i) => {
        // The cubic reaches one sample past the head, so `rd + 2` is the span
        const used = (line.rd + 2) / (line.mask + 1)
        if (worst < used) {worst = used; where = `${ch}/${kind}${i}`}
      })
  }

  console.log(`    worst head is at ${(100 * worst).toFixed(1)}% of its buffer (${where})`)
  check('no read head reaches its buffer end', worst < 1,
    `${(100 * worst).toFixed(1)}%`)
}


console.log('\nFreeverb: the detune at its default')
{
  const off = await driver('Freeverb', {mix: 1, mod: 0, pre: 0, decay: 0.9})
  const on  = await driver('Freeverb', {mix: 1, pre: 0, decay: 0.9})
  const [A] = off.run(600, impulse)
  const [B] = on.run(600, impulse)

  // The detune should spread the tail without changing how long it lasts or
  // how loud it is -- it is there to stop the combs ringing on one pitch
  console.log(`    RT60 mod 0 ${decayTime(A).toFixed(2)}s   mod 0.15 ${
    decayTime(B).toFixed(2)}s`)
  console.log(`    peak mod 0 ${peak(A).toFixed(4)}   mod 0.15 ${
    peak(B).toFixed(4)}`)
  check('the detune changes the tail', 1e-5 < peak(A) - peak(B) ||
    rms(A, 0, A.length) != rms(B, 0, B.length))
  check('the detune does not change the decay',
    Math.abs(decayTime(A) - decayTime(B)) < 0.25)
  check('the detune does not change the level',
    Math.abs(peak(A) - peak(B)) < peak(A) * 0.2)
  check('the detune stays finite', finite([B]))
}


done('verb')
