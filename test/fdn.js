// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The FDN reverb -- the 8-line Hadamard network -- measured directly rather
// than through a graph, so an impulse can be a single sample.
//
// Split out of verb.js, which it was most of the running time of.
//
//   test/build.sh && node test/fdn.js
import {driver} from './lib/driver.js'
import {peak, rms, finite, decayTime} from './lib/measure.js'
import {check, done} from './lib/check.js'
import {mapWorkers} from './lib/pool.js'

const BLOCK = 128
const RATE  = 48000

const MAX_PRE_TEST = 0.2   // FDNReverb's own pre-delay maximum

const impulse = (ch, s, b) => (!b && !s) ? 1 : 0


console.log('\nFDNReverb: decay reads in seconds and means it')
{
  // Measured with the damping bypassed, which is the condition the control is
  // defined under -- with the damping in, the top decays faster by design and a
  // broadband envelope necessarily falls quicker than the 1kHz T60
  for (const want of [0.5, 1, 2, 5, 10]) {
    const d = await driver('FDNReverb',
      {mix: 1, mod: 0, pre: 0, early: 0, decay: want, damp: 1})
    const [L] = d.run(Math.ceil(want * 1.6 * RATE / BLOCK), impulse)
    const got = decayTime(L)
    const err = 100 * (got - want) / want
    console.log(`    decay ${String(want).padStart(4)}s   measured ${
      got.toFixed(2)}s   ${err < 0 ? '' : '+'}${err.toFixed(0)}%`)
    check(`T60 at ${want}s is within 12%`, Math.abs(err) < 12,
      `${got.toFixed(2)}s`)
  }
}


console.log('\nFDNReverb: damping shortens the broadband tail')
{
  const times = []
  for (const damp of [1, 0.5, 0.2, 0.05]) {
    const d = await driver('FDNReverb',
      {mix: 1, mod: 0, pre: 0, early: 0, decay: 4, damp})
    const [L] = d.run(2600, impulse)
    times.push(decayTime(L))
    console.log(`    damp ${String(damp).padStart(5)}Hz   broadband T60 ${
      times[times.length - 1].toFixed(2)}s`)
  }

  // Non-increasing rather than strictly falling: `damp` is the high band's
  // share of the decay time, so once that band is gone there is nothing left
  // for more of it to take and a 60dB broadband envelope saturates on the bass
  let mono = true
  for (let i = 1; i < times.length; i++) if (times[i - 1] < times[i]) mono = false
  check('a darker tail is never a longer one', mono)
  check('and darkening shortens it', times[times.length - 1] < times[0] * 0.8,
    `${times[0].toFixed(2)}s -> ${times[times.length - 1].toFixed(2)}s`)
}


console.log('\nFDNReverb: every line decays at the same rate')
{
  // The point of deriving gains from each line's own length.  With one shared
  // feedback the short lines die while the long ones ring, which shows up as a
  // decay that is not a straight line on a dB scale.
  const d = await driver('FDNReverb',
    {mix: 1, mod: 0, pre: 0, early: 0, decay: 4, damp: 1})
  const [L] = d.run(1600, impulse)   // ~4.3s, most of one decay

  // Fit a line to the dB envelope and report the worst deviation from it.  The
  // window has to span most of the decay: over a fraction of a second the trend
  // is smaller than the modal beating and the fit says nothing.  Skip the first
  // 0.3s, where the network is still filling in and not yet on its asymptote.
  const pts = []
  const win = BLOCK * 8
  for (let w = ((0.3 * RATE / win) | 0); (w + 1) * win < L.length; w++) {
    const r = rms(L, w * win, (w + 1) * win)
    if (1e-9 < r) pts.push([w * win / RATE, 20 * Math.log10(r)])
  }

  const n  = pts.length
  const sx = pts.reduce((a, p) => a + p[0], 0)
  const sy = pts.reduce((a, p) => a + p[1], 0)
  const sxy = pts.reduce((a, p) => a + p[0] * p[1], 0)
  const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0)
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx)
  const icept = (sy - slope * sx) / n
  const worst = Math.max(...pts.map(p => Math.abs(p[1] - (slope * p[0] + icept))))

  console.log(`    slope ${slope.toFixed(1)} dB/s (T60 ${
    (-60 / slope).toFixed(2)}s)   worst deviation ${worst.toFixed(2)} dB`)
  check('the decay is straight on a dB scale', worst < 4,
    `${worst.toFixed(2)} dB`)
}


