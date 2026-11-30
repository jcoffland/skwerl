// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Partitioned convolution against direct convolution written from the
// definition.  Everything Convolver.js does is a rearrangement of one sum --
// the impulse cut into partitions of SEVERAL sizes, each transformed once, the
// input transformed once per stage and reused by every partition of it, the
// products accumulated in the frequency domain and dropped into an output ring
// at the offset their stage covers -- and a rearrangement that agrees with
// itself proves nothing.  The slow obvious sum is the oracle here.
//
// The non-uniform scheme is where the indexing can go wrong without sounding
// obviously broken: a stage reading the wrong frame, or landing its block a
// partition early, is a plausible reverb that is not the one asked for.  So the
// impulses here are long enough to occupy every stage, and the delta tests step
// across each stage boundary one sample at a time.
//
// Then the component over it: the shaping pipeline, the level it is normalized
// to, and the rule that keeps a knob sweep from rebuilding the impulse on every
// block.
//
//   test/build.sh && node test/convolve.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals, sampleWindow} from './lib/harness.js'
import {driver} from './lib/driver.js'
import {check, done} from './lib/check.js'

const here = dirname(fileURLToPath(import.meta.url))
const HOP  = 128

await installGlobals()
const {default: Convolver} = await import(join(here, '.work/algo/Convolver.js'))

// Where the stages start, from the plan the module builds: two partitions of
// each size, doubling.  Read off a convolver rather than restated, so a change
// to the scheme breaks this loudly instead of testing the wrong boundaries.
const PLAN  = new Convolver(HOP).stages.map(s => ({P: s.P, A: s.A}))
const DEEP  = PLAN[PLAN.length - 1]
const SPANS = PLAN.length



let seed = 20260830
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x40000000 - 1
}


const noise = n => {
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = rnd()
  return x
}


// A decaying impulse response, so the tests run against something shaped like
// what the component will be handed rather than flat noise
function impulse(n) {
  const ir = new Float32Array(n)
  for (let i = 0; i < n; i++) ir[i] = rnd() * Math.exp(-4 * i / n)
  return ir
}


// The oracle: linear convolution, accumulated in float64
function direct(x, ir) {
  const y = new Float64Array(x.length)

  for (let i = 0; i < x.length; i++) {
    let s = 0
    for (let k = 0; k < ir.length && k <= i; k++) s += x[i - k] * ir[k]
    y[i] = s
  }

  return y
}


function run(conv, x, blocks = x.length / HOP) {
  const out = new Float32Array(blocks * HOP)
  const o   = new Float32Array(HOP)

  for (let b = 0; b < blocks; b++) {
    conv.process(x.subarray(b * HOP, (b + 1) * HOP), o)
    out.set(o, b * HOP)
  }

  return out
}


// Worst absolute difference, against the RMS of the reference: a convolution
// output is a sum of many terms, so its own peak is a misleading scale
function err(got, want) {
  let worst = 0, sq = 0

  for (let i = 0; i < want.length; i++) {
    worst = Math.max(worst, Math.abs(got[i] - want[i]))
    sq   += want[i] * want[i]
  }

  return worst / (Math.sqrt(sq / want.length) + 1e-300)
}


const dB = v => `${(20 * Math.log10(v)).toFixed(0)} dB`


console.log(`\nThe plan: ${SPANS} stages, ` +
  PLAN.map(s => `${s.P}@${s.A}`).join(' '))


console.log('\nAgainst direct convolution')
{
  // Through every stage: one partition, a stage boundary, and impulses long
  // enough that the deepest stage carries most of the tail
  for (const taps of [1, HOP, HOP + 1, 700, DEEP.A - 1, DEEP.A + 1,
    DEEP.A + DEEP.P * 3, 60000]) {
    const ir = impulse(taps)
    const x  = noise(Math.max(96, Math.ceil(taps / HOP) + 32) * HOP)
    const c  = new Convolver(HOP)

    c.setIR(ir)

    const e = err(run(c, x), direct(x, ir))
    check(`${String(taps).padStart(6)} taps`, e < 1e-5, dB(e))
    c.destroy()
  }
}


