// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The Moog ladder: that the curve the UI draws IS the filter that runs, that
// the two ends of the resonance travel do what the closed form says, and that
// nothing in a feedback loop with a saturator in it runs away.
//
// The drawn response is exact here rather than an approximation, because the
// feedback carries no delay -- so this test holds the DSP to 0.05dB of the
// curve instead of to a trend.  See algo/Ladder.js and algo/svfMag.js.
//
//   test/build.sh && node test/moog.js
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {driver} from './lib/driver.js'
import {dftMag, findFreq, peak, rms, finite, cents} from './lib/measure.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const RATE  = 48000
const BLOCK = 128

const {bandParams, bandDb} = await import(join(WORK, 'algo/svfMag.js'))
const {ladderMode}         = await import(join(WORK, 'algo/Ladder.js'))

// The two axes: what is mixed out of the cascade, and which circuit it is
// mixed out of.  Every pair of them is a filter, and the curve has to be right
// for all 40.
const LPS    = ['lp6', 'lp12', 'lp18', 'lp24']
const SHAPES = [...LPS, 'hp6', 'hp12', 'hp18', 'hp24', 'bp12', 'bp24']
const MODES  = ['acid', 'ems', 'dirty']
const FREQS  = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000]

const sine = (f, amp) => (ch, s, b) =>
  amp * Math.sin(2 * Math.PI * f * (b * BLOCK + s) / RATE)


// The gain the filter puts on a sine at `f`, in dB.  Measured over a whole
// number of cycles, so the rectangular DFT window leaks nothing into the bin,
// and at an amplitude where the input tanh is linear to 3e-7 -- this is
// measuring the filter and not its drive.
async function gainAt(type, freq, res, f, amp = 1e-3, settle = 24000,
    mode = 'norm') {
  const d    = await driver('FilterMoog', {type, freq, res, mode})
  const len  = Math.round(Math.max(8, f / 20) * RATE / f)
  const [L]  = d.run(Math.ceil((settle + len) / BLOCK) + 1, sine(f, amp))

  return 20 * Math.log10(dftMag(L, settle, len, f) / (len / 2) / amp)
}


console.log('\nthe drawn curve is the filter that runs')
{
  // Every shape on the Moog, and every mode at lp24 and hp24 both -- the mix
  // and the circuit are separate in the maths, so what has to be checked is
  // that they are separate in the same way on both sides of it
  const pairs = [...SHAPES.map(t => [t, 'norm']),
    ...MODES.flatMap(m => [['lp24', m], ['hp24', m], ['bp12', m]])]

  for (const [type, mode] of pairs) {
    let worst = 0, at = null

    for (const res of [0, 1, 3]) {
      const p = bandParams(type, 1000, res, 0, mode)

      for (const f of FREQS) {
        const want = bandDb(p, f)

        // bandDb floors at -120 so a curve never draws -Infinity, and a 24dB
        // highpass three decades down is under it -- which is 78dB below the
        // bottom of the plot.  Comparing there measures the clamp.
        if (want < -100) continue

        const got = await gainAt(type, 1000, res, f, 1e-3, 24000, mode)
        if (worst < Math.abs(got - want)) {
          worst = Math.abs(got - want)
          at = `${f}Hz res ${res}: ${got.toFixed(3)} vs ${want.toFixed(3)}dB`
        }
      }
    }

    check(`${type} on ${mode} matches its curve within 0.05dB`, worst < 0.05,
      `max ${worst.toFixed(4)}dB, ${at}`)
  }
}


