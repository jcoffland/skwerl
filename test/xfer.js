// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Harmonic Distortion, from the bottom up.
//
// The claim the whole component rests on is that bar k IS harmonic k: drive a
// unit sine into T_k and what comes out is harmonic k and nothing else.  That is
// measured here with a sine and a DFT rather than assumed, and so is everything
// built on it -- the blend, the oversampler's transparency and its alias
// rejection, the hysteresis loop, and the parser that types a curve.
//
// Frequencies are chosen to fit a whole number of cycles in the window: a
// partial cycle leaks across bins and reads several dB off, which is more than
// some of the tolerances here.
//
//   test/build.sh && node test/xfer.js
import {join, dirname} from 'path'
import {fileURLToPath} from 'url'
import {driver} from './lib/driver.js'
import {finite, dftMag} from './lib/measure.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const BLOCK = 128
const RATE  = 48000

const cheb = await import(join(WORK, 'algo/Chebyshev.js'))
const {MAX_HARM, MAX_AMP, LUT, coefsOf, render, readLut, derive, analyze, xAt,
  fejer, flipX, flipY, oddOnly, evenOnly, stretch, PRESETS, presetCoefs} = cheb

const {default: Oversampler, FACTORS} =
  await import(join(WORK, 'algo/Oversampler.js'))
const {default: Hysteresis, kOf} = await import(join(WORK, 'algo/Hysteresis.js'))
const {compile} = await import(join(WORK, 'algo/expr.js'))
const {buildConfig} = await import(join(WORK, 'engine/strips.js'))
const {DROP_COMP} = await import(join(WORK, 'engine/mediaDrop.js'))

const near = (a, b, tol) => Math.abs(a - b) <= tol
const db   = x => 20 * Math.log10(Math.abs(x) + 1e-30)

// A named classic curve's bars, and one bar set: harmonic k at `a`, nothing else
const barsOf = name => coefsOf(presetCoefs(name))

const only = (k, a = 1) => {
  const c = new Float32Array(MAX_HARM)
  c[k - 1] = a
  return c
}

// A window of a WHOLE number of cycles, so a bin is the harmonic and not a
// smear of its neighbours -- and of every harmonic of it too, which is what
// makes the rejection figures below mean anything.
const F    = 1000
const CYC  = 1440                  // 30 cycles of 1kHz at 48k
const sine = (f, amp = 1) => (ch, s, b) =>
  amp * Math.sin(2 * Math.PI * f * (b * BLOCK + s) / RATE)

// dftMag is an unnormalized bin; a unit sine reads len/2
const mag = (buf, from, f, len = CYC) => dftMag(buf, from, len, f, RATE) * 2 / len


console.log('\nChebyshev: a bar is a harmonic')
{
  // T_k(sin t) = cos(kt - k pi/2): the amplitude is exactly 1 at harmonic k and
  // zero everywhere else, whatever k is.  That is the property the editor's
  // whole meaning depends on.
  for (const k of [1, 2, 3, 5, 8]) {
    const lut = render(only(k))
    const n   = CYC * 3
    const buf = new Float32Array(n)

    for (let i = 0; i < n; i++)
      buf[i] = readLut(lut, Math.sin(2 * Math.PI * F * i / RATE))

    const at   = h => mag(buf, CYC, h * F)
    const mine = at(k)
    let worst  = 0

    for (let h = 1; h <= 10; h++)
      if (h != k) worst = Math.max(worst, at(h))

    check(`T${k}: harmonic ${k} at unity`, near(mine, 1, 0.01),
      mine.toFixed(4))
    check(`T${k}: nothing at any other harmonic`, db(worst / mine) < -60,
      `${db(worst / mine).toFixed(1)}dB`)
  }
}


console.log('\nChebyshev: the identity is a no-op')
{
  const lut = render(coefsOf(null))
  let worst = 0

  for (let i = 0; i <= 400; i++) {
    const x = i / 200 - 1
    worst = Math.max(worst, Math.abs(readLut(lut, x) - x))
  }

  check('an empty bag renders y = x', worst < 1e-6, `max ${worst.toExponential(1)}`)

  // Past the domain the curve continues at its own end slope, which for the
  // identity is exactly unity -- so a straight curve is a WIRE at any level and
  // not a hard clipper at +/-1 (see readLut)
  check('continued below the domain', near(readLut(lut, -4), -4, 1e-5),
    readLut(lut, -4).toFixed(6))
  check('continued above the domain', near(readLut(lut, 4), 4, 1e-5),
    readLut(lut, 4).toFixed(6))

  // ...and a clipper still clips, because a clipper's end slope is nothing --
  // which is what the measuring window has to be wide enough to see past
  const hard = render(barsOf('Hard Clip'))
  check('a clipper is still held above', near(readLut(hard, 4),
    readLut(hard, 1), 0.01), readLut(hard, 4).toFixed(4))
  check('...and below', near(readLut(hard, -4), readLut(hard, -1), 0.01),
    readLut(hard, -4).toFixed(4))

  // Every shipped curve, so a change to the window has to answer for all of
  // them: no curve may AMPLIFY an overshoot, and only the transparent ones may
  // pass it through
  let over = []
  for (const name of Object.keys(PRESETS)) {
    const t = render(barsOf(name))
    const g = (readLut(t, 4) - readLut(t, 1)) / 3      // gain on the overshoot
    if (1.001 < Math.abs(g)) over.push(`${name} ${g.toFixed(2)}`)
  }

  check('no curve amplifies an overshoot', !over.length, over.join(' '))

  // The cap is what makes that true: T_32 leaves x = 1 at a slope of 1024
  const steep = render(only(32))
  check('a steep end slope is capped at unity',
    near(readLut(steep, 4) - readLut(steep, 1), 3, 0.001),
    (readLut(steep, 4) - readLut(steep, 1)).toFixed(4))

  const c = coefsOf([1, 0, 0])
  check('coefsOf pads to MAX_HARM', c.length == MAX_HARM)
  check('coefsOf clamps a bar past its end', coefsOf([9])[0] == MAX_AMP)
}