console.log('\nAlignment')
{
  const x = noise(120 * HOP)

  // A unit impulse is the identity, and it has to be EXACT: any latency in the
  // scheme, or a stage landing its block one partition out, shows up here
  const one = new Float32Array(1)
  one[0] = 1

  const c = new Convolver(HOP)
  c.setIR(one)
  const got = run(c, x)

  let worst = 0
  for (let i = 0; i < x.length; i++)
    worst = Math.max(worst, Math.abs(got[i] - x[i]))

  check('delta impulse is the identity, sample for sample', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)
  c.destroy()

  // ...and a delta at k delays by exactly k.  Every stage boundary is stepped
  // across, since that is where a plan off by one partition first shows.
  const ks = [1, 127, 128, 129]
  for (const s of PLAN.slice(1)) ks.push(s.A - 1, s.A, s.A + 1)

  let bad = 0, at = -1

  for (const k of ks) {
    const d = new Float32Array(k + 1)
    d[k] = 1

    const c2 = new Convolver(HOP)
    c2.setIR(d)
    const y = run(c2, x)

    let e = 0
    for (let i = k; i < x.length; i++)
      e = Math.max(e, Math.abs(y[i] - x[i - k]))

    if (bad < e) {bad = e; at = k}
    c2.destroy()
  }

  check(`a delta at k delays by exactly k, ${ks.length} values of k`,
    bad < 1e-6, `worst ${bad.toExponential(1)} at k=${at}`)
}


console.log('\nTail')
{
  const ir = impulse(DEEP.A + 2 * DEEP.P)
  const x  = new Float32Array((Math.ceil(ir.length / HOP) + 40) * HOP)
  x[0] = 1

  const c = new Convolver(HOP)
  c.setIR(ir)
  const got = run(c, x)

  let worst = 0
  for (let i = 0; i < ir.length; i++)
    worst = Math.max(worst, Math.abs(got[i] - ir[i]))

  check('an impulse in returns the impulse response', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)

  let after = 0
  for (let i = ir.length; i < x.length; i++)
    after = Math.max(after, Math.abs(got[i]))

  check('...and nothing past its end', after < 1e-6,
    `worst ${after.toExponential(1)}`)

  c.reset()
  const quiet = run(c, new Float32Array(4 * HOP))
  let ring = 0
  for (const v of quiet) ring = Math.max(ring, Math.abs(v))
  check('reset silences the tail', !ring)
  c.destroy()
}


console.log('\nSkipping silence cannot cut a tail')
{
  // The whole risk in dropping idle: doing it while something is still
  // sounding.  The guard is that the output is a sum over the last `len`
  // samples of input, so once THAT much of it is silence there is provably
  // nothing left -- and this measures the tail against the oracle for its whole
  // length rather than trusting the argument.
  const ir = impulse(DEEP.A + 3 * DEEP.P)
  const blocks = Math.ceil(ir.length / HOP) * 3
  const x = new Float32Array(blocks * HOP)

  for (let i = 0; i < 4 * HOP; i++) x[i] = rnd()   // ...then silence

  const c = new Convolver(HOP)
  c.setIR(ir)
  const got = run(c, x)
  const ref = direct(x, ir)

  check('the tail rings out in full against the oracle',
    err(got, ref) < 1e-5, dB(err(got, ref)))

  // Against a fraction of the peak, not against zero: float32 leaves noise
  // around 1e-5 behind, and a threshold under that reports the noise floor as
  // the end of the tail rather than the tail
  let peak = 0
  for (const v of got) peak = Math.max(peak, Math.abs(v))

  let last = 0
  for (let i = 0; i < got.length; i++)
    if (peak * 1e-3 < Math.abs(got[i])) last = i

  check('...to the very end of the impulse',
    ir.length - HOP < last, `last sound at ${last} of ${ir.length}`)

  check('...and it does go idle afterwards', c.idle)

  // Audio after a long silence has to come back exactly: the idle state is the
  // zero state, so what it dropped has to have been nothing
  const y = new Float32Array(HOP)
  const z = noise(80 * HOP)
  const back = run(c, z)
  const want = direct(z, ir)

  check('and audio after it is exact again', err(back, want) < 1e-5,
    dB(err(back, want)))
  check('...having actually skipped work', !c.idle)
  c.destroy()
}


