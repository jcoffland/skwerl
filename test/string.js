// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The string model and the pickup, measured directly rather than through a
// graph: the classes are driven with hand-made buffers so a pluck can be a
// single sample.
//
//   test/build.sh && node test/string.js
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {driver, peakOf} from './lib/driver.js'
import {installGlobals, Engine} from './lib/harness.js'
import {check, done} from './lib/check.js'
import {mapWorkers} from './lib/pool.js'
import {peak, rms, finite, dftMag, findFreq, cents, partialT60}
  from './lib/measure.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

// Before anything imports a component: several build an FFT as they load
await installGlobals()

// A quiet string, so what is being measured is the loop and nothing else: no
// polarization coupling, no bridge, no tension, and the loss filter bypassed
// (`bright` is a corner in Hz, and its maximum is exactly a bypass)
const OPEN = 20000
const BARE = {couple: 0, symp: 0, tension: 0, detune: 0, bright: OPEN}


const pluck   = (ch, s, b) => (!b && !s) ? 1 : 0
const secs    = t => Math.ceil(t * RATE / BLOCK)
const string  = (values, opts) =>
  driver('StringModel', values, {audio: 'exc', ...opts})

// A window well clear of the attack, long enough to resolve a low string
const AT  = (0.25 * RATE) | 0
const LEN = 8192


console.log('\nString: it plays the pitch it is asked for')
{
  // The four dispersion allpasses and the loss one-pole each hold the wave up
  // on its way round the loop, and `loopDelay` is what takes that back out of
  // the delay length.  Without it a string plays flat, worse the higher it goes.
  for (const stiff of [0, 0.5, 1]) {
    const errs = []

    for (const f0 of [82.41, 220, 440, 1000]) {
      const d = await string({...BARE, decay: 20, stiff, freq: f0})
      const [L] = d.run(secs(0.6), pluck)
      const got = findFreq(L, AT, LEN, f0)
      errs.push(cents(got, f0))
    }

    console.log(`    stiff ${stiff.toFixed(1)}   ${errs.map(e =>
      `${e < 0 ? '' : '+'}${e.toFixed(1)}c`).join('  ')}`)
    check(`in tune at stiff ${stiff.toFixed(1)}`,
      errs.every(e => Math.abs(e) < 12),
      `worst ${Math.max(...errs.map(Math.abs)).toFixed(1)}c`)
  }

  // The loss filter has phase delay of its own, so a dark string has to be
  // compensated differently from a bright one.  Measured EARLY: the filter's
  // own loss at the fundamental is most of the round trip once the corner is
  // near it, so a dark string is a short one whatever `decay` says, and by a
  // quarter of a second there is nothing left to find the pitch of.
  const errs = []
  for (const bright of [500, 1500, 6000]) {
    const d = await string({...BARE, decay: 20, stiff: 0.3, bright, freq: 220})
    const [L] = d.run(secs(0.2), pluck)
    errs.push(cents(findFreq(L, 0.04 * RATE | 0, 4096, 220), 220))
  }

  console.log(`    220Hz, bright 500/1500/6000Hz  ${errs.map(e =>
    `${e < 0 ? '' : '+'}${e.toFixed(1)}c`).join('  ')}`)
  check('the loss filter is compensated too',
    errs.every(e => Math.abs(e) < 12),
    `worst ${Math.max(...errs.map(Math.abs)).toFixed(1)}c`)
}


console.log('\nString: decay reads in seconds and means it')
{
  // Measured with the loss filter open, which is the condition the control is
  // defined under: `decay` is the fundamental's T60, and with a dark string the
  // top necessarily goes sooner, so a broadband envelope falls faster by design
  for (const want of [0.5, 1, 2, 5]) {
    const d = await string({...BARE, decay: want, freq: 110})
    const [L] = d.run(secs(want * 1.6), pluck)
    const got = partialT60(L, 110)
    const err = 100 * (got - want) / want

    console.log(`    decay ${String(want).padStart(3)}s   measured ${
      got.toFixed(2)}s   ${err < 0 ? '' : '+'}${err.toFixed(0)}%`)
    check(`T60 at ${want}s is within 12%`, Math.abs(err) < 12,
      `${got.toFixed(2)}s`)
  }
}