console.log('\nChebyshev: analysis is the inverse of rendering')
{
  // The basis is orthogonal on the Chebyshev-Gauss nodes, so analyzing one
  // basis function has to give back that one coefficient and no other
  for (const k of [1, 3, 7]) {
    const lut = render(only(k))
    const got = analyze(x => readLut(lut, x))
    let worst = 0

    for (let j = 0; j < MAX_HARM; j++)
      worst = Math.max(worst, Math.abs(got[j] - (j == k - 1 ? 1 : 0)))

    check(`analyze(render(T${k})) is T${k}`, worst < 0.01,
      `max err ${worst.toFixed(4)}`)
  }

  // A smooth function comes back within a whisker; this is what a preset and an
  // equation both go through
  const lut = render(analyze(x => Math.tanh(3 * x)))
  let worst = 0

  for (let i = 0; i <= 200; i++) {
    const x = i / 100 - 1
    worst = Math.max(worst, Math.abs(readLut(lut, x) - Math.tanh(3 * x)))
  }

  check('tanh(3x) round trips', worst < 0.005, `max err ${worst.toFixed(5)}`)

  // ...and a corner does not.  How MUCH it rings follows how sharp the corner
  // is, which is the figure the help quotes -- so both ends of it are pinned
  // here rather than left to be discovered.
  const rippleOf = g => {
    const l = render(analyze(x => Math.max(-1, Math.min(1, g * x))))
    let o = 0
    for (let i = 0; i < LUT; i++) o = Math.max(o, Math.abs(l[i]) - 1)
    return o
  }

  const soft = rippleOf(2), sharp = rippleOf(20)

  check('a moderate clipper rings under 1%', 0.004 < soft && soft < 0.01,
    `${(soft * 100).toFixed(2)}%`)
  check('a near-square rings about 10%', 0.08 < sharp && sharp < 0.13,
    `${(sharp * 100).toFixed(1)}%`)
}


console.log('\nChebyshev: the transforms are exact')
{
  const c   = analyze(x => Math.tanh(3 * x) + 0.3 * x * x)
  const lut = render(c)
  const on  = (fn, warp) => {
    const got = render(fn(c))
    let worst = 0

    for (let i = 0; i <= 200; i++) {
      const x = i / 100 - 1
      worst = Math.max(worst, Math.abs(readLut(got, x) - warp(x)))
    }

    return worst
  }

  check('flipY is -y', on(flipY, x => -readLut(lut, x)) < 1e-5)
  check('flipX is x -> -x', on(flipX, x => readLut(lut, -x)) < 1e-5)

  const odd = oddOnly(c), even = evenOnly(c)
  let split = 0
  for (let j = 0; j < MAX_HARM; j++)
    split = Math.max(split, Math.abs(odd[j] + even[j] - c[j]))

  check('odd and even partition the series', split < 1e-6)
  check('odd keeps only odd harmonics',
    odd.every((v, j) => j & 1 ? !v : true))

  // Fejer weights the tail down and leaves the head nearly alone, which is what
  // trades ripple for a softer knee
  const clip = analyze(x => Math.max(-1, Math.min(1, 2 * x)))
  const soft = fejer(clip, 1)
  check('fejer shrinks the tail more than the head',
    Math.abs(soft[0] / clip[0]) > Math.abs(soft[30] / clip[30]))

  const rung = render(clip), calm = render(soft)
  const overOf = l => {
    let o = 0
    for (let i = 0; i < LUT; i++) o = Math.max(o, Math.abs(l[i]) - 1)
    return o
  }

  check('fejer cuts the ripple', overOf(calm) < overOf(rung) * 0.5,
    `${(overOf(rung) * 100).toFixed(1)}% -> ${(overOf(calm) * 100).toFixed(1)}%`)

  // Stretch is the one that goes through an analysis, so it is only close
  const pull = render(stretch(c, 1.5))
  check('stretch keeps the ends', near(readLut(pull, 1), readLut(lut, 1), 0.04) &&
    near(readLut(pull, -1), readLut(lut, -1), 0.04))
  check('stretch moves the middle',
    0.02 < Math.abs(readLut(pull, 0.5) - readLut(lut, 0.5)))
}


console.log('\nChebyshev: the slope table is the slope')
{
  const c    = analyze(x => Math.tanh(3 * x))
  const lut  = render(c)
  const dlut = derive(lut)
  let worst  = 0

  // Away from the ends, where the central difference has neighbours
  for (let i = 0; i <= 100; i++) {
    const x    = i / 60 - 0.83
    const want = 3 / Math.cosh(3 * x) ** 2
    worst = Math.max(worst, Math.abs(readLut(dlut, x) - want) / 3)
  }

  check('d/dx tanh(3x) within 1%', worst < 0.01, `max err ${worst.toFixed(4)}`)
}


console.log('\nChebyshev: every preset analyzes')
{
  let bad = []

  for (const name of Object.keys(PRESETS)) {
    const c = presetCoefs(name)
    if (!c || c.length != MAX_HARM || !c.every(Number.isFinite)) bad.push(name)
  }

  check(`${Object.keys(PRESETS).length} curve presets are finite`, !bad.length,
    bad.join(' '))
  check('Clean is the identity', presetCoefs('Clean')[0] > 0.99 &&
    presetCoefs('Clean').slice(1).every(v => Math.abs(v) < 0.01))
  // The polynomial clipper is exactly 1.125 T1 - 0.125 T3, which is a good
  // check that the projection is normalized the way the basis expects
  check('the polynomial clipper is 1.125 T1 - 0.125 T3',
    near(presetCoefs('Polynomial')[0], 1.125, 0.002) &&
    near(presetCoefs('Polynomial')[2], -0.125, 0.002),
    presetCoefs('Polynomial').slice(0, 3).map(v => v.toFixed(3)).join(' '))
}