console.log('\nChangeover')
{
  // Long enough to occupy every stage, so the deepest one -- the one that
  // changes over last -- is carrying most of the tail
  const A = impulse(DEEP.A + 3 * DEEP.P)
  const B = impulse(DEEP.A + 3 * DEEP.P)
  const SWAP = 40

  // When the output is purely the new impulse.  The deepest stage changes over
  // at its next run, no more than P after the swap, and that run lays down
  // samples as far as A ahead of it -- so the last blended sample is at
  // swap + P + A, and not at the swap plus a partition or two.
  const SETTLE = SWAP + (DEEP.P + DEEP.A) / HOP + 2
  const x = noise((SETTLE + 80) * HOP)

  const cb = new Convolver(HOP); cb.setIR(B)
  const cf = new Convolver(HOP); cf.setIR(A)

  const yb = new Float32Array(HOP), yf = new Float32Array(HOP)
  let worst = 0, jump = 0, last = 0, quiet = 0

  for (let b = 0; b < SETTLE + 80; b++) {
    if (b == SWAP) cf.setIR(B)
    if (b == SWAP + 1) check('busy while it works through the stages', cf.busy)

    const blk = x.subarray(b * HOP, (b + 1) * HOP)
    cb.process(blk, yb)
    cf.process(blk, yf)

    for (let i = 0; i < HOP; i++) {
      if (SETTLE <= b) worst = Math.max(worst, Math.abs(yf[i] - yb[i]))
      if (SWAP <= b) {
        jump  = Math.max(jump, Math.abs(yf[i] - last))
        quiet = Math.max(quiet, Math.abs(yf[i]))
      }
      last = yf[i]
    }
  }

  check('every stage is clear once the deepest has run', !cf.busy)
  check('it lands exactly on the new impulse', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)
  check('...without the tail dropping out on the way', 0.05 < quiet,
    `peak ${quiet.toFixed(3)}`)

  // Continuity, on a SINE: against noise a step is buried under the signal's
  // own sample-to-sample movement and the measurement says nothing
  const tone = new Float32Array((SETTLE + 40) * HOP)
  for (let i = 0; i < tone.length; i++) tone[i] = Math.sin(i * Math.PI / 32)

  const swing = swap => {
    const c = new Convolver(HOP)
    c.setIR(A)

    const y = new Float32Array(HOP)
    let big = 0, prev = 0, steady = 0

    for (let b = 0; b < SETTLE + 40; b++) {
      if (b == swap) c.setIR(B)
      c.process(tone.subarray(b * HOP, (b + 1) * HOP), y)

      for (let i = 0; i < HOP; i++) {
        const d = Math.abs(y[i] - prev)
        if (b < swap - 1) steady = Math.max(steady, d)
        else if (swap <= b) big = Math.max(big, d)
        prev = y[i]
      }
    }

    c.destroy()
    return {big, steady}
  }

  const {big, steady} = swing(SWAP)
  check('no step at the seam a stage changes over on', big < steady * 2,
    `${big.toFixed(4)} vs ${steady.toFixed(4)} steady`)

  cb.destroy()
  cf.destroy()
}