console.log('\nString: a dark string loses its top first')
{
  const bright = async b => {
    const d = await string({...BARE, bright: b, decay: 4, freq: 110})
    const [L] = d.run(secs(1.5), pluck)
    // The 8th partial against the fundamental, once the note has settled
    return dftMag(L, AT, LEN, 880) / dftMag(L, AT, LEN, 110)
  }

  const open = await bright(OPEN)
  const dark = await bright(400)

  console.log(`    8th partial vs the fundamental: bypassed ${
    open.toFixed(4)}   400Hz ${dark.toFixed(4)}`)
  check('damping takes the top off the tail', dark < open * 0.5)
}


console.log('\nString: stiffness stretches the partials')
{
  // A real steel string is not a harmonic series -- its partials run sharp, and
  // that is the whole reason the dispersion allpasses are in the loop
  const stretch = []

  for (const stiff of [0, 0.25, 0.5, 1]) {
    const d = await string({...BARE, decay: 20, stiff, freq: 110})
    const [L] = d.run(secs(0.6), pluck)
    const f1 = findFreq(L, AT, LEN, 110)
    const f4 = findFreq(L, AT, LEN, 440, 0.12)
    stretch.push(cents(f4 / f1, 4))

    console.log(`    stiff ${stiff.toFixed(2)}   4th partial ${
      (stretch[stretch.length - 1] < 0 ? '' : '+')}${
      stretch[stretch.length - 1].toFixed(1)}c from harmonic`)
  }

  let rises = true
  for (let i = 1; i < stretch.length; i++)
    if (stretch[i] <= stretch[i - 1]) rises = false

  check('at stiff 0 the series is harmonic', Math.abs(stretch[0]) < 6,
    `${stretch[0].toFixed(1)}c`)
  check('stiffness stretches it, and monotonically', rises)
  check('and reaches a real amount of it', 10 < stretch[stretch.length - 1],
    `+${stretch[stretch.length - 1].toFixed(1)}c`)
}


console.log('\nString: where it is plucked decides what is in it')
{
  // Plucking at the middle cannot excite a partial with a node there, so every
  // even one goes: the standard test of a pick-position comb
  const even = async pos => {
    const d = await string({...BARE, pos, decay: 8, freq: 110})
    const [L] = d.run(secs(0.6), pluck)
    return dftMag(L, AT, LEN, 220) / dftMag(L, AT, LEN, 110)
  }

  const off = await even(0.13)
  const mid = await even(0.5)

  console.log(`    2nd partial vs the fundamental: pos 0.13 ${
    off.toFixed(3)}   pos 0.50 ${mid.toFixed(3)}`)
  check('plucking at the middle kills the even partials', mid < off * 0.2,
    `${(100 * mid / off).toFixed(1)}% of it left`)
}


console.log('\nString: two polarizations beat against each other')
{
  // One loop decays in a straight line on a dB scale.  Two, detuned and
  // coupled, do not -- and that ripple is what a real plucked string does.
  const ripple = async (couple, detune) => {
    const d = await string(
      {...BARE, couple, detune, decay: 6, freq: 110})
    const [L] = d.run(secs(3), pluck)

    const pts = []
    const win = BLOCK * 8
    for (let w = ((0.2 * RATE / win) | 0); (w + 1) * win < L.length; w++) {
      const r = rms(L, w * win, (w + 1) * win)
      if (1e-9 < r) pts.push([w * win / RATE, 20 * Math.log10(r)])
    }

    const n   = pts.length
    const sx  = pts.reduce((a, p) => a + p[0], 0)
    const sy  = pts.reduce((a, p) => a + p[1], 0)
    const sxy = pts.reduce((a, p) => a + p[0] * p[1], 0)
    const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0)
    const m   = (n * sxy - sx * sy) / (n * sxx - sx * sx)
    const c   = (sy - m * sx) / n

    return Math.max(...pts.map(p => Math.abs(p[1] - (m * p[0] + c))))
  }

  const one = await ripple(0, 0)
  const two = await ripple(0.04, 8)

  console.log(`    worst deviation from a straight decay: uncoupled ${
    one.toFixed(2)} dB   coupled ${two.toFixed(2)} dB`)
  check('one polarization decays in a straight line', one < 2.5,
    `${one.toFixed(2)} dB`)
  check('two of them beat', one * 1.5 < two, `${two.toFixed(2)} dB`)
}