console.log('\nOversampler: a round trip with no shaping is a delay')
{
  for (const f of FACTORS) {
    const os  = new Oversampler(BLOCK)
    os.set(f)

    const n   = BLOCK * 40
    const inp = new Float32Array(BLOCK)
    const out = new Float32Array(n)
    const src = new Float32Array(n)
    const w   = 2 * Math.PI * F / RATE

    for (let b = 0; b < 40; b++) {
      for (let s = 0; s < BLOCK; s++) {
        const i = b * BLOCK + s
        src[i] = inp[s] = Math.sin(w * i)
      }

      os.up(inp, BLOCK)
      os.down(out.subarray(b * BLOCK, (b + 1) * BLOCK), BLOCK)
    }

    check(`${f}x: latency is a whole number of samples`,
      Number.isInteger(os.latency), `${os.latency}`)

    // Against the input delayed by exactly what it says, over a settled window
    const lat = os.latency
    let worst = 0
    for (let i = BLOCK * 10; i < n - BLOCK; i++)
      worst = Math.max(worst, Math.abs(out[i] - src[i - lat]))

    check(`${f}x: transparent at 1kHz`, worst < 0.005,
      `max err ${worst.toFixed(5)}`)
    check(`${f}x: finite`, finite([out]))
  }
}


console.log('\nOversampler: aliasing folds without it and not with it')
{
  // A 5kHz sine hard clipped makes odd harmonics.  The 9th is at 45kHz, which
  // at 48k folds back to 3kHz -- a frequency with nothing musical at it, so
  // whatever is there IS the alias.
  // Hard, so the harmonic series is a square wave's and the 9th is not down in
  // the noise before anything folds
  const clip = x => Math.max(-1, Math.min(1, 8 * x))
  const at   = (f, buf) => mag(buf, BLOCK * 8, f, 4800)

  const run = factor => {
    const os  = new Oversampler(BLOCK)
    os.set(factor)

    const n   = BLOCK * 60
    const inp = new Float32Array(BLOCK)
    const out = new Float32Array(n)
    const w   = 2 * Math.PI * 5000 / RATE

    for (let b = 0; b < 60; b++) {
      for (let s = 0; s < BLOCK; s++) inp[s] = Math.sin(w * (b * BLOCK + s))

      const len = os.up(inp, BLOCK)
      for (let i = 0; i < len; i++) os.buf[i] = clip(os.buf[i])
      os.down(out.subarray(b * BLOCK, (b + 1) * BLOCK), BLOCK)
    }

    return out
  }

  const raw = run(1), fixed = run(8)
  const gain = b => db(at(3000, b) / at(5000, b))

  check('1x folds the 9th harmonic onto 3kHz', -30 < gain(raw),
    `${gain(raw).toFixed(1)}dB`)
  check('8x puts it 25dB further down', gain(fixed) < gain(raw) - 25,
    `${gain(raw).toFixed(1)} -> ${gain(fixed).toFixed(1)}dB`)
  check('the fundamental survives', near(db(at(5000, fixed) / at(5000, raw)),
    0, 1), `${db(at(5000, fixed) / at(5000, raw)).toFixed(2)}dB`)
}


console.log('\nHysteresis: the least coercivity is a hint of memory')
{
  const lut  = render(analyze(x => Math.tanh(2 * x)))
  const dlut = derive(lut)
  const T    = 1 / (RATE * 4)
  const hys  = new Hysteresis
  let worst  = 0

  // Two cycles to settle, then measure against the curve itself
  for (let pass = 0; pass < 3; pass++)
    for (let i = 0; i < 400; i++) {
      const x = Math.sin(2 * Math.PI * i / 400)
      const y = hys.step(x, T, kOf(0), lut, dlut)
      if (pass == 2) worst = Math.max(worst, Math.abs(y - readLut(lut, x)))
    }

  // Not zero: k has a floor, below which the model degenerates (see kOf).  What
  // bypasses hysteresis is the `hyst` amount, and there it does not run at all.
  check('k at its floor tracks the anhysteretic within 2%', worst < 0.02,
    `max err ${worst.toFixed(4)}`)
}


console.log('\nHysteresis: the loop opens with coercivity')
{
  const lut  = render(coefsOf(null))          // the identity, so the loop IS it
  const dlut = derive(lut)
  const T    = 1 / (RATE * 4)

  // The area a full cycle encloses, which is zero for a memoryless curve and
  // grows with the loop's width
  const area = coerce => {
    const hys = new Hysteresis
    let a = 0, px = 0, py = 0

    for (let pass = 0; pass < 3; pass++)
      for (let i = 0; i <= 800; i++) {
        const x = Math.sin(2 * Math.PI * i / 800)
        const y = hys.step(x, T, kOf(coerce), lut, dlut)
        if (pass == 2 && i) a += (y + py) * 0.5 * (x - px)
        px = x
        py = y
      }

    return Math.abs(a)
  }

  const a0 = area(0), a3 = area(0.3), a9 = area(0.9)

  check('the least coercivity barely encloses anything', a0 < 0.04,
    a0.toFixed(4))
  check('the widest encloses a fifth of the box', 0.15 < a9, a9.toFixed(4))
  check('and it grows all the way between', a0 < a3 && a3 < a9,
    [a0, a3, a9].map(v => v.toFixed(3)).join(' < '))
}