console.log('\nthe shapes come out of one cascade')
{
  // A highpass is the binomial of the same taps, so its DC null is a sum of
  // WEIGHTS and not a filter of its own -- exact at every resonance, since
  // every node is worth the same 1/(1+k) there.  On `norm`, which is the only
  // circuit with no DC blocker of its own to do it anyway.
  for (const type of ['hp6', 'hp12', 'hp18', 'hp24'])
    for (const res of [0, 3]) {
      const d   = await driver('FilterMoog', {type, freq: 1000, res})
      const [L] = d.run(600, () => 0.1)
      const dc  = rms(L, L.length - BLOCK, L.length)

      check(`${type} at res ${res} passes no DC`, dc < 1e-6, dc.toExponential(2))
    }

  // ...and the slopes are what they say: 6dB an octave a pole, up or down.
  // Measured three octaves out and WELL under Nyquist, since an octave in Hz
  // is not an octave on the prewarped axis anywhere near it -- 8k to 16k
  // against a 1k cutoff is a factor of 3 there, not 2.
  for (const [type, want, fc] of [['lp6', -6, 100], ['lp12', -12, 100],
    ['lp18', -18, 100], ['lp24', -24, 100], ['hp6', 6, 10000],
    ['hp12', 12, 10000], ['hp18', 18, 10000], ['hp24', 24, 10000]]) {
    const near = await gainAt(type, fc, 0, fc * (0 < want ? 1 / 8 : 8))
    const far  = await gainAt(type, fc, 0, fc * (0 < want ? 1 / 16 : 16))
    const oct  = Math.abs(near - far)

    check(`${type} rolls off at ${want}dB an octave`,
      Math.abs(oct - Math.abs(want)) < 0.5, `${oct.toFixed(2)}dB`)
  }

  // A band-pass is scaled to unity at its peak, unresonant
  for (const type of ['bp12', 'bp24']) {
    const got = await gainAt(type, 1000, 0, 1000)
    check(`${type} peaks at unity with no resonance`, Math.abs(got) < 0.1,
      `${got.toFixed(3)}dB`)
  }
}


console.log('\na model is the circuit, and only two of its levers are linear')
{
  // The saturators are invisible to the curve BY CONSTRUCTION -- every one of
  // them has slope 1 at the origin -- so a small signal through a model reads
  // as the linear filter and a loud one does not.  That is the whole basis for
  // drawing a nonlinear filter's response at all, so it is checked rather than
  // asserted: the same settings, two amplitudes.
  for (const mode of MODES) {
    const quiet = await gainAt('lp24', 1000, 2, 1000, 1e-3, 24000, mode)
    const loud  = await gainAt('lp24', 1000, 2, 1000, 0.5, 24000, mode)
    const want  = bandDb(bandParams('lp24', 1000, 2, 0, mode), 1000)

    check(`${mode} is its curve at -60dBFS`, Math.abs(quiet - want) < 0.05,
      `${quiet.toFixed(3)} vs ${want.toFixed(3)}dB`)
    check(`...and is NOT at -6dBFS`, 0.5 < Math.abs(loud - want),
      `${loud.toFixed(3)}dB, ${(loud - want).toFixed(2)} off the curve`)
  }

  // Asymmetry is what makes even harmonics, and even harmonics are what make
  // DC.  Both halves, since a blocker on a model that generated none would
  // look exactly like a model whose asymmetry did nothing.
  for (const mode of ['norm', ...MODES]) {
    const m   = ladderMode(mode)
    const d   = await driver('FilterMoog',
      {type: 'lp24', mode, freq: 5000, res: 1, drive: 12})
    const len = 4800                    // exactly 100 cycles of 1kHz
    const [L] = d.run(300, sine(1000, 0.5))
    const h2  = 20 * Math.log10(dftMag(L, 24000, len, 2000) /
      dftMag(L, 24000, len, 1000))

    let mean = 0
    for (let i = L.length - len; i < L.length; i++) mean += L[i]
    mean /= len

    check(`${mode} makes ${m.asym == 1 ? 'no ' : ''}even harmonics`,
      m.asym == 1 ? h2 < -100 : -40 < h2, `2nd harmonic ${h2.toFixed(1)}dB`)
    check(`...and puts no DC out`, Math.abs(mean) < 1e-6, mean.toExponential(2))
  }
}


console.log('\nresonance is the feedback gain, not a Q')
{
  // Both ends have a closed form: 1/(1+k) at DC, since the feedback is
  // negative there, and 1/|4-k| at the cutoff, where four one-poles have
  // turned the phase all the way over
  for (const res of [0, 1, 2, 3]) {
    const d = await driver('FilterMoog', {type: 'lp24', freq: 1000, res})
    const [L] = d.run(400, () => 1e-3)
    const got  = 20 * Math.log10(rms(L, L.length - BLOCK, L.length) / 1e-3)
    const want = 20 * Math.log10(1 / (1 + res))

    check(`res ${res} thins DC to 1/(1+k)`, Math.abs(got - want) < 0.05,
      `${got.toFixed(3)} vs ${want.toFixed(3)}dB`)
  }

  for (const res of [0, 2, 3, 3.9]) {
    const got  = await gainAt('lp24', 1000, res, 1000, 1e-3, 96000)
    const want = 20 * Math.log10(1 / Math.abs(4 - res))

    check(`res ${res} peaks at 1/|4-k|`, Math.abs(got - want) < 0.1,
      `${got.toFixed(3)} vs ${want.toFixed(3)}dB`)
  }
}


