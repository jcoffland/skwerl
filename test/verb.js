// Freeverb, Allpass and the Schroeder-Moorer comb, measured directly rather
// than through a graph: the component classes are driven with hand-made buffers
// so an impulse can be a single sample.
//
//   test/build.sh && node test/verb.js
import {driver} from './driver.js'
import {peak, rms, finite, decayTime} from './measure.js'

const BLOCK = 128
const CHS   = 2
const RATE  = 48000

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(46)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


const MAX_PRE_TEST = 0.2   // FDNReverb's own pre-delay maximum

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
  for (const mod of [0, 0.2, 1]) {
    const f = await driver('FDNReverb', {mix: 1, decay: 4, mod})
    f.run(60, impulse)
    f.set('freeze', 1)
    const early = rms(f.run(400)[0], 0, 400 * BLOCK)
    const late  = rms(f.run(11000)[0], 0, 11000 * BLOCK)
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

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed')
process.exit(failed ? 1 : 0)