console.log('\nHysteresis: nothing here goes non-finite')
{
  const lut  = render(analyze(x => Math.max(-1, Math.min(1, 3 * x))))
  const dlut = derive(lut)
  const T    = 1 / (RATE * 4)
  let bad    = 0

  for (const coerce of [0, 0.25, 0.5, 0.75, 1])
    for (const amp of [0.01, 0.5, 1, 4, 40]) {
      const hys = new Hysteresis

      for (let i = 0; i < 2000; i++) {
        const y = hys.step(amp * Math.sin(2 * Math.PI * i / 97), T,
          kOf(coerce), lut, dlut)
        if (!Number.isFinite(y)) {bad++; break}
      }
    }

  check('25 combinations of coercivity and drive stay finite', !bad, `${bad} bad`)
}


console.log('\nexpr: the manual\'s own examples')
{
  const cases = [
    ['tanh(3*x)',        0.4, Math.tanh(1.2)],
    ['1.5*x - 0.5*x^3',  0.8, 1.5 * 0.8 - 0.5 * 0.512],
    ['sin(1.5*pi*x)',    0.3, Math.sin(1.5 * Math.PI * 0.3)],
    ['-x',               0.7, -0.7],
    ['2^3^2',            0,   512],            // right associative
    ['-2^2',             0,   -4],             // unary binds looser than power
    ['clamp(3*x)',       0.9, 1],
    ['max(x, 0)',       -0.5, 0],
    ['x*x*sign(x)',      0.5, 0.25],
  ]

  let bad = []
  for (const [src, x, want] of cases) {
    let got
    try {got = compile(src)(x)} catch (e) {got = `threw ${e.message}`}
    if (!near(got, want, 1e-9)) bad.push(`${src} -> ${got} want ${want}`)
  }

  check(`${cases.length} expressions evaluate`, !bad.length, bad.join('; '))

  check('vars names what was used', compile('tanh(m*x)').vars.has('m'))
  check('...and only that', !compile('tanh(3*x)').vars.has('m'))

  const bads = ['tanh(', 'x +', 'frobnicate(x)', 'y*2', '3 $ 4', '']
  let threw = 0
  for (const src of bads) {
    try {compile(src)} catch (e) {threw++}
  }

  check(`${bads.length} bad expressions all throw`, threw == bads.length,
    `${threw}`)

  // A non-finite result is zero rather than poison: analyze() sums these
  check('a division by zero comes back as 0', compile('1/0')(0) == 0)
}


// --- the component ----------------------------------------------------------
// The port set is the class's own declaration again -- a frame costs no port and
// no face row (see docs/Wavetable_Editor.md, No strips) -- but the config still
// has to be built so that `data` is the document under test
const configFor = data =>
  buildConfig('Distortion', JSON.parse(JSON.stringify(data)))

// A frame, as a document holds it.  A bare row of coefficients is the common
// case, so it is taken as one.
const harmF = amps => ({kind: 'harm', basis: 'cheb', amps: [...amps]})
const fourF = (amps, phases = []) =>
  ({kind: 'harm', basis: 'four', amps: [...amps], phases: [...phases]})
const eqF   = src  => ({kind: 'equation', src})
const asF   = f    => f?.kind ? f : harmF(f)

const docFor = frames => ({frames: frames.map(asF), frame: 0, eq: ''})

async function dist(frames, values = {}, opts = {}) {
  const config = configFor(docFor(frames))
  const d = await driver('Distortion', values, {...opts, config})
  d.comp.onEdit(config)
  d.config = config

  return d
}


console.log('\nDistortion: a fresh one is a wire')
{
  const d   = await dist([coefsOf(null)], {os: '1', dc: 0})
  const out = d.run(20, sine(F))
  let worst = 0

  // From the first sample: the gain smoothers start where their ports are, so
  // there is no fade-in to skip past
  for (let i = 0; i < out[0].length; i++)
    worst = Math.max(worst,
      Math.abs(out[0][i] - Math.fround(Math.sin(2 * Math.PI * F * i / RATE))))

  check('identity, 0dB drive, 1x: the input back', worst < 1e-5,
    `max ${worst.toExponential(1)}`)
  check('finite', finite(out))

  // ...and OVER unity too, which is the whole of what the end slope bought.
  // Held at the domain's edge, a straight curve was a hard clipper at +/-1: a
  // sine louder than full scale -- which anything with unison on it is -- came
  // out clipped and aliasing, and the only ways out were `norm` or turning the
  // input down.  Measured at 2.5x full scale, where the clamp cost 1.51.
  const loudD = await dist([coefsOf(null)], {os: '1', dc: 0})
  const loud  = loudD.run(20, sine(F, 2.5))[0]
  let over = 0

  for (let i = 0; i < loud.length; i++)
    over = Math.max(over, Math.abs(loud[i] -
      2.5 * Math.fround(Math.sin(2 * Math.PI * F * i / RATE))))

  check('...and a signal LOUDER than the domain', over < 1e-4,
    `max ${over.toExponential(1)}`)
}


console.log('\nDistortion: a bar is still a harmonic through the component')
{
  const d   = await dist([only(3)], {os: '4', dc: 0})
  const out = d.run(60, sine(F))
  const at  = h => mag(out[0], CYC * 2, h * F)

  check('one bar at h3 gives h3 at unity', near(at(3), 1, 0.02),
    at(3).toFixed(4))
  check('and nothing at h1', db(at(1) / at(3)) < -50,
    `${db(at(1) / at(3)).toFixed(1)}dB`)
}


console.log('\nDistortion: a parallel mix is ONE frame')
{
  // Why there is no blend mode and no per-frame level.  Rendering is LINEAR in
  // the coefficients, so half of a curve plus half of the identity is itself a
  // set of coefficients -- one table read, whatever it was mixed from.  The same
  // two numbers a weighted blend used to be measured on.
  const c3   = only(3)
  const bars = new Float32Array(MAX_HARM)
  bars[0] = 0.5
  for (let k = 0; k < MAX_HARM; k++) bars[k] += 0.5 * c3[k]

  const out = (await dist([bars], {os: '4', dc: 0})).run(60, sine(F))[0]
  const h3  = mag(out, CYC * 2, 3 * F), h1 = mag(out, CYC * 2, F)

  check('half the harmonic', near(h3, 0.5, 0.02), h3.toFixed(4))
  check('...and half the fundamental through', near(h1, 0.5, 0.02),
    h1.toFixed(4))
}