console.log('\nString: strings reach each other through the bridge')
{
  // Voices are notes here, so this is note-to-note sympathy: pluck one and the
  // other one, gated but never excited, picks it up.  It is the only thing in
  // the engine that needs every voice inside one sample loop.
  const ring = async symp => {
    const d = await string({...BARE, symp, decay: 8, freq: 110},
      {voices: 2})
    d.set('freq', 165, 1)

    let bi = 0, e0 = 0, e1 = 0

    for (; bi < secs(1.5); bi++) {
      d.run(1, (ch, s, b, vo) => (!vo && !bi && !s) ? 1 : 0)

      for (let s = 0; s < BLOCK; s++) {
        e0 += d.outputs.audio[0][0][s] ** 2
        e1 += d.outputs.audio[1][0][s] ** 2
      }
    }

    return Math.sqrt(e1 / e0)
  }

  const off = await ring(0)
  const on  = await ring(0.2)

  console.log(`    the unplucked string, against the plucked one: symp 0 ${
    off.toExponential(2)}   symp 0.2 ${(100 * on).toFixed(2)}%`)
  check('no coupling leaves it silent', off < 1e-9)
  check('coupling makes it ring', 0.005 < on, `${(100 * on).toFixed(2)}%`)
}


console.log('\nString: releasing the note damps the string')
{
  const d = await string({...BARE, decay: 20, mute: 0.1, freq: 110})
  d.set('gate', 1)

  const held = d.run(secs(0.4), pluck)
  const ref  = rms(held[0], held[0].length - BLOCK * 8, held[0].length)

  d.set('gate', 0)
  const after = d.run(secs(0.5))
  const late  = rms(after[0], after[0].length - BLOCK * 8, after[0].length)

  console.log(`    RMS at the gate ${ref.toFixed(4)} -> ${
    late.toExponential(2)} half a second later`)
  check('the mute takes the string down', late < ref * 0.01)
  check('and the voice is released', !d.ctx.voices[0].live)

  // A voice held down is a voice that must not be taken
  const h = await string({...BARE, decay: 20, freq: 110})
  h.set('gate', 1)
  h.run(secs(0.4), pluck)
  check('a string still ringing holds its voice', h.ctx.voices[0].live)
}


console.log('\nString: a reused voice does not inherit the last note')
{
  // The lines still hold whatever the last note left in them.  A new pitch is a
  // new string and starts clean; the same pitch again is a second pluck of one
  // that is still ringing, which is a sound in its own right.
  const reuse = async newFreq => {
    const d = await string({...BARE, decay: 20, freq: 110})
    d.set('gate', 1)
    const first = d.run(secs(0.3), pluck)
    const was   = rms(first[0], first[0].length - BLOCK * 8, first[0].length)

    d.set('gate', 0)
    d.run(1)                    // A falling edge, so the next is a rising one
    d.set('freq', newFreq)
    d.set('gate', 1)
    const after = d.run(secs(0.3))

    return rms(after[0], after[0].length - BLOCK * 8, after[0].length) / was
  }

  const same = await reuse(110)
  const moved = await reuse(220)

  console.log(`    still sounding after the next note-on: same pitch ${
    (100 * same).toFixed(0)}%   an octave up ${(100 * moved).toFixed(3)}%`)
  check('a new pitch starts from silence', moved < 0.01)
  check('the same pitch keeps ringing', 0.5 < same)
}


console.log('\nString: a vibrato does not feed the loop')
{
  // The allpass interpolator is unity magnitude but it is NOT passive while the
  // read head moves (see FDNReverb), and a string's round-trip gain is far
  // closer to 1 than a reverb's.  A 30s bend at the longest decay is the worst
  // case the controls can ask for.
  const d = await string({...BARE, decay: 30, freq: 110})
  let t = 0

  const wobble = () => {
    const f = 110 * Math.pow(2, 0.5 * Math.sin(2 * Math.PI * 5 * t) / 12)
    d.set('freq', f)
    t += BLOCK / RATE
  }

  const early = rms(d.run(secs(1), pluck, wobble)[0], 0, secs(1) * BLOCK)
  const mid   = d.run(secs(14), () => 0, wobble)
  const late  = d.run(secs(14), () => 0, wobble)

  const a = rms(mid[0], 0, mid[0].length)
  const b = rms(late[0], 0, late[0].length)

  console.log(`    50c vibrato at 5Hz, 30s: ${early.toFixed(4)} -> ${
    a.toFixed(4)} -> ${b.toFixed(4)}`)
  check('a swept string keeps decaying', b < a, `${(b / a).toFixed(3)}x`)
  check('and stays finite', finite(late))
}