console.log('\nthe top of the travel rings at the cutoff')
{
  // k = 4 is where the LINEAR loop oscillates, and the saturator takes the
  // loop gain below 4 for any amplitude at all -- so what the top of the
  // travel does is ring, for tens of seconds, and never build up on its own.
  // Both halves of that are worth holding: a ring that died would be a
  // resonance that does not reach, and one that grew would be a filter that
  // hums at rest (see K_MAX in algo/Ladder.js).
  const d = await driver('FilterMoog', {type: 'lp24', freq: 1000, res: 4})
  const [L] = d.run(1200, (ch, s, b) => (!b && !s) ? 0.5 : 0)
  const win = 4096
  const end = L.length - win
  const amp = peak(L.subarray(end))
  const f   = findFreq(L, end, win, 1000)

  check('an impulse at res 4 stays finite', finite([L]))
  check('...and is still ringing 3s later', 1e-4 < amp, amp.toExponential(2))
  check('...at the cutoff', Math.abs(cents(f, 1000)) < 50,
    `${f.toFixed(1)}Hz, ${cents(f, 1000).toFixed(1)} cents`)
  console.log(`    peak ${peak(L).toFixed(4)} -> ${amp.toFixed(6)} at 3s`)

  const e = await driver('FilterMoog', {type: 'lp24', freq: 1000, res: 4})
  const [Q] = e.run(1200)
  check('...and silence at res 4 stays silent', peak(Q) < 1e-9,
    peak(Q).toExponential(2))
}


console.log('\nthe model loop reduces to the tap loop')
{
  // Every lever is off at its zero, so the two sample loops are the same
  // filter where a model asks for nothing -- which is what makes the split
  // safe.  Identical to the sample, though the two evaluate the state sum
  // differently (run factors (1-G) out of it, runModel distributes it, since
  // its four G's need not agree): what is left of that lands under the f32 the
  // output is stored as.  Each lever on its own does move it -- h 4.2e-2,
  // spread 7.1e-4, comp 3.4e-1, the state saturators 9.9e-2, the blocker
  // 7.3e-3 -- so this is not two names for one path.
  const {default: Ladder} = await import(join(WORK, 'algo/Ladder.js'))
  const MG  = {h: 1, asym: 1, stage: 0, spread: 0, comp: 0, dc: 0,
    sp: null, hp: 1, hn: 1, sgp: 0, sgn: 0}
  const MIX = [0, 0, 0, 0, 1]                      // lp24, the bare tap

  const go = plain => {
    const lad = new Ladder
    const inp = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
    const out = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
    const fA  = new Float32Array(BLOCK).fill(800)
    const rA  = new Float32Array(BLOCK).fill(2.5)
    const dA  = new Float32Array(BLOCK).fill(6)
    const got = new Float32Array(60 * BLOCK)

    for (let b = 0; b < 60; b++) {
      for (let s = 0; s < BLOCK; s++)
        inp[0][s] = inp[1][s] = 0.4 *
          Math.sin(2 * Math.PI * 300 * (b * BLOCK + s) / RATE)

      lad.process(inp, out, MIX, {...MG, plain}, fA, rA, dA, RATE, {})
      got.set(out[0], b * BLOCK)
    }

    return got
  }

  const a = go(true)
  const b = go(false)
  let worst = 0
  for (let i = 0; i < a.length; i++)
    worst = Math.max(worst, Math.abs(a[i] - b[i]))

  check('a model with every lever at zero IS the tap', worst < 1e-6,
    worst.toExponential(2))
}


console.log('\nthe settled and moving coefficient paths agree')
{
  // A settled parameter fills one coefficient set for the whole block instead
  // of 128.  That is the same arithmetic done once, not an approximation of it,
  // so the two paths have to agree to the bit -- see SVF.atRest.
  const run = async settled => {
    const d = await driver('FilterMoog',
      {type: 'lp24', freq: 800, res: 2.5, drive: 12})
    if (settled)
      for (const port of ['freq', 'res', 'drive', 'trim'])
        d.inputs[port].constant = true

    return d.run(80, sine(300, 0.3))[0]
  }

  const a = await run(false)
  const b = await run(true)
  let worst = 0
  for (let i = 0; i < a.length; i++)
    worst = Math.max(worst, Math.abs(a[i] - b[i]))

  check('one coefficient set gives the same samples as 128', !worst,
    worst.toExponential(2))
}


