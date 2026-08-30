// Partitioned convolution against direct convolution written from the
// definition.  Everything Convolver.js does is a rearrangement of one sum --
// the impulse cut into partitions, each one transformed once, the input
// transformed once and reused by every partition, the product accumulated in
// the frequency domain -- and a rearrangement that agrees with itself proves
// nothing.  The slow obvious sum is the oracle here.
//
// The parts that a spectrum comparison would NOT catch are the indexing: which
// frame of the delay line a partition reads, what the ring holds after it
// grows, and where the crossfade is in its ramp.  Each has a check of its own.
//
// Then the component over it: the shaping pipeline, the level it is normalized
// to, and the rule that keeps a knob sweep from rebuilding the impulse on every
// block.
//
//   test/build.sh && node test/convolve.js
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './harness.js'
import {driver} from './driver.js'

const here = dirname(fileURLToPath(import.meta.url))
const HOP  = 128

await installGlobals()
const {default: Convolver} = await import(join(here, '.work/algo/Convolver.js'))

// Read off the component rather than restated here, so this breaks loudly if
// the fade length moves instead of quietly checking the wrong number of blocks
const FADE_BLOCKS = Number(
  readFileSync(join(here, '.work/audio/ConvolutionReverb.js'), 'utf8')
    .match(/^const FADE\s*=\s*(\d+)/m)[1])

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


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


console.log('\nAgainst direct convolution')
{
  for (const taps of [1, HOP, HOP + 1, 512, 4096, 16384]) {
    const ir = impulse(taps)
    const x  = noise(64 * HOP)
    const c  = new Convolver(HOP)

    c.setIR(ir)

    const e = err(run(c, x), direct(x, ir))
    check(`${String(taps).padStart(5)} taps`, e < 1e-5, dB(e))
    c.destroy()
  }
}


console.log('\nAlignment')
{
  const x = noise(8 * HOP)

  // A unit impulse is the identity, and it has to be EXACT: any latency in the
  // scheme, or a partition read one frame out, shows up here and nowhere else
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

  // ...and a delta at k delays by exactly k, across a partition boundary
  for (const k of [1, 127, 128, 129, 700]) {
    const d = new Float32Array(k + 1)
    d[k] = 1

    const c2 = new Convolver(HOP)
    c2.setIR(d)
    const y = run(c2, x)

    let bad = 0
    for (let i = k; i < x.length; i++)
      bad = Math.max(bad, Math.abs(y[i] - x[i - k]))

    check(`delta at ${k} delays by exactly ${k}`, bad < 1e-6,
      `worst ${bad.toExponential(1)}`)
    c2.destroy()
  }
}