console.log('\nString: every line is allocated for its worst case')
{
  // A read head past the end of its buffer wraps and reads the wrong era of the
  // signal -- silently, and only at the extremes of several controls at once
  const d = await string({freq: 20, decay: 30, tension: 1, detune: 40,
    stiff: 0, bright: OPEN, couple: 0.1, symp: 0.2, pos: 0.5})
  d.run(secs(2), pluck)

  let worst = 0, where = ''
  for (const [kind, line] of [['a', d.comp.voices[0].a],
    ['b', d.comp.voices[0].b]]) {
    const used = (line.rd + 2) / (line.mask + 1)
    if (worst < used) {worst = used; where = kind}
  }

  console.log(`    worst head is at ${
    (100 * worst).toFixed(1)}% of its buffer (${where})`)
  check('no read head reaches its buffer end', worst < 1,
    `${(100 * worst).toFixed(1)}%`)
}


console.log('\nString: every control is worth turning')
{
  // The guard against the failure that is easy to ship and hard to see: a range
  // that spends most of its travel doing nothing.  Each of these is a span
  // measured end to end, and each one has been too small at some point.
  const held = {...BARE, decay: 20, freq: 110}

  // Energy still there after a fifth of a second, against the attack's own.
  // A fitted T60 needs several windows inside 45 dB of the peak and a 0.2s
  // decay does not have them, so it returns NaN and the span reads as broken.
  const left = async decay => {
    const d = await string({...BARE, decay, freq: 110})
    const [L] = d.run(secs(0.6), pluck)
    return 20 * Math.log10(rms(L, 9600, 24000) / rms(L, 0, 4800))
  }
  const fast = await left(0.2), slow = await left(20)
  console.log(`    decay    left at 0.2s ${fast.toFixed(0)} dB -> ${
    slow.toFixed(0)} dB`)
  check('decay spans dead to ringing', 30 < slow - fast,
    `${(slow - fast).toFixed(0)} dB`)

  const stretch = async stiff => {
    const d = await string({...held, stiff})
    const [L] = d.run(secs(0.6), pluck)
    return cents(findFreq(L, AT, LEN, 440, 0.12) / findFreq(L, AT, LEN, 110), 4)
  }
  const flat = await stretch(0), sharp = await stretch(1)
  console.log(`    stiff    4th partial ${flat.toFixed(0)}c -> ${
    sharp.toFixed(0)}c`)
  check('stiff reaches real inharmonicity', 100 < sharp - flat,
    `${(sharp - flat).toFixed(0)}c`)

  // Tension is level dependent, like the pickup's field, so it is measured with
  // the excitation a string actually gets: a BURST.  A single impulse has a
  // mean magnitude of one period's worth -- 1/436 here -- so the envelope
  // tension reads never leaves the floor and the control looks broken.
  let seed = 9
  const burst = (ch, s, b) => {
    if (b || 200 <= s) return 0
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 2147483648) - 1
  }

  // A wide scan: at the top of the range this is two semitones, and a +-6%
  // window cannot see past one.  Measured where the bloom peaks -- the envelope
  // it follows has a 20ms attack, so it is not at the very first sample.
  const bloom = async tension => {
    const d = await string({...held, tension})
    const [L] = d.run(secs(4), burst)
    return cents(findFreq(L, 12288, 8192, 110, 0.25) /
      findFreq(L, 160000, 8192, 110), 1)
  }
  const stiffPitch = await bloom(0), bent = await bloom(1)
  console.log(`    tension  bloom ${stiffPitch.toFixed(1)}c -> ${
    bent.toFixed(1)}c`)
  check('tension bends the attack audibly', 40 < bent - stiffPitch,
    `${(bent - stiffPitch).toFixed(0)}c`)

  // `mute` measured 100ms past the gate, not across it: the note's own attack
  // dominates the first few ms whatever the release is doing
  const tail = async mute => {
    const d = await string({...held, mute})
    d.set('gate', 1)
    const on = d.run(secs(0.4), pluck)
    const ref = rms(on[0], on[0].length - 4000, on[0].length)
    d.set('gate', 0)
    const off = d.run(secs(0.4))
    return 20 * Math.log10(rms(off[0], 4800, 14400) / ref)
  }
  const chug = await tail(0.03), ring = await tail(8)
  console.log(`    mute     release ${chug.toFixed(0)} dB -> ${
    ring.toFixed(0)} dB`)
  check('mute spans instant to barely damped', 30 < ring - chug,
    `${(ring - chug).toFixed(0)} dB`)
}