console.log('\nnothing runs away')
{
  // Everything at once, on every circuit: the cutoff swept past where tan()
  // would blow up, the resonance at the top of its travel and the drive wide
  // open.  The bound is the RESONANCE and not the saturator: a clipped input
  // through a peak this high measures 1.50 on `lp24` and 3.59 on `lp6`,
  // which is the 3dB a stage that the peak skips is worth.  A blow-up is
  // orders of magnitude, so 4 tells the two apart.  `acid` is the loud one at
  // 1.0 rms: it compensates the thinning, and that lifts the whole response by
  // 1 + comp*k.
  for (const [type, mode] of [...LPS.map(t => [t, 'norm']),
    ...MODES.map(m => ['lp24', m]), ['hp24', 'ems'], ['bp12', 'acid']]) {
    const e = await driver('FilterMoog',
      {type, mode, freq: 20, res: 4, drive: 36})
    let at = 20
    const [A, B] = e.run(400, sine(220, 1), () => {
      at = Math.min(24000, at * 1.04)
      e.set('freq', at)
    })

    check(`${type}/${mode}: a sweep at res 4, drive 36 stays finite`,
      finite([A, B]))
    check(`...and bounded by the loop`, peak(A) < 4,
      `peak ${peak(A).toFixed(3)}, rms ${rms(A, 0, A.length).toFixed(3)}`)
  }

  // ...and none of them hums at rest.  The spread only ever pushes the
  // threshold UP -- 4.008 on acid, 4.051 on ems, 4.002 on dirty against the
  // Moog's exact 4 -- so the whole travel is below it on every model
  for (const mode of MODES) {
    const q = await driver('FilterMoog',
      {type: 'lp24', mode, freq: 1000, res: 4})
    check(`${mode}: silence at res 4 stays silent`, peak(q.run(1200)[0]) < 1e-9)
  }

  const d = await driver('FilterMoog',
    {type: 'lp24', freq: 20, res: 4, drive: 36})
  let f = 20
  const [L] = d.run(400, sine(220, 1), () => {
    f = Math.min(24000, f * 1.04)
    d.set('freq', f)
  })

  // Modulation reaches past a port's own range, and k below zero is a positive
  // feedback loop whose DC gain 1/(1+k) divides by zero at -1
  const e = await driver('FilterMoog', {type: 'lp24', freq: 1000})
  e.run(20, sine(220, 0.5))
  e.set('res', -8)
  const [M] = e.run(200, sine(220, 0.5))
  check('res driven below zero stays finite', finite([M]))
  check('...and bounded', peak(M) < 1.5, peak(M).toFixed(4))
}


console.log('\nthe saturators')
{
  // At 0dB of drive a small signal has to come through clean: a table with a
  // corner in it -- LUT's `|| s0` guard flattens the segment before any entry
  // that is exactly zero, which for tanh is the origin -- would show up here
  // as distortion that a filter this quiet cannot have.
  const d = await driver('FilterMoog', {type: 'lp24', freq: 5000, res: 0})
  const len = Math.round(48 * RATE / 1000)
  const [L] = d.run(Math.ceil((24000 + len) / BLOCK) + 1, sine(1000, 1e-3))
  const h1  = dftMag(L, 24000, len, 1000)
  const h3  = dftMag(L, 24000, len, 3000)
  const thd = 20 * Math.log10(h3 / h1)

  check('clean at 0dB of drive', thd < -100, `3rd harmonic ${thd.toFixed(1)}dB`)

  // ...and with the drive open it is a saturator, so the third harmonic
  // arrives and the output stays bounded whatever goes in
  for (const drive of [12, 24, 36]) {
    const e = await driver('FilterMoog',
      {type: 'lp24', freq: 5000, res: 0, drive})
    const [O] = e.run(Math.ceil((24000 + len) / BLOCK) + 1, sine(1000, 0.5))
    const m1  = dftMag(O, 24000, len, 1000)
    const m3  = dftMag(O, 24000, len, 3000)

    check(`drive ${drive}dB saturates`, -40 < 20 * Math.log10(m3 / m1),
      `3rd harmonic ${(20 * Math.log10(m3 / m1)).toFixed(1)}dB, ` +
      `peak ${peak(O).toFixed(3)}`)
    check(`...and stays bounded`, peak(O) < 1.5, peak(O).toFixed(4))
  }
}

done('moog')