console.log('\nDistortion: index sweeps the frames and series chains them')
{
  const frames = [coefsOf(null), only(3)]
  const h3 = async (values, f = frames) => {
    const d = await dist(f, values)
    return mag(d.run(60, sine(F))[0], CYC * 2, 3 * F)
  }

  const at0 = await h3({mode: 'scan', index: 0, os: '4', dc: 0})
  const at1 = await h3({mode: 'scan', index: 1, os: '4', dc: 0})
  const mid = await h3({mode: 'scan', index: 0.5, os: '4', dc: 0})

  check('index 0 is the first frame', at0 < 0.01, at0.toFixed(4))
  check('index 1 is the last frame', near(at1, 1, 0.02), at1.toFixed(4))
  check('half way is half way', near(mid, 0.5, 0.03), mid.toFixed(4))

  // Series: an identity stage in front changes nothing, so the chain has to
  // come out as the second frame alone
  const chained = await h3({mode: 'series', os: '4', dc: 0})
  check('series through an identity stage is the other frame',
    near(chained, 1, 0.02), chained.toFixed(4))

  // A stage's drive is part of its SHAPE now rather than a port: f(g*x) is what
  // a per-stage gain used to do, and it is exact.  T_3(x/2) is 0.125 T_3 - 1.125
  // T_1, so an eighth of the harmonic is the number to expect.
  const lut  = render(coefsOf(only(3)))
  const half = analyze(x => readLut(lut, 0.5 * x))
  const soft = await h3({mode: 'series', os: '4', dc: 0},
    [coefsOf(null), half])

  check('a stage gain baked into its curve is the same chain',
    near(soft, 0.125, 0.02), soft.toFixed(4))
}


console.log('\nDistortion: an equation frame, and m as its position')
{
  // Sampled rather than projected, so the corner it asks for is the corner it
  // gets (see engine/frameDoc.js, renderFrame).  Measured against the shape's
  // own Fourier coefficients rather than against a remembered figure: a 0.5 sine
  // into clamp(4x) clips only past |sin| = 0.5, so it is a TRAPEZOID and not the
  // square wave it looks like -- 1.218, where a square's first is 4/pi.
  const clip = x => Math.max(-1, Math.min(1, 4 * x))
  const want = (fn, h, n = 8192) => {
    let s = 0
    for (let i = 0; i < n; i++) {
      const th = 2 * Math.PI * (i + 0.5) / n
      s += fn(0.5 * Math.sin(th)) * Math.sin(h * th)
    }
    return Math.abs(2 * s / n)
  }

  const out = (await dist([eqF('clamp(4*x, -1, 1)')], {os: '8', dc: 0}))
    .run(60, sine(F, 0.5))[0]
  const h1  = mag(out, CYC * 2, F), h3 = mag(out, CYC * 2, 3 * F)

  check('an equation makes the shape it describes',
    near(h1, want(clip, 1), 0.005), `${h1.toFixed(4)} vs ${want(clip, 1).toFixed(4)}`)
  check('...to the third harmonic as well',
    near(h3, want(clip, 3), 0.005), `${h3.toFixed(4)} vs ${want(clip, 3).toFixed(4)}`)

  // `m` is where the frame sits in the document, 0..1, which is what makes ONE
  // expression a morph sweep.  `m*x` is therefore silence on the first frame and
  // the input back on the last.
  const swept = [eqF('m*x'), eqF('m*x')]
  const at = async index => {
    const d = await dist(swept, {mode: 'scan', index, os: '1', dc: 0})
    return mag(d.run(60, sine(F))[0], CYC * 2, F)
  }

  const m0 = await at(0), m1 = await at(1)
  check('m is 0 on the first frame', m0 < 0.01, m0.toFixed(4))
  check('...and 1 on the last', near(m1, 1, 0.02), m1.toFixed(4))
}


console.log('\nDistortion: an edit arrives over a fade, not as a step')
{
  // A table is a transfer function, so replacing one steps the output by however
  // much the shape moved at the level the signal is at -- and a bar drag lands
  // about thirty of those a second, which is a zipper.
  //
  // Measured on a CONSTANT input, so the only thing that can move the output is
  // the table: the identity puts 0.5 out, T_3 puts T_3(0.5) = -1 out, and the
  // swap is a step of exactly 1.5.
  const jump = buf => {
    let j = 0
    for (let i = 1; i < buf.length; i++)
      j = Math.max(j, Math.abs(buf[i] - buf[i - 1]))
    return j
  }

  const swap = async fadeN => {
    const a = configFor(docFor([coefsOf(null)]))
    const d = await driver('Distortion', {os: '1', dc: 0}, {config: a})

    d.comp.onEdit(a)
    if (fadeN) d.comp.fadeN = fadeN
    d.run(8, () => 0.5)

    d.comp.onEdit(configFor(docFor([only(3)])))

    return d.run(8, () => 0.5)[0]
  }

  const fast = await swap(1), slow = await swap(0)

  check('with no fade the edit is a step of 1.5', near(jump(fast), 1.5, 0.02),
    jump(fast).toFixed(4))
  check('...and with one, a four-hundredth of that a sample', jump(slow) < 0.006,
    jump(slow).toExponential(2))
  check('the fade lands on the new curve', near(slow[slow.length - 1], -1, 0.01),
    slow[slow.length - 1].toFixed(4))
  check('finite', finite([fast, slow]))
}