console.log('\nString: a unison on one bridge does not run away')
{
  // The bridge broadcasts, so it cannot be antisymmetrised the way the two
  // polarizations are -- and a unison is the case where every string it feeds
  // is in phase with every other, which is what the linear loss in `keep` is
  // there to cover.  Four strings, same pitch, the longest decay, most symp.
  const d = await string({...BARE, freq: 110, decay: 30, symp: 0.2,
    couple: 0.1, detune: 8}, {voices: 4})

  let bi = 0
  const feed = (ch, s) => (bi < 4 && !s) ? 1 : 0
  const level = blocks => {
    let e = 0
    for (let b = 0; b < blocks; b++, bi++) {
      d.run(1, feed)
      for (let vo = 0; vo < 4; vo++)
        for (let s = 0; s < BLOCK; s++) e += d.outputs.audio[vo][0][s] ** 2
    }
    return Math.sqrt(e / (blocks * BLOCK * 4))
  }

  const early = level(400)
  level(3000)
  const late = level(400)

  console.log(`    four strings on one bridge, 20s: ${early.toFixed(4)} -> ${
    late.toFixed(4)}  (${(late / early).toFixed(3)}x)`)
  check('a coherent bridge does not grow', late < early, `${
    (late / early).toFixed(3)}x`)
}


console.log('\nString: nothing diverges at the extremes')
{
  const d = await string({freq: 20, decay: 30, tension: 1, detune: 40,
    stiff: 1, bright: OPEN, couple: 0.1, symp: 0.2}, {voices: 4})
  const out = d.run(secs(4), (ch, s, b) => (b < 4) ? Math.sin(s) : 0)
  check('the extremes stay finite', finite(out))
  check('and in range', peak(out[0]) < 20, peak(out[0]).toFixed(2))
}


console.log('\nPickup: the coil resonates where it is told to')
{
  // Scanned with sines, one per point.  This was a noise burst and a scan for
  // the loudest DFT bin, and it passed -- on the one noise realization it
  // happened to use.  Reseeded, the 12kHz case landed on a spike at 5600Hz: 53%
  // out, and a failed assertion.  It was never measuring the resonance; it was
  // measuring the resonance plus a cooperative seed, and the +/-25% tolerance
  // it needed to survive that was wide enough to hide the peak moving anywhere.
  const freqs = []
  for (let f = 200; f < 20000; f += 50) freqs.push(f)

  // Six scans of 396 renders each, and they share nothing, so they go out to
  // worker threads (lib/peakScan.js) -- this one block was 13.4s of the file's
  // 15.5s.  The checks below read the results back in the order they were
  // always printed in.
  const TONES = [1500, 3000, 6000, 12000]
  const scan  = (key, v) =>
    ({key, name: 'Pickup', freqs,
      values: {drive: 0, pos: 0.01, coil: 0, ...v}})

  const done = await mapWorkers(
    new URL('./lib/peakScan.js', import.meta.url), {}, [
      // At a high Q the resonance is where `tone` says, to inside a scan step
      ...TONES.map(tone => scan(tone, {tone, res: 8})),

      // And at a realistic Q the AUDIBLE peak sits above `tone`, because the
      // differentiator's rising tilt pulls the peak of the product up off the
      // resonance's own centre.  Confirmed by how it scales: the shift is 11.3%
      // at res 2, 5.4% at 4, 1.7% at 8 and 0.8% at 12, which is what a broad
      // resonance under a ramp does and nothing else would.  Worth pinning down
      // -- it means a Pickup does not peak where its knob is set, by design.
      scan('broad', {tone: 12000, res: 2}),
      scan('sharp', {tone: 12000, res: 12}),
    ], 6)

  const at = Object.fromEntries(done.map(r => [r.key, r.at]))

  for (const tone of TONES) {
    console.log(`    tone ${String(tone).padStart(5)}Hz   peak at ${
      String(at[tone]).padStart(5)}Hz`)
    check(`the peak is where tone ${tone} put it`,
      Math.abs(at[tone] - tone) < tone * 0.03, `${at[tone]}Hz`)
  }

  check('a broad coil peaks above where it is tuned',
    at.sharp * 1.05 < at.broad,
    `${at.broad}Hz broad against ${at.sharp}Hz sharp`)
}