console.log('\nTail')
{
  // An impulse in gives the impulse response back -- the tail keeps sounding
  // after the input has stopped, which is the whole reason for the delay line
  const ir = impulse(5 * HOP)
  const x  = new Float32Array(8 * HOP)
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


console.log('\nCrossfade')
{
  const SPAN = 12
  const A = impulse(4 * HOP)
  const B = impulse(4 * HOP)          // Same length: no growth, see below
  const x = noise(40 * HOP)
  const SWAP = 10

  // Three convolvers on the same input: A alone, B alone, and one that changes
  // over.  The changing one must be the ramp between the other two exactly.
  const ca = new Convolver(HOP); ca.setIR(A)
  const cb = new Convolver(HOP); cb.setIR(B)
  const cf = new Convolver(HOP); cf.setIR(A)

  const ya = new Float32Array(HOP), yb = new Float32Array(HOP)
  const yf = new Float32Array(HOP)
  let worst = 0

  for (let b = 0; b < 40; b++) {
    if (b == SWAP) cf.setIR(B, SPAN)

    const blk = x.subarray(b * HOP, (b + 1) * HOP)
    ca.process(blk, ya)
    cb.process(blk, yb)
    cf.process(blk, yf)

    const done = b - SWAP
    for (let i = 0; i < HOP; i++) {
      const t = b < SWAP ? 0
        : done < SPAN ? done / SPAN + i / (SPAN * HOP) : 1
      worst = Math.max(worst, Math.abs(yf[i] - (ya[i] + (yb[i] - ya[i]) * t)))
    }
  }

  check('the output is the ramp between the two impulses', worst < 1e-6,
    `worst ${worst.toExponential(1)}`)
  check('busy is clear once the span is spent', !cf.busy)

  // The point of the fade: without one, the swap steps.  Measured on a SINE --
  // against noise the step is buried under the signal's own sample-to-sample
  // movement, and the two come out identical whether it is faded or not.
  const tone = new Float32Array(40 * HOP)
  for (let i = 0; i < tone.length; i++) tone[i] = Math.sin(i * Math.PI / 32)

  const swing = span => {
    const c = new Convolver(HOP)
    c.setIR(A)

    const y = new Float32Array(HOP)
    let jump = 0, last = 0

    for (let b = 0; b < 40; b++) {
      if (b == SWAP) c.setIR(B, span)
      c.process(tone.subarray(b * HOP, (b + 1) * HOP), y)

      for (let i = 0; i < HOP; i++) {
        jump = Math.max(jump, Math.abs(y[i] - last))
        last = y[i]
      }
    }

    c.destroy()
    return jump
  }

  const faded = swing(SPAN)
  const stepped = swing(0)

  check('...and it is smoother than swapping outright', faded * 2 < stepped,
    `${faded.toFixed(3)} vs ${stepped.toFixed(3)}`)

  for (const c of [ca, cb, cf]) c.destroy()
}


console.log('\nA longer impulse keeps the history')
{
  // The delay line has to grow, and what it already holds has to survive the
  // move.  The oracle is a convolver whose line was big enough all along: feed
  // both the same input and install the same long impulse at the same block.
  //
  // Only the last PA blocks before the swap carry signal, so the history the
  // grown one never had is silence in the pre-sized one too, and the two are
  // comparable.
  const PA = 2, PB = 8
  const A  = impulse(PA * HOP)
  const B  = impulse(PB * HOP)
  const Ap = new Float32Array(PB * HOP)      // A, in a line already PB long
  Ap.set(A)

  const SWAP = 6
  const x    = new Float32Array(30 * HOP)
  for (let b = SWAP - PA; b < 30; b++)
    for (let i = 0; i < HOP; i++) x[b * HOP + i] = rnd()

  const grown = new Convolver(HOP); grown.setIR(A)
  const sized = new Convolver(HOP); sized.setIR(Ap)

  const g = new Float32Array(HOP), s = new Float32Array(HOP)
  let worst = 0

  for (let b = 0; b < 30; b++) {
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

  check(`${PA} partitions grown to ${PB} matches one sized for ${PB}`,
    worst < 1e-6, `worst ${worst.toExponential(1)}`)

  // And the tail that was already ringing is still there afterwards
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
    d.comp.onEdit({data: {_samples: [A, B]}})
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
  // not of level, which is what the crossfade needs to have any hope of
  // sounding continuous
  {
    const noise = (ch, s, b) => rnd()
    const level = async values => rms((await load(values)).run(300, noise)[0])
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

  // The coalescing rule: a second change while the first is still fading has
  // to wait, or every block of a knob sweep would rebuild the impulse
  {
    const d = await load({})
    d.run(1, hit)

    d.set('decay', 0.5)
    d.run(1, hit)
    check('a change starts a fade', d.comp.voices[0].conv[0].busy)

    d.set('stretch', 2)
    d.run(1, hit)
    check('...and a second one waits for it', d.comp.set[2] == 1,
      `stretch built ${d.comp.set[2]}`)

    d.run(FADE_BLOCKS, hit)
    check('...then is built once the fade is spent', d.comp.set[2] == 2,
      `stretch built ${d.comp.set[2]}`)
  }
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