console.log('\nA changeover nothing will run')
{
  // Only a stage RUN clears `pending`, and `busy` is what the caller waits on
  // before building its next impulse -- so a stage that cannot run, or a
  // convolver that is not running, held it true for good.  One audition landed
  // and every one after it was dropped, along with every control that shapes
  // the impulse (see audio/ConvolutionReverb._reshape).
  const x   = noise(400 * HOP)
  const len = DEEP.A + 3 * DEEP.P

  // An impulse the deepest stages do not reach: their delay lines are never
  // allocated, and process() skips a stage that has none
  {
    const short = DEEP.A - 1
    const c = new Convolver(HOP)
    c.setIR(impulse(short))
    check(`${short} taps leaves a stage with no delay line`,
      c.stages.some(st => !st.frames))

    c.setIR(impulse(short))
    run(c, x)
    check('...and a change to it still clears', !c.busy)
    c.destroy()
  }

  // Handed one while nothing is playing.  There is no tail to ramp against and
  // no run coming, so it is taken at once -- and it is what is heard when the
  // audio comes back.
  {
    const A = impulse(len), B = impulse(len)
    const silence = new Float32Array(400 * HOP)

    const c = new Convolver(HOP)
    c.setIR(A)
    run(c, silence)
    check('silence takes it idle', c.idle)

    // Worked out through the stages rather than dropped on the spot: `busy` is
    // the caller's throttle, and one that clears the block it is set cost a
    // rebuild per block instead of one per changeover (see _reshape)
    c.setIR(B)
    run(c, silence, 1)
    check('...a change made while it is idle still takes a changeover', c.busy)

    run(c, silence)
    check('...and it does clear', !c.busy)

    // Against a convolver that held B all along.  Its peak is checked too:
    // `err` is a ratio, and two silences agree perfectly.
    const ref = new Convolver(HOP)
    ref.setIR(B)
    const want = run(ref, x)
    const e    = err(run(c, x), want)

    let peak = 0
    for (const v of want) peak = Math.max(peak, Math.abs(v))

    check('...and the new impulse is what comes back', e < 1e-5 && 1 < peak,
      `${dB(e)}, peak ${peak.toFixed(1)}`)

    ref.destroy()
    c.destroy()
  }

  // An inactive voice's convolver is reset every block and never processed (see
  // ConvolutionReverb.process), so the reset is where its change has to land
  {
    const c = new Convolver(HOP)
    c.setIR(impulse(len))
    c.setIR(impulse(len))
    c.reset()
    check('a reset takes one too', !c.busy)
    c.destroy()
  }

  // ...and being reset on every block is what it has to be cheap for, so a
  // convolver already in the zero state skips the fills.  The skip has to be
  // invisible: one reset and a thousand have to leave the same convolver.
  {
    const ir = impulse(len)
    const once = new Convolver(HOP), many = new Convolver(HOP)

    for (const c of [once, many]) {
      c.setIR(ir)
      run(c, x, 200)          // history to clear
      c.reset()
    }

    check('a reset leaves it clean', once.clean)
    for (let i = 0; i < 1000; i++) many.reset()

    const a = run(once, x), b = run(many, x)
    let worst = 0
    for (let i = 0; i < a.length; i++)
      worst = Math.max(worst, Math.abs(a[i] - b[i]))

    let peak = 0
    for (const v of a) peak = Math.max(peak, Math.abs(v))

    check('...and a thousand more change nothing', !worst && 1 < peak,
      `worst ${worst.toExponential(1)}, peak ${peak.toFixed(1)}`)
    check('...while audio takes it back out of that state', !once.clean)

    once.destroy()
    many.destroy()
  }
}


console.log('\nA longer impulse keeps the history')
{
  // The deepest stage is the one whose partition count moves with the impulse,
  // so it is the one whose delay line has to grow.  The oracle is a convolver
  // whose line was big enough all along: the same input, the same long impulse
  // installed at the same block.
  //
  // Only the last of the deepest stage's frames carries signal, so the history
  // the grown one never had is silence in the pre-sized one too.
  const SHORT = DEEP.A + DEEP.P
  const LONG  = DEEP.A + 3 * DEEP.P
  const A  = impulse(SHORT)
  const Ap = new Float32Array(LONG)      // A, in a line already sized for LONG
  Ap.set(A)
  const B  = impulse(LONG)

  const SWAP = Math.ceil(DEEP.P / HOP)
  const N    = SWAP + 120
  const x    = new Float32Array(N * HOP)
  for (let i = 0; i < x.length; i++) x[i] = rnd()

  const grown = new Convolver(HOP); grown.setIR(A)
  const sized = new Convolver(HOP); sized.setIR(Ap)

  const g = new Float32Array(HOP), s = new Float32Array(HOP)
  let worst = 0

  for (let b = 0; b < N; b++) {
    if (b == SWAP) {
      grown.setIR(B)
      sized.setIR(B)
    }

    const blk = x.subarray(b * HOP, (b + 1) * HOP)
    grown.process(blk, g)
    sized.process(blk, s)

    if (b < SWAP) continue
    for (let i = 0; i < HOP; i++)
      worst = Math.max(worst, Math.abs(g[i] - s[i]))
  }

  check('a grown delay line matches one sized from the start', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)

  let heard = 0
  for (let i = 0; i < HOP; i++) heard = Math.max(heard, Math.abs(g[i]))
  check('...and the tail is still sounding', 1e-4 < heard,
    `peak ${heard.toFixed(4)}`)

  grown.destroy()
  sized.destroy()
}