console.log('\nFDNReverb: it has early reflections')
{
  const on  = await driver('FDNReverb', {mix: 1, mod: 0, pre: 0, early: 1})
  const off = await driver('FDNReverb', {mix: 1, mod: 0, pre: 0, early: 0})
  const [A] = on.run(60, impulse)
  const [B] = off.run(60, impulse)

  const onsetA = A.findIndex(x => 1e-6 < Math.abs(x))
  const onsetB = B.findIndex(x => 1e-6 < Math.abs(x))

  console.log(`    onset with early ${(1000 * onsetA / RATE).toFixed(1)}ms`
    + `   without ${(1000 * onsetB / RATE).toFixed(1)}ms`)
  check('the early stage arrives before the tail', onsetA < onsetB)
  check('something arrives in the first 10ms', onsetA < 0.01 * RATE)
  // Freeverb, for contrast, has nothing at all until its shortest comb
  const fv = await driver('Freeverb', {mix: 1, mod: 0, pre: 0})
  const [F] = fv.run(60, impulse)
  const onsetF = F.findIndex(x => 1e-7 < Math.abs(x))
  console.log(`    Freeverb's first arrival, for contrast: ${
    (1000 * onsetF / RATE).toFixed(1)}ms`)
  check('and far earlier than Freeverb', onsetA < onsetF)
}


console.log('\nFDNReverb: the bass control moves the low decay only')
{
  const measure = async bass => {
    const d = await driver('FDNReverb',
      {mix: 1, mod: 0, pre: 0, early: 0, decay: 3, damp: 1, bass})
    const [L] = d.run(3000, impulse)
    // Split the band crudely: the difference signal is HF-weighted, the
    // running sum LF-weighted
    let lo = 0, hi = 0, acc = 0
    const from = (1.5 * RATE) | 0
    for (let i = from; i < L.length; i++) {
      acc = acc * 0.99 + L[i]
      lo += acc * acc
      hi += (L[i] - L[i - 1]) ** 2
    }
    return {lo: Math.sqrt(lo), hi: Math.sqrt(hi)}
  }

  const tight = await measure(0.25)
  const flat  = await measure(1)
  const bloom = await measure(2)

  console.log(`    bass 0.25  low ${tight.lo.toFixed(3)}  high ${tight.hi.toFixed(3)}`)
  console.log(`    bass 1.00  low ${flat.lo.toFixed(3)}  high ${flat.hi.toFixed(3)}`)
  console.log(`    bass 2.00  low ${bloom.lo.toFixed(3)}  high ${bloom.hi.toFixed(3)}`)
  check('a bass bloom outlasts a flat tail at the bottom', flat.lo < bloom.lo)
  check('a tight bass dies sooner at the bottom', tight.lo < flat.lo)
  check('and the top is left alone',
    Math.abs(bloom.hi - flat.hi) < flat.hi * 0.5)
}


console.log('\nFDNReverb: stability at the extremes')
{
  const d = await driver('FDNReverb',
    {mix: 1, decay: 30, damp: 1, bass: 2, diff: 0.85, mod: 1, size: 2})
  d.run(60, impulse)
  const t10 = peak(d.run(3700)[0])
  const t60 = peak(d.run(19000)[0])

  console.log(`    30s decay, damp open, bass 2, mod 1: ${
    t10.toExponential(2)} at 10s -> ${t60.toExponential(2)} at 60s`)
  check('the network does not grow', t60 < t10)
  check('it stays finite', finite(d.run(400)))

  // Freeze pushes the per-line gains to the clamp, so the loop is as close to
  // marginal as it ever gets and there is no decay left to outrun the allpass
  // interpolator's own contribution.  Modulation is what supplies that, so
  // every depth has to hold -- at full mod this grew 2.7x over 30s before
  // freeze started stopping the heads.
  // Each is ~31s of audio and they share nothing, so they run three at a time
  // (lib/fdnFreeze.js); the checks read them back in the order they were
  // always printed in.
  const held = await mapWorkers(
    new URL('./lib/fdnFreeze.js', import.meta.url), {},
    [0, 0.2, 1].map(mod => ({mod})), 3)

  for (const mod of [0, 0.2, 1]) {
    const {early, late} = held.find(h => h.mod == mod)

    console.log(`    frozen at mod ${mod}: ${early.toFixed(4)} -> ${
      late.toFixed(4)} after 30s  (${(late / early).toFixed(2)}x)`)
    check(`a frozen network holds at mod ${mod}`, 0.5 < late / early)
    check(`a frozen network does not grow at mod ${mod}`, late / early < 1.05)
  }
}


console.log('\nFDNReverb: every line is allocated for its worst case')
{
  const d = await driver('FDNReverb',
    {mix: 1, size: 2, mod: 1, pre: MAX_PRE_TEST, decay: 5})
  d.run(300, impulse)

  let worst = 0, where = ''
  const lines = d.comp.voices[0].fdn.lines

  lines.forEach((line, i) => {
    const used = (line.rd + 2) / (line.mask + 1)
    if (worst < used) {worst = used; where = `line${i}`}
  })

  // The pre-delay line is tapped past its slewed head by the longest early
  // reflection, so that is what has to fit
  const pre = d.comp.voices[0].pre[0]
  const erUsed = (MAX_PRE_TEST * RATE + 0.0691 * RATE + 2) / (pre.mask + 1)
  if (worst < erUsed) {worst = erUsed; where = 'pre-delay + longest ER tap'}

  console.log(`    worst head is at ${(100 * worst).toFixed(1)}% of its buffer (${where})`)
  check('no read head reaches its buffer end', worst < 1,
    `${(100 * worst).toFixed(1)}%`)
}


done('fdn')