console.log('\nDistortion: a Fourier frame is read as a transfer curve')
{
  // The other harmonic basis, and the point of the axis decision: a frame is a
  // shape on ONE axis and each consumer reads it its own way.  A distortion reads
  // axis position as `x`, so bin 1 at unity -- sin(2 pi u), u = (x + 1) / 2 -- is
  // the transfer curve sin(pi x + pi) = -sin(pi x).  Odd, and entirely
  // well-defined: the document says what the shape is and never how it is read.
  // 1x, so the comparison is sample for sample: oversampling costs latency, and
  // 20 samples of it against a sine is most of a swing (see input.os)
  const out = (await dist([fourF(only(1))], {os: '1', dc: 0})).run(20, sine(F))[0]
  let worst = 0

  for (let i = 0; i < out.length; i++) {
    const x = Math.fround(Math.sin(2 * Math.PI * F * i / RATE))
    worst = Math.max(worst, Math.abs(out[i] + Math.sin(Math.PI * x)))
  }

  check('a four frame drives the curve it describes', worst < 2e-3,
    `max ${worst.toExponential(1)}`)

  // ...and the phase row reaches the audio, which is the whole of what the basis
  // adds: a quarter turn makes it a cosine, so the curve is even and the third
  // harmonic of a sine in goes from nothing to something
  const h3 = async f => mag((await dist([f], {os: '8', dc: 0}))
    .run(60, sine(F))[0], CYC * 2, 3 * F)

  const atSine = await h3(fourF(only(1)))
  const atCos  = await h3(fourF(only(1), only(1, 0.25)))
  check('the phase row reaches the audio', 0.05 < Math.abs(atSine - atCos),
    `h3 ${atSine.toFixed(4)} sine vs ${atCos.toFixed(4)} cosine`)
}


console.log('\nDistortion: a drawn frame keeps its corners')
{
  // The mode whose whole point is a CORNER: 32 bars ring either side of one and
  // an equation has to be written, where this is four handles.  Points are 0..1
  // both ways -- it is the same list a curve file holds -- so these four are a
  // clipper at half scale, and the flats make it unambiguous.
  const flat = {kind: 'spline', points: [
    {t: 0, v: 0.25, c: 0}, {t: 0.25, v: 0.25, c: 0},
    {t: 0.75, v: 0.75, c: 0}, {t: 1, v: 0.75, c: 0}]}

  const out = (await dist([flat], {os: '1', dc: 0})).run(20, sine(F))[0]
  let worst = 0

  for (let i = 0; i < out.length; i++) {
    const x = Math.fround(Math.sin(2 * Math.PI * F * i / RATE))
    worst = Math.max(worst, Math.abs(out[i] - Math.max(-0.5, Math.min(0.5, x))))
  }

  // The table is 1024 points over the domain, so a corner between two of them is
  // rounded by a table step's worth of the turn -- which is the resolution the
  // whole signal path has and not something this mode costs
  check('a drawn clipper clips where it was drawn', worst < 2e-3,
    `max ${worst.toExponential(1)}`)

  // ...and the two default handles are the identity, so a frame switched to this
  // mode starts at unity gain rather than at silence
  const line = {kind: 'spline', points: [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]}
  const wire = (await dist([line], {os: '1', dc: 0})).run(20, sine(F))[0]
  let thru = 0

  for (let i = 0; i < wire.length; i++)
    thru = Math.max(thru, Math.abs(wire[i] -
      Math.fround(Math.sin(2 * Math.PI * F * i / RATE))))

  check('...and two handles are a wire', thru < 1e-5, `max ${thru.toExponential(1)}`)
}


console.log('\nDistortion: the document is a narrow gate at audio rate')
{
  // A document from another build, or a hand-edited one: a kind this build
  // cannot render, a shape with no points in it, points that are not numbers or
  // are out of order, an expression that diverges, one that does not parse.
  // Every one of them has to come out as a shape rather than as an Infinity,
  // because an accumulator downstream latches one and never comes back.
  let bad = []

  const docs = [
    [{kind: 'bezier', points: []}],
    [{kind: 'spline', points: []}],
    [{kind: 'spline', points: [{t: 0, v: 'x'}, {t: 1, v: 1}]}],
    [{kind: 'spline', points: [{t: 0.9, v: 0, c: 9}, {t: 0.1, v: 2}]}],
    [{kind: 'harm', basis: 'legendre', amps: [1]}],
    [fourF(only(4), ['x', 1e9, -Infinity])],
    [eqF('1/x')],
    [eqF('tanh(')],
    [eqF('m*x'), eqF('1/(x - 0.5)'), only(9)],
  ]

  for (const frames of docs)
    for (const mode of ['scan', 'series']) {
      const d = await dist(frames, {mode, os: '4', index: 0.5, hyst: 0.5})
      if (!finite(d.run(20, sine(220))))
        bad.push(`${mode} ${frames[0].kind ?? 'harm'}`)
    }

  // ...and the count coming DOWN while the crossfade still reads the old chain
  const a = configFor(docFor([only(3), only(5), only(7)]))
  const d = await driver('Distortion', {mode: 'series', os: '4'}, {config: a})

  d.comp.onEdit(a)
  d.run(4, sine(220))
  d.comp.onEdit(configFor(docFor([only(3)])))
  if (!finite(d.run(4, sine(220)))) bad.push('shrink')

  check(`${docs.length * 2 + 1} documents stay finite`, !bad.length,
    bad.join(' '))
}


