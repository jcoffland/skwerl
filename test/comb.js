// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The Schroeder-Moorer primitives the reverbs are built out of: the allpass and
// the damped comb, driven directly so an impulse can be a single sample.
//
// Split out of verb.js.  Freeverb is in verb.js, the FDN in fdn.js.
//
//   test/build.sh && node test/comb.js
import {driver} from './lib/driver.js'
import {peak, finite} from './lib/measure.js'
import {check, done} from './lib/check.js'

const BLOCK = 128
const RATE  = 48000

const impulse = (ch, s, b) => (!b && !s) ? 1 : 0


console.log('\nAllpass: flat magnitude')
{
  // An allpass preserves energy, so a finite input's total power comes back out
  for (const g of [0.3, 0.5, 0.9]) {
    const d = await driver('Allpass', {mix: 1, time: 5})
    d.set('feed', g)
    const [L] = d.run(400, impulse)

    let energy = 0
    for (const x of L) energy += x * x

    console.log(`    feed ${g.toFixed(1)}   energy ${energy.toFixed(5)}`)
    check(`allpass at feed ${g} preserves energy`,
      Math.abs(energy - 1) < 0.02, energy.toFixed(5))
  }
}


console.log('\nAllpass: a modulated time does not step')
{
  const d = await driver('Allpass', {mix: 1, time: 50, feed: 0.7})
  let seed = 3
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return ((seed / 2147483648) - 1) * 0.3
  }

  d.run(100, noise)
  const before = d.run(60, noise)
  d.set('time', 5)
  const during = d.run(60, noise)
  check('a time slam stays finite', finite(during))
  check('a time slam adds no blow-up', peak(during[0]) < peak(before[0]) * 4,
    `${(peak(during[0]) / peak(before[0])).toFixed(2)}x`)
}


console.log('\nCombFilter: the new damp input')
{
  const open = await driver('CombFilter', {mix: 1, freq: 200, feed: 0.9})
  const [O]  = open.run(300, impulse)

  const dark = await driver('CombFilter',
    {mix: 1, freq: 200, feed: 0.9, damp: 500})
  const [D] = dark.run(300, impulse)

  // Damping shortens the tail, because each pass through the loop loses its top
  // A comb's impulse response is a sparse train, so a block-RMS envelope
  // alternates with silence and an RT60 means nothing here.  Total energy is
  // what the feedback low pass takes out of it.
  const energy = buf => {let e = 0; for (const x of buf) e += x * x; return e}

  console.log(`    impulse energy: open ${energy(O).toFixed(3)}   500Hz ${
    energy(D).toFixed(3)}`)
  check('damping removes energy from the tail', energy(D) < energy(O) * 0.5)

  // The spectral half of it needs a dense signal: on an impulse train the
  // difference measure saturates at 2 whatever the spectrum
  const bright = buf => {
    let d = 0
    for (let i = 1; i < buf.length; i++) d += (buf[i] - buf[i - 1]) ** 2
    return d / energy(buf)
  }

  let seed = 11
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return ((seed / 2147483648) - 1) * 0.2
  }

  const nOpen = await driver('CombFilter', {mix: 1, freq: 200, feed: 0.9})
  const nDark = await driver('CombFilter',
    {mix: 1, freq: 200, feed: 0.9, damp: 500})
  const [NO] = nOpen.run(200, noise)
  const [ND] = nDark.run(200, noise)

  console.log(`    noise brightness: open ${bright(NO).toFixed(3)}   500Hz ${
    bright(ND).toFixed(3)}`)
  check('damping darkens the tail', bright(ND) < bright(NO))
  check('the comb stays finite', finite([O, D]))
  // Transparency at the default is what ab.js proves; here just confirm the
  // coefficient reached exactly 1, so the damping term is an identity
  check('an open damp gives coefficient exactly 1', open.comp.voices[0].dF === 1)
}


console.log('\nCombFilter: the first tooth lands where `freq` asks')
{
  // The delay used to be truncated to whole samples, which put 5kHz 112 cents
  // sharp -- and never flat, since truncation only ever shortens the loop.  The
  // frequencies here are the ones whose period is NOT a whole number at 48k.
  const mag = (buf, f) => {
    const w = 2 * Math.PI * f / RATE
    let re = 0, im = 0
    for (let i = 0; i < buf.length; i++) {
      re += buf[i] * Math.cos(w * i)
      im -= buf[i] * Math.sin(w * i)
    }
    return Math.hypot(re, im)
  }

  let worst = 0

  for (const freq of [55, 440, 880, 1760, 5000]) {
    const d   = await driver('CombFilter', {mix: 1, freq, feed: 0.9})
    const [L] = d.run(400, impulse)

    let best = 0, at = freq
    for (let c = -150; c <= 150; c++) {
      const f = freq * 2 ** (c / 1200)
      const m = mag(L, f)
      if (best < m) {best = m; at = f}
    }

    const cents = 1200 * Math.log2(at / freq)
    if (worst < Math.abs(cents)) worst = Math.abs(cents)
    console.log(`    ${String(freq).padStart(5)}Hz   peak at ${
      at.toFixed(1).padStart(7)}   ${
      (0 <= cents ? '+' : '') + cents.toFixed(1)} cents`)
  }

  check('every tuning lands within 5 cents', worst < 5, `${worst.toFixed(1)}c`)

  // Which interpolator closes the loop.  The cubic is a low pass whose loss
  // compounds every pass, so it costs the top of the band at a half-sample
  // offset -- 27dB down at 21kHz -- and the damping control could not then be
  // the exact bypass it claims to be.  438.36Hz is 109.5 samples at 48k, the
  // worst case; a whole-sample delay would not tell the two apart.
  const d   = await driver('CombFilter', {mix: 1, freq: RATE / 109.5, feed: 0.9})
  const [L] = d.run(600, impulse)
  const ideal = 20 * Math.log10(1 / (1 - 0.9))

  for (const k of [1, 48]) {
    let best = 0
    for (let c = -60; c <= 60; c++)
      best = Math.max(best, mag(L, RATE / 109.5 * k * 2 ** (c / 1200)))

    const db = 20 * Math.log10(best)
    console.log(`    tooth ${String(k).padStart(2)} at ${
      (RATE / 109.5 * k / 1000).toFixed(1).padStart(5)}kHz   ${
      db.toFixed(1).padStart(6)}dB   (ideal ${ideal.toFixed(1)}dB)`)
    check(`tooth ${k} keeps its height on a fractional delay`,
      Math.abs(db - ideal) < 3, `${(db - ideal).toFixed(1)}dB`)
  }
}


console.log('\nCombFilter: the line is sized from the rate, not a constant')
{
  // 20Hz is 2400 samples at 48k but 4800 at 96k.  A fixed 4096-sample line
  // wrapped instead of erroring, and asking for 20Hz gave back 136Hz.
  for (const rate of [48000, 96000]) {
    const d   = await driver('CombFilter', {mix: 1, freq: 20, feed: 0.9},
      {rate})
    const [L] = d.run(80, impulse)

    let at = 0
    for (let i = 1; i < L.length; i++) if (1e-6 < Math.abs(L[i])) {at = i; break}

    console.log(`    rate ${rate}   first echo at ${
      String(at).padStart(4)} samples   ${(rate / at).toFixed(1)}Hz`)
    check(`20Hz is 20Hz at ${rate}`, Math.abs(rate / at - 20) < 0.5)
  }
}


done('comb')