console.log('\nPickup: where it sits decides what it can hear')
{
  // A pickup under a partial's node cannot see that partial at all.  With the
  // coil at a quarter of the string, the null lands on the second.
  const level = async pos => {
    const d = await driver('Pickup',
      {pos, freq: 110, drive: 0, coil: 0, res: 0.7, tone: 18000})
    const [L] = d.run(secs(0.7), (ch, s, b) =>
      Math.sin(2 * Math.PI * 220 * (b * BLOCK + s) / RATE))
    return rms(L, AT, AT + LEN)
  }

  const off = await level(0.1)
  const on  = await level(0.5)

  console.log(`    a 220Hz partial on a 110Hz string: pos 0.10 ${
    off.toFixed(4)}   pos 0.50 ${on.toFixed(4)}`)
  check('the comb nulls the partial over the coil', on < off * 0.1,
    `${(100 * on / off).toFixed(1)}%`)
}


console.log('\nPickup: the field makes even harmonics')
{
  // A whole number of periods of the test tone, or the rectangular window's
  // leakage off the fundamental lands in the harmonic's bin at -50dB and reads
  // as distortion that is not there
  const WIN = 96 * 85

  const second = async drive => {
    const d = await driver('Pickup',
      {drive, pos: 0.01, coil: 0, res: 0.7, tone: 18000})
    const [L] = d.run(secs(0.7), (ch, s, b) =>
      0.7 * Math.sin(2 * Math.PI * 500 * (b * BLOCK + s) / RATE))
    return dftMag(L, AT, WIN, 1000) / dftMag(L, AT, WIN, 500)
  }

  const clean = await second(0)
  const hot   = await second(0.8)

  console.log(`    2nd harmonic of a 500Hz sine: drive 0 ${
    clean.toExponential(2)}   drive 0.8 ${(100 * hot).toFixed(1)}%`)
  check('a clean pickup adds no second harmonic', clean < 1e-4)
  check('drive adds one', 0.02 < hot, `${(100 * hot).toFixed(1)}%`)
}


console.log('\nPickup: drive reaches, and its reach follows the input')
{
  // What bit twice: the law is a function of displacement over GAP, so the knob
  // is the scale between the two and its effect is linear in how hot the input
  // is.  Scaled for a signal around a tenth of full scale -- what the string
  // delivers -- so the whole knob has to work there.
  const WIN = 96 * 85

  const h2 = async (amp, drive) => {
    const d = await driver('Pickup',
      {drive, pos: 0.02, coil: 0, res: 2.5, tone: 3000, freq: 110})
    const [L] = d.run(280, (ch, s, b) =>
      amp * Math.sin(2 * Math.PI * 500 * (b * BLOCK + s) / RATE))
    return dftMag(L, AT, WIN, 1000) / dftMag(L, AT, WIN, 500)
  }

  const knobs = [0.25, 0.5, 0.75, 1]
  const got = []
  for (const k of knobs) got.push(await h2(0.1, k))

  console.log(`    2nd harmonic at a 0.1 input: ${got.map((v, i) =>
    `${knobs[i]} -> ${(100 * v).toFixed(1)}%`).join('   ')}`)

  let rises = true
  for (let i = 1; i < got.length; i++) if (got[i] <= got[i - 1]) rises = false
  check('the whole knob works at the level a string arrives at', rises)
  check('and the top of it is unmistakable', 0.4 < got[got.length - 1],
    `${(100 * got[got.length - 1]).toFixed(0)}%`)

  // Half the knob at five times the level, so the reach is demonstrably the
  // product and not the knob alone
  const quiet = await h2(0.02, 1)
  const loud  = await h2(0.1, 0.5)
  console.log(`    full knob at 0.02 in ${(100 * quiet).toFixed(1)}%   half a` +
    ` knob at 0.1 in ${(100 * loud).toFixed(1)}%`)
  check('reach is the knob times the level, not the knob', quiet < loud)
}