console.log('\nDistortion: bias, the DC blocker and link')
{
  const mean = out => {
    let s = 0
    for (let i = out.length >> 1; i < out.length; i++) s += out[i]
    return s / (out.length - (out.length >> 1))
  }

  const off = await dist([coefsOf(null)], {os: '1', dc: 0, bias: 0.4})
  const on  = await dist([coefsOf(null)], {os: '1', dc: 1, bias: 0.4})

  // At 0.4 in, so the sum stays inside the domain: past 1 the curve HOLDS, and
  // a clipped peak takes the mean with it
  check('bias offsets the signal', near(mean(off.run(20, sine(F, 0.4))[0]), 0.4,
    0.01), mean(off.run(20, sine(F, 0.4))[0]).toFixed(4))
  check('the DC blocker removes it',
    Math.abs(mean(on.run(60, sine(F, 0.4))[0])) < 0.01,
    mean(on.run(60, sine(F, 0.4))[0]).toFixed(5))

  // Link subtracts drive from trim, so the level comes out where it went in
  const lvl = async link => {
    const d = await dist([coefsOf(null)],
      {os: '1', dc: 0, drive: 12, trim: 0, link})
    return mag(d.run(60, sine(F, 0.1))[0], CYC * 2, F)
  }

  const loud = await lvl(0), even = await lvl(1)
  check('drive without link is louder', near(db(loud / 0.1), 12, 0.5),
    `${db(loud / 0.1).toFixed(2)}dB`)
  check('link puts the level back', near(db(even / 0.1), 0, 0.5),
    `${db(even / 0.1).toFixed(2)}dB`)
}


console.log('\nDistortion: bias arrives over a fade, not as a step')
{
  // Bias moves the OPERATING POINT, so a step in it is a step through the curve
  // at whatever slope the signal is sitting on -- and a port with nothing wired
  // into it is filled with a constant, not a ramp, so a preset, a typed value or
  // a mapped control delivers exactly that step.  Measured against the
  // waveform's OWN steepest slope, which is what decides whether it can be
  // heard: unsmoothed, 0 to 0.3 was three times it and 0 to 1 was five.
  const slope = (out, from, to) => {
    let m = 0
    for (let i = Math.max(1, from); i < to; i++)
      m = Math.max(m, Math.abs(out[i] - out[i - 1]))
    return m
  }

  const AT = 40 * BLOCK

  for (const to of [0.3, 1]) {
    const d   = await dist([eqF('tanh(3*x)')], {os: '2', drive: 6, bias: 0})
    const out = d.run(80, sine(220, 0.5),
      b => {if (b == 40) d.set('bias', to)})

    const was = slope(out[0], AT - 8 * BLOCK, AT)
    const now = slope(out[0], AT, AT + BLOCK)

    check(`a step to bias ${to} steps nothing`, now < was * 1.2,
      `${now.toFixed(3)} against the waveform's own ${was.toFixed(3)}`)
  }
}


console.log('\nDistortion: mix is aligned to what oversampling costs')
{
  // At mix 0 the output is the DRY path, which is delayed by the oversampler --
  // so a half mix of a transparent curve must not comb.  A curve that is the
  // identity makes wet and dry identical, and any misalignment shows up as a
  // notch in the sum.
  for (const os of ['2', '8']) {
    const d   = await dist([coefsOf(null)], {os, dc: 0, mix: 0.5})
    const out = d.run(60, sine(8000))
    const got = mag(out[0], CYC * 2, 8000)

    check(`${os}x: a half mix at 8kHz is unity`, near(got, 1, 0.02),
      got.toFixed(4))
  }
}


console.log('\nDistortion: norm holds the level into the curve')
{
  // A quiet signal and a loud one, through a curve that makes one harmonic:
  // with `norm` the harmonic arrives at the same RATIO whatever went in
  const ratio = async (amp, norm) => {
    const d   = await dist([only(3)], {os: '4', dc: 0, norm})
    const out = d.run(60, sine(F, amp))
    return mag(out[0], CYC * 2, 3 * F) / amp
  }

  const rawLoud = await ratio(1, 0), rawQuiet = await ratio(0.1, 0)
  const nLoud   = await ratio(1, 1), nQuiet   = await ratio(0.1, 1)

  check('without norm a quiet signal distorts less',
    rawQuiet < rawLoud * 0.5,
    `${rawQuiet.toFixed(3)} vs ${rawLoud.toFixed(3)}`)
  check('with norm the two agree within 2dB',
    Math.abs(db(nQuiet / nLoud)) < 2,
    `${db(nQuiet / nLoud).toFixed(2)}dB`)
}


console.log('\nDistortion: surge answers a transient and not a waveform')
{
  // A level that steps, into a curve that clips.  Surge relaxes the clamp for as
  // long as the level is still rising, so the first few ms past the step must
  // come out HIGHER than with it off -- and a steady tone, whose |x| swings to
  // zero twice a cycle, must not move at all.
  const AT   = BLOCK * 20
  const step = (ch, s, b) => {
    const i = b * BLOCK + s
    return (i < AT ? 0.1 : 1) * Math.sin(2 * Math.PI * 220 * i / RATE)
  }

  const peakIn = (buf, from, len) => {
    let p = 0
    for (let i = from; i < from + len; i++) p = Math.max(p, Math.abs(buf[i]))
    return p
  }

  const at = async (surge, feed, blocks = 140) => {
    const d = await dist([presetCoefs('Hard Clip')],
      {os: '4', dc: 0, drive: 6, surge})
    return d.run(blocks, feed)[0]
  }

  const off = await at(0, step), on = await at(0.03, step)
  const LATE = AT + 12000            // eight time constants past the step

  check('surge lets the step through higher',
    peakIn(off, AT, 512) * 1.05 < peakIn(on, AT, 512),
    `${peakIn(off, AT, 512).toFixed(3)} -> ${peakIn(on, AT, 512).toFixed(3)}`)
  check('...and has settled back a while later',
    near(peakIn(off, LATE, 512), peakIn(on, LATE, 512), 0.002),
    `${peakIn(off, LATE, 512).toFixed(4)} vs ${peakIn(on, LATE, 512).toFixed(4)}`)

  // From well past the start: a signal beginning out of silence IS a transient,
  // and surge answering it there is the point rather than a fault.
  //
  // Not exactly zero, and it does not converge to zero: the peak a cycle lands
  // on drifts with the sampling, so the held level ripples by a fraction of a
  // thousandth and the lag reads that as the faintest of rises.  -60dB, where
  // the bug this catches was -15dB.
  const flatOff = await at(0, sine(220)), flatOn = await at(0.03, sine(220))
  let worst = 0
  for (let i = 12000; i < flatOff.length; i++)
    worst = Math.max(worst, Math.abs(flatOff[i] - flatOn[i]))

  check('a steady tone is untouched to within -60dB', worst < 3e-3,
    `max ${worst.toExponential(1)}`)
}


