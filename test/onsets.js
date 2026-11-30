// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where the attacks are, which is what chopping a sample up is aimed at (see
// algo/onsets.js).
//
// The thing this has to get right is not "did it find something near the hit"
// -- an energy detector always does -- but WHERE: a cut has to land before the
// attack and not on it, because a transient left on the end of the region
// before it is the one audible way to chop a break wrong.  So every check here
// measures the offset and its SIGN.
//
//   node test/onsets.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './lib/harness.js'
import {join} from 'path'
import {check, done} from './lib/check.js'

await installGlobals()

const {onsetsIn, envelopeOf, fluxOf} =
  await import(join(WORK, 'algo/onsets.js'))

const RATE = 48000

// A hit: a few milliseconds of noise under an exponential decay, which is what
// every percussive attack looks like to an envelope
const hit = (buf, at, len = 0.12, amp = 1) => {
  const n = Math.round(len * RATE)

  for (let i = 0; i < n && at + i < buf.length; i++)
    buf[at + i] += amp * Math.exp(-i / (RATE * 0.03)) *
      (Math.sin(i * 0.7) * 0.5 + (i % 17 < 8 ? 0.5 : -0.5))
}

const track = (secs, ats, amp = 1) => {
  const buf = new Float32Array(Math.round(secs * RATE))
  for (const t of ats) hit(buf, Math.round(t * RATE), 0.12, amp)
  return buf
}

const secs = f => f / RATE
const near = (a, b, tol) => Math.abs(a - b) <= tol


console.log('-- a row of hits, found where they start')
{
  const ats = [0.1, 0.6, 1.1, 1.6, 2.1]
  const got = onsetsIn([track(2.6, ats)], RATE).map(secs)

  check('one onset per hit', got.length == ats.length,
    `${got.length}: ${got.map(t => t.toFixed(3)).join(' ')}`)

  // The sign is the point: a cut on or after the attack leaves it behind
  let worst = 0, late = 0

  for (let i = 0; i < Math.min(got.length, ats.length); i++) {
    const d = got[i] - ats[i]
    worst = Math.max(worst, Math.abs(d))
    if (0 < d) late = Math.max(late, d)
  }

  // The SIGN is what matters: early by a block is a clean cut, late by a
  // sample leaves the attack on the end of the region before
  check('...none of them late', late <= 0.001, `${(late * 1000).toFixed(1)}ms`)
  check('...and none more than a block early', worst <= 0.006,
    `${(worst * 1000).toFixed(1)}ms`)
}


console.log('\n-- what it must NOT find')
{
  const quiet = new Float32Array(Math.round(2 * RATE))

  check('silence has no onsets', !onsetsIn([quiet], RATE).length)

  // Noise at a steady level is not a row of attacks, however loud
  const hiss = new Float32Array(Math.round(2 * RATE))
  let seed = 1
  for (let i = 0; i < hiss.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    hiss[i] = (seed / 0x3fffffff - 1) * 0.3
  }

  check('steady noise is not a row of attacks',
    onsetsIn([hiss], RATE).length < 2, `${onsetsIn([hiss], RATE).length}`)

  // A held tone that never restarts has one attack: its own beginning
  const tone = new Float32Array(Math.round(2 * RATE))
  for (let i = Math.round(0.5 * RATE); i < tone.length; i++)
    tone[i] = Math.sin(i * 2 * Math.PI * 220 / RATE) * 0.5

  const one = onsetsIn([tone], RATE)
  check('a held tone has one', one.length == 1, `${one.length}`)
  check('...at its start', one.length == 1 && near(secs(one[0]), 0.5, 0.006),
    one.length ? secs(one[0]).toFixed(3) : '')
}


// The bug that cost the most, as a check.  A window shorter than one cycle of
// what it is measuring catches a different part of that cycle each time, so the
// envelope alternates every block -- which a flux detector reads as a drum roll.
// One bass drum came out as seventeen onsets, sixteen of them in its own decay
// (2026-09-22).
console.log('\n-- a low decaying tone is one attack, not a roll')
{
  for (const hz of [50, 100, 150]) {
    const buf = new Float32Array(Math.round(1.5 * RATE))
    const at  = Math.round(0.2 * RATE)

    for (let i = at; i < buf.length; i++)
      buf[i] = Math.sin((i - at) * 2 * Math.PI * hz / RATE) *
        Math.exp(-(i - at) / (RATE * 0.25))

    const got = onsetsIn([buf], RATE)

    check(`a decaying ${hz}Hz tone is one onset`, got.length == 1,
      `${got.length}` + (got.length ? ` at ${secs(got[0]).toFixed(3)}` : ''))
  }
}


console.log('\n-- the adaptive floor')
{
  // Quiet hits after loud ones.  A fixed threshold set by the loud passage
  // misses every one of the quiet ones, which is what the median is for.
  const buf = track(3.2, [0.1, 0.6, 1.1])
  for (const t of [1.8, 2.3, 2.8]) hit(buf, Math.round(t * RATE), 0.12, 0.06)

  const got = onsetsIn([buf], RATE).map(secs)

  check('the quiet hits are found too', got.length == 6,
    got.map(t => t.toFixed(2)).join(' '))
}


console.log('\n-- two hits closer than the gap are one')
{
  const got = onsetsIn([track(1, [0.2, 0.21])], RATE)

  check('a flam is one onset', got.length == 1, `${got.length}`)
}


console.log('\n-- stereo is measured over both channels')
{
  const l = track(1.2, [0.2])
  const r = track(1.2, [0.7])
  const got = onsetsIn([l, r], RATE).map(secs)

  check('a hit on either side counts', got.length == 2,
    got.map(t => t.toFixed(2)).join(' '))
}


console.log('\n-- the parts, on their own')
{
  const buf = track(1, [0.3])
  const hop = Math.round(0.005 * RATE)
  const env = envelopeOf([buf], RATE, hop)

  check('the envelope is one value per hop',
    Math.abs(env.length - buf.length / hop) < 5, `${env.length}`)
  check('...quiet before the hit and loud after',
    env[10] < 0.01 && 0.1 < env[Math.round(0.31 * RATE / hop)],
    `${env[10].toFixed(4)} -> ${env[Math.round(0.31 * RATE / hop)].toFixed(3)}`)

  const flux = fluxOf(env)
  let neg = 0
  for (const v of flux) if (v < 0) neg++

  check('flux is never negative -- a decay is not an onset', !neg)
}


done('onsets')