console.log('\nPickup: nothing diverges at the extremes')
{
  const d = await driver('Pickup',
    {drive: 0.99, res: 12, tone: 18000, pos: 0.5, freq: 20, coil: 1})
  const out = d.run(secs(0.5), (ch, s) => Math.sin(s * 0.1) * 4)
  console.log(`    a +-4 input at Q 12: peak out ${peak(out[0]).toFixed(2)}`)
  check('the extremes stay finite', finite(out))
}


console.log('\nElectric Guitar: the shipped library entry runs')
{
  // The file itself, not a copy of it here: a face whose ref names a port that
  // moved would still load, publish nothing, and go quiet -- which is exactly
  // the failure a hand-written library entry has and a class component cannot
  const con = (srcID, srcPort, dstID, dstPort) =>
    ({srcID, srcPort, dstID, dstPort})
  const lib = JSON.parse(readFileSync(
    join(here, '../media/libraries/strings.skwerl-lib'), 'utf8'))
  const entry = lib.components['Electric Guitar']

  const load = async () => {
    const e = new Engine()
    await e.load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 8},
        gtr:  {...JSON.parse(JSON.stringify(entry)), x: 0, y: 0},
        vsum: {type: 'VoiceSum', x: 8, y: 0},
        out:  {type: 'AudioOut', x: 12, y: 0},
      },
      connections: [
        con('midi', 'note', 'gtr', 'note'),
        con('gtr', 'audio', 'vsum', 'audio'),
        con('vsum', 'audio', 'out', 'audio'),
      ],
    })
    return e
  }

  const e = await load()

  // ONE face port, four inner inputs: the string's bundle, the pickup's comb,
  // the pick envelope's gate and the level.  A PORT on the face, so those are
  // the ports under another name and a wire into it feeds every one -- where a
  // control would be a port of its own, layered over them (see
  // AudioGraph._faceEdges).  Which LANE each is handed is that port's own
  // business, not this wire's (see engine/portTypes/note.js).
  const fan = e.graph.resolveInputs('gtr', 'note')
  console.log(`    note reaches ${fan.map(f =>
    `${f.id}.${f.port}`).join(', ')}`)
  check('the note port fans out to every leaf that takes one',
    fan.length == 4 && fan.some(f => f.id == 'gtr/pu') &&
    fan.some(f => f.id == 'gtr/str' && f.port == 'note'))
  check('  each wired, not layered',
    fan.every(f => !e.graph.components.get(f.id)?.layers(f.port)))

  const out = e.run(300, {2: g => g.noteOn(40), 150: g => g.noteOff(40)})
  console.log(`    a low E: peak ${peak(out[0]).toFixed(4)}   RMS ${
    rms(out[0], 0, out[0].length).toFixed(4)}`)
  check('it makes a sound', 0.01 < peak(out[0]))
  check('and a finite one', finite(out))

  // A face knob has to reach the leaf it refs, or the whole face is decoration.
  // Measured with the note still held, so it is `decay` being read and not the
  // release mute that would take the string down whatever decay said.
  const tailOf = async decay => {
    const g = await load()
    g.setValue('gtr', 'decay', decay)
    const o = g.run(300, {2: n => n.noteOn(40)})
    return rms(o[0], o[0].length - BLOCK * 20, o[0].length)
  }

  const long  = await tailOf(25)
  const short = await tailOf(0.3)

  console.log(`    still sounding at 0.8s: decay 25s ${
    long.toFixed(4)}   decay 0.3s ${short.toExponential(2)}`)
  check('a face value reaches the leaf it refs', short * 10 < long,
    `${(long / short).toFixed(0)}x`)
}


done('string')