console.log('\nThe component')
{
  const RATE  = 48000
  const IRLEN = RATE / 2
  const A = impulse(IRLEN), B = impulse(IRLEN)

  // Driven directly, and handed its impulse the way MediaResolve hands one over
  const load = async values => {
    const d = await driver('ConvolutionReverb', {mix: 1, pre: 0, ...values})
    d.comp.onEdit({data: {_window: sampleWindow([A, B])}})
    return d
  }

  const hit = (ch, s, b) => (!b && !s) ? 1 : 0

  // Where the tail's energy sits, in samples.  Robust where a decay time is
  // not: it says the same thing about a reversed impulse as about a plain one.
  const centroid = y => {
    let num = 0, den = 0

    for (let i = 0; i < y.length; i++) {
      const e = y[i] * y[i]
      num += i * e
      den += e
    }

    return den ? num / den : 0
  }

  const corr = (a, b, n) => {
    let ab = 0, aa = 0, bb = 0

    for (let i = 0; i < n; i++) {
      ab += a[i] * b[i]
      aa += a[i] * a[i]
      bb += b[i] * b[i]
    }

    return ab / Math.sqrt(aa * bb + 1e-300)
  }

  const rms = y => {
    let s = 0
    for (const v of y) s += v * v
    return Math.sqrt(s / y.length)
  }

  {
    const d = await load({mix: 0})
    const y = d.run(20, (ch, s, b) => Math.sin((b * HOP + s) * 0.05))

    let worst = 0
    for (let i = 0; i < y[0].length; i++)
      worst = Math.max(worst, Math.abs(y[0][i] - Math.sin(i * 0.05)))

    check('mix 0 passes the dry signal untouched', worst < 1e-6,
      `worst ${worst.toExponential(1)}`)
  }

  {
    const d = await load({})
    const y = d.run(220, hit)
    const ir = d.comp.ir[0]

    // Against the impulse the component BUILT, not the file it was handed:
    // what the shaping did to it is checked below, and this is the claim that
    // whatever it built is what comes out -- in place, with nothing before it
    let worst = 0
    for (let i = 0; i < ir.length; i++)
      worst = Math.max(worst, Math.abs(y[0][i] - ir[i]))

    check('an impulse in returns the shaped response, in place', worst < 1e-6,
      `worst ${worst.toExponential(1)}`)
    check('...and it is the file, shaped', 0.8 < corr(ir, A, IRLEN),
      `corr ${corr(ir, A, IRLEN).toFixed(3)}`)

    let bad = false
    for (const v of y[0]) if (!Number.isFinite(v)) bad = true
    check('...and nothing in it is NaN or infinite', !bad)
  }

  // Unit energy is what makes a change to the impulse a change of SPACE and
  // not of level, which is what the changeover needs to sound continuous
  {
    const noiseIn = (ch, s, b) => rnd()
    const level = async values => rms((await load(values)).run(300, noiseIn)[0])
    const flat  = await level({})
    const short = await level({decay: 0.3})
    const gap   = 20 * Math.log10(short / flat)

    check('shortening the tail holds the level', Math.abs(gap) < 1.5,
      `${gap.toFixed(2)} dB`)
  }

  {
    const tail = async values => centroid((await load(values)).run(420, hit)[0])
    const flat = await tail({})

    check('decay pulls the tail in', await tail({decay: 0.3}) < flat * 0.6,
      `${(await tail({decay: 0.3})).toFixed(0)} vs ${flat.toFixed(0)}`)

    check('reverse pushes its energy later', flat * 1.5 < await tail({
      reverse: 1}), `${(await tail({reverse: 1})).toFixed(0)} vs ${
      flat.toFixed(0)}`)

    const wide = await tail({stretch: 2})
    check('stretch 2 doubles it', Math.abs(wide / flat - 2) < 0.1,
      `${(wide / flat).toFixed(3)}x`)

    // Trimming is checked as a LENGTH, not as a centroid.  The decay envelope
    // is fitted to whatever length survives the trim, so half an impulse is
    // steeper than the first half of a whole one and its energy sits at 0.61 of
    // the way out rather than 0.5 -- correct, and not what a naive check wants.
    const built = async values => {
      const d = await load(values)
      d.run(1, hit)
      return d.comp.ir[0].length
    }

    check('end 0.5 halves the impulse', await built({end: 0.5}) == IRLEN / 2,
      `${await built({end: 0.5})} of ${IRLEN}`)
    check('start 0.25 drops its head',
      await built({start: 0.25}) == IRLEN * 0.75,
      `${await built({start: 0.25})} of ${IRLEN}`)
  }

  {
    const d = await load({pre: 0.01})
    const y = d.run(20, hit)

    let first = 0
    while (first < y[0].length && Math.abs(y[0][first]) < 1e-6) first++

    check('pre-delay holds the onset back', Math.abs(first - 0.01 * RATE) < 4,
      `${first} samples, wanted ${0.01 * RATE}`)
  }

  // The coalescing rule: a second change while the first is still working its
  // way out through the stages has to wait, or every block of a knob sweep
  // would rebuild the impulse
  {
    const d = await load({})
    d.run(1, hit)

    d.set('decay', 0.5)
    d.run(1, hit)
    check('a change starts a changeover', d.comp.voices[0].conv[0].busy)

    d.set('stretch', 2)
    d.run(1, hit)
    check('...and a second one waits for it', d.comp.set[2] == 1,
      `stretch built ${d.comp.set[2]}`)

    d.run(2 * DEEP.P / HOP + 2, hit)
    check('...then is built once the stages have caught up',
      d.comp.set[2] == 2, `stretch built ${d.comp.set[2]}`)
  }

  // Auditioning: one impulse after another with no voice sounding, which is a
  // stopped transport -- and the voices a running one is not using, since the
  // rule above waits on EVERY voice's convolver.  Each pick has to land, or the
  // browser plays the first one and ignores the rest.
  {
    const IRS = [impulse(IRLEN), impulse(IRLEN), impulse(IRLEN)]
    const d = await driver('ConvolutionReverb', {mix: 1, pre: 0},
      {voices: 4, active: false})

    let missed = 0

    for (const ir of IRS) {
      d.comp.onEdit({data: {_window: sampleWindow([ir, ir])}})
      d.run(40, hit)
      if (corr(d.comp.ir[0], ir, IRLEN) < 0.8) missed++
    }

    check('every impulse in a row is built, with nothing sounding', !missed,
      `${missed} of ${IRS.length} dropped`)
  }

  // ...and the coalescing rule holds there too.  Nothing sounding means no
  // stage runs and no convolver ever reports busy, so the rule has nothing to
  // read: swept against that, the impulse was rebuilt on EVERY block -- 28ms of
  // work in a 2.7ms block, which is what the rule exists to prevent.
  {
    const A = impulse(IRLEN)
    const d = await driver('ConvolutionReverb', {mix: 1, pre: 0},
      {voices: 4, active: false})

    d.comp.onEdit({data: {_window: sampleWindow([A, A])}})

    const built = d.comp._build.bind(d.comp)
    let builds  = 0
    d.comp._build = (...args) => {builds++; return built(...args)}

    const N = 10 * d.comp.span
    d.run(N, () => 0, b => d.set('decay', 0.4 + 0.2 * Math.sin(b * 0.3)))

    check('a sweep with nothing sounding rebuilds once a changeover',
      builds <= N / d.comp.span + 1, `${builds} builds in ${N} blocks`)
  }
}



console.log('\nBanks')
{
  // An impulse a bank, each decoded on its own, and ONE playing for the whole
  // reverb: the bank on show, or what `bank` says on its first voice
  const d  = await driver('ConvolutionReverb', {mix: 1, pre: 0})
  const wa = sampleWindow([impulse(4800)])
  const wb = sampleWindow([impulse(4800)])
  d.comp.onEdit({data: {banks: [{src: 'a'}, {src: 'b'}], bank: 1,
    _banks: [{_window: wa}, {_window: wb}]}})
  d.run(1)
  check('unwired, the bank on show plays', d.comp.desc === wb)

  d.inputs.bank.connected = true
  d.set('bank', 0.1)
  d.run(1)
  check('wired, `bank` picks', d.comp.desc === wa)

  // ...and an audition is heard on the bank on show, wired or not
  const wc = sampleWindow([impulse(4800)])
  d.inputs.bank.connected = false
  d.comp.onEdit({data: {banks: [{src: 'a'}, {src: 'b'}], bank: 1,
    _banks: [{_window: wa}, {_window: wb}], _window: wc}})
  d.run(1)
  check('an audition plays on the bank on show', d.comp.desc === wc)
}


done('convolve')