console.log('\nDistortion: the character controls stay finite')
{
  let bad = []

  for (const hyst of [0, 0.5, 1])
    for (const coerce of [0, 0.5, 1])
      for (const surge of [0, 0.01, 0.05])
        for (const drive of [0, 24, 48]) {
          const d = await dist([presetCoefs('Hard Clip')],
            {os: '4', hyst, coerce, surge, drive, norm: 1})
          const out = d.run(30, sine(220))
          if (!finite(out)) bad.push(`h${hyst} c${coerce} s${surge} d${drive}`)
        }

  check('81 combinations of the character section', !bad.length,
    bad.slice(0, 3).join(' '))
}


console.log('\nDistortion: the drawn curve is the curve that runs')
{
  // The component publishes what it computed, per voice (see VoicePlot).  What
  // the view draws has to be the table the audio path read, or the picture is
  // a decoration.
  const sent = []
  const d = await dist([presetCoefs('Soft Clip')], {os: '2', hyst: 0})
  d.config.state.curve._index = 1     // ...and not the bank playing, which
  d.config.state.bank._index  = 2     // is a message of its own
  d.ctx.update = (index, bytes) => index == 1 && sent.push(new Float32Array(
    bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2).slice())

  d.run(4, sine(F))
  d.comp.update(d.config, d.ctx)

  check('a curve was published', sent.length == 1)

  if (sent.length) {
    const msg = sent[0]
    const pts = (msg[2] | 0) - 2
    const lut = d.comp.mix[0].cur
    let worst = 0

    // The up sweep, against the table it came from
    for (let i = 0; i < pts / 2; i++) {
      const x = xAt(i, pts / 2)
      worst = Math.max(worst, Math.abs(msg[3 + 1 + i] - readLut(lut, x)))
    }

    check('the up sweep is the composite table', worst < 1e-5,
      `max ${worst.toExponential(1)}`)
    check('the down sweep retraces it with no memory',
      Math.abs(msg[3 + 1] - msg[3 + pts]) < 1e-5)

    const lo = msg[3 + 1 + pts], hi = msg[3 + 2 + pts]
    check('the level band is where the signal sat',
      near(lo, -1, 0.05) && near(hi, 1, 0.05),
      `${lo.toFixed(3)} .. ${hi.toFixed(3)}`)
  }
}


console.log('\nDistortion: the curve is drawn with nothing sounding')
{
  // A stopped transport still has a shape, and a view that goes blank when the
  // transport stops is a view nobody can author against.  This is the SERIES
  // case, where the picture comes from the message rather than from the document
  // (see ui/XferView.vue) -- so it is the one that went blank.
  const sent   = []
  const config = configFor(docFor([only(3), coefsOf(null)]))
  const d = await driver('Distortion', {mode: 'series', os: '4'},
    {config, active: false})

  d.comp.onEdit(config)
  config.state.curve._index = 1
  config.state.bank._index  = 2
  d.ctx.update = (index, bytes) => index == 1 && sent.push(new Float32Array(
    bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2).slice())

  d.run(4, sine(F))
  d.comp.update(config, d.ctx)

  check('a curve is still published', sent.length == 1)

  if (sent.length) {
    const msg = sent[0]
    const pts = (msg[2] | 0) - 2

    check('...marked as drawable', msg[3] == 1, `${msg[3]}`)

    // The chain of T_3 then the identity, which is T_3
    let worst = 0
    for (let i = 0; i < pts / 2; i++) {
      const x = xAt(i, pts / 2)
      worst = Math.max(worst, Math.abs(msg[3 + 1 + i] - (4 * x ** 3 - 3 * x)))
    }

    check('...and it is the chain', worst < 1e-4, `max ${worst.toExponential(1)}`)

    // ...but the level band stays empty, because nothing sat anywhere
    check('the level band is empty', msg[3 + 1 + pts] == msg[3 + 2 + pts],
      `${msg[3 + 1 + pts]} .. ${msg[3 + 2 + pts]}`)
  }
}


// The built-in settings are SHIPPED FILES now, not a module: the preset menus are
// gone and `media/wavetables/skwerl/{curves,distortion}` is where those documents
// live, reached through the library like anything else (see
// docs/Wavetable_Editor.md).  So there is nothing here to test that
// test/frames.js does not already cover -- a document is a document.



console.log('\nDistortion: banks')
{
  // A document a bank, and ONE playing for the component: the bank on show, or
  // what `bank` says on its first voice -- swapped in with the crossfade an
  // edit gets
  const a = docFor([only(3)]), b = docFor([coefsOf(null)])
  const d = await dist([coefsOf(null)])
  d.comp.onEdit(configFor({banks: [a, b], bank: 1}))
  d.run(1, sine(F))
  check('unwired, the bank on show plays',
    d.comp.frames == d.comp.docs[1].frames)

  d.inputs.bank.connected = true
  d.set('bank', 0.1)
  d.run(1, sine(F))
  check('wired, `bank` picks', d.comp.frames == d.comp.docs[0].frames &&
    0 < d.comp.ch[0][0].fade)
}


done('xfer')
