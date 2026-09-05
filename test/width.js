// Stereo Widener: everything happens to the side and nothing to the mid, so
// the mono sum is the input at every setting of every knob.  That invariant is
// what the component is FOR, so it is the first thing checked -- and it is a
// property, not a spot value, so it is checked over a sweep of all three
// controls rather than at a default.
//
// The decorrelator is checked against its own analytic response: an all-pass
// whose magnitude is not flat is a comb, and one whose phase does not move is
// the wrong algebra (see algo/Decorrelate.js, which had it the wrong way round
// once and measured -0.0 degrees everywhere).
//
//   test/build.sh && node test/width.js
import {join}           from 'path'
import {driver}         from './driver.js'
import {WORK}           from './harness.js'
import {finite, dftMag} from './measure.js'

const {default: Decorrelate, coefs, phaseAt, STAGES} =
  await import(join(WORK, 'algo/Decorrelate.js'))

const BLOCK = 128
const RATE  = 48000

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// One bin, as a complex pair, so a phase can come off it
function dft(buf, from, len, f, rate = RATE) {
  const w = 2 * Math.PI * f / rate
  let re = 0, im = 0

  for (let i = 0; i < len; i++) {
    const x = buf[from + i]
    re += x * Math.cos(w * i)
    im -= x * Math.sin(w * i)
  }

  return {re: re / len, im: im / len}
}


// Wrapped into (-pi, pi], which is all a measurement can see
const wrap = p => Math.atan2(Math.sin(p), Math.cos(p))

const db = x => 20 * Math.log10(x + 1e-30)

// dftMag is an unnormalized bin, so a level is only ever a RATIO against the
// same measurement of a unit sine -- which is what driver's response() does
const refMag = (f, from, len) => dftMag(new Float32Array(Array.from(
  {length: from + len}, (_, i) => Math.sin(2 * Math.PI * f * i / RATE))),
  from, len, f, RATE)


// Something with content in both mid and side, and nothing symmetric about it:
// two tones an octave apart, panned opposite, plus a common tone in the middle
const material = (ch, s, b) => {
  const t = (b * BLOCK + s) / RATE
  const pan = ch ? -1 : 1

  return 0.3 * Math.sin(2 * Math.PI * 220 * t) +
    pan * 0.3 * Math.sin(2 * Math.PI * 440 * t) +
    pan * 0.2 * Math.sin(2 * Math.PI * 3000 * t)
}


console.log('\nWidener: the mono sum is the input, at every setting')
{
  // The knobs that could break it, including the extremes of each
  for (const width of [0, 0.5, 1, 2])
    for (const decorr of [0, 0.4, 1])
      for (const freq of [20, 120, 2000]) {
        const d = await driver('StereoWidener', {width, decorr, freq})
        const [L, R] = d.run(24, material)

        // The input again, so the sums can be compared sample for sample
        let worst = 0

        for (let b = 0; b < 24; b++)
          for (let s = 0; s < BLOCK; s++) {
            const i    = b * BLOCK + s
            const want = material(0, s, b) + material(1, s, b)
            const got  = L[i] + R[i]

            worst = Math.max(worst, Math.abs(got - want))
          }

        // f32 buffers either side of a mid/side round trip: the arithmetic is
        // exact in f64 and lands within an f32 epsilon of the material's scale
        check(`w=${width} d=${decorr} f=${freq}: mono sum unchanged`,
          worst < 2e-6, `worst ${worst.toExponential(1)}`)
      }
}


console.log('\nWidener: width is the side, and only the side')
{
  const d0 = await driver('StereoWidener', {width: 0, freq: 20})
  const [L0, R0] = d0.run(24, material)
  let diff = 0
  for (let i = 0; i < L0.length; i++) diff = Math.max(diff, Math.abs(L0[i] - R0[i]))
  check('width 0 is mono (L == R)', diff < 2e-6, `worst ${diff.toExponential(1)}`)

  // Bypass at width 1 is a bypass in LEVEL, and it cannot be one sample for
  // sample: `freq` at the bottom of its range is still a highpass, and a
  // highpass carries phase well above its corner -- 4 degrees at 440Hz with
  // the corner at 20, which is 2e-2 of a 0.3 sine and is not a defect.  The
  // mid is the half that is exact, and the mono-sum sweep above is what says
  // so.
  const d1 = await driver('StereoWidener', {width: 1, decorr: 0, freq: 20})
  const [L1, R1] = d1.run(256, material)
  const sideBuf = new Float32Array(L1.length)
  for (let i = 0; i < L1.length; i++) sideBuf[i] = (L1[i] - R1[i]) / 2

  for (const f of [440, 3000]) {
    const amp = f == 440 ? 0.3 : 0.2
    const got = db(dftMag(sideBuf, 8192, 16384, f, RATE) /
      (refMag(f, 8192, 16384) * amp))

    check(`width 1, freq 20: side unchanged at ${f}Hz`, Math.abs(got) < 0.1,
      `${got.toFixed(3)}dB`)
  }

  const d2 = await driver('StereoWidener', {width: 2, freq: 20})
  const [L2, R2] = d2.run(256, material)
  let side1 = 0, side2 = 0

  for (let i = 1024; i < L1.length; i++) {
    side1 += Math.pow((L1[i] - R1[i]) / 2, 2)
    side2 += Math.pow((L2[i] - R2[i]) / 2, 2)
  }

  const ratio = db(Math.sqrt(side2 / side1))
  check('width 2 is twice the side', Math.abs(ratio - 6) < 0.1,
    `${ratio.toFixed(2)}dB`)
}


console.log('\nWidener: freq is a 12dB/octave highpass on the side')
{
  // Pure side material -- L = -R -- so what comes out is the filter alone
  const at = async (freq, f) => {
    const d = await driver('StereoWidener', {width: 1, decorr: 0, freq})
    const w = 2 * Math.PI * f / RATE
    const [L, R] = d.run(256, (ch, s, b) =>
      (ch ? -1 : 1) * Math.sin(w * (b * BLOCK + s)))

    const side = new Float32Array(L.length)
    for (let i = 0; i < L.length; i++) side[i] = (L[i] - R[i]) / 2

    return db(dftMag(side, 8192, 16384, f, RATE) / refMag(f, 8192, 16384))
  }

  const corner = await at(200, 200)
  check('at the corner: -3dB', Math.abs(corner + 3) < 0.7, `${corner.toFixed(2)}dB`)

  const oct1 = await at(200, 100)
  const oct2 = await at(200, 50)
  check('an octave below: -12dB', Math.abs(oct1 + 12) < 1.2, `${oct1.toFixed(2)}dB`)
  check('two octaves below: -24dB', Math.abs(oct2 + 24) < 1.5, `${oct2.toFixed(2)}dB`)

  const pass = await at(200, 4000)
  check('in the pass band: 0dB', Math.abs(pass) < 0.2, `${pass.toFixed(2)}dB`)
}


console.log('\nDecorrelate: magnitude is flat at every depth')
{
  for (const depth of [0, 0.25, 0.5, 0.75, 1]) {
    const dec = new Decorrelate()
    dec.setDepth(depth, RATE)

    let worst = 0

    for (const f of [60, 200, 1000, 5000, 12000]) {
      const w   = 2 * Math.PI * f / RATE
      const buf = new Float32Array(BLOCK)
      const out = new Float32Array(320 * BLOCK)

      for (let b = 0; b < 320; b++) {
        for (let s = 0; s < BLOCK; s++) buf[s] = Math.sin(w * (b * BLOCK + s))
        dec.process(buf)
        out.set(buf, b * BLOCK)
      }

      worst = Math.max(worst,
        Math.abs(db(dftMag(out, 8192, 16384, f, RATE) / refMag(f, 8192, 16384))))
    }

    check(`depth ${depth}: |H| = 1 across the band`, worst < 0.05,
      `worst ${worst.toFixed(3)}dB`)
  }
}


console.log('\nDecorrelate: the phase is the one phaseAt draws')
{
  // The view draws phaseAt(); the DSP runs the recursion.  If those two ever
  // disagree the picture is of a filter that is not there.
  for (const depth of [0.3, 1]) {
    const dec = new Decorrelate()
    dec.setDepth(depth, RATE)

    let worst = 0

    for (const f of [100, 500, 2000, 8000]) {
      const w   = 2 * Math.PI * f / RATE
      const buf = new Float32Array(BLOCK)
      const out = new Float32Array(320 * BLOCK)

      for (let b = 0; b < 320; b++) {
        for (let s = 0; s < BLOCK; s++) buf[s] = Math.sin(w * (b * BLOCK + s))
        dec.process(buf)
        out.set(buf, b * BLOCK)
      }

      const got  = dft(out, 8192, 16384, f, RATE)
      const ref  = dft(new Float32Array(Array.from({length: 24576},
        (_, i) => Math.sin(w * i))), 8192, 16384, f, RATE)

      const measured = Math.atan2(got.im, got.re) - Math.atan2(ref.im, ref.re)
      const drawn    = phaseAt(dec.p, f, RATE)

      worst = Math.max(worst, Math.abs(wrap(measured - drawn)))
    }

    check(`depth ${depth}: measured phase matches phaseAt`, worst < 0.02,
      `worst ${(worst * 180 / Math.PI).toFixed(2)}deg`)
  }

  // ...and that it MOVES.  The wrong algebra is flat, which every check above
  // would have passed.
  const p = coefs(new Float64Array(STAGES), 1, RATE)
  const lo = Math.abs(phaseAt(p, 100, RATE))
  const hi = Math.abs(phaseAt(p, 8000, RATE))

  check('full depth scatters phase across the band',
    0.5 < lo && Math.PI * 4 < hi, `100Hz ${(lo * 180 / Math.PI).toFixed(0)}deg, ` +
    `8k ${(hi * 180 / Math.PI).toFixed(0)}deg`)

  const off = coefs(new Float64Array(STAGES), 0, RATE)
  check('depth 0 is transparent',
    Math.abs(phaseAt(off, 1000, RATE)) < 0.05 &&
    Math.abs(phaseAt(off, 10000, RATE)) < 0.05,
    `1k ${(phaseAt(off, 1000, RATE) * 180 / Math.PI).toFixed(2)}deg`)
}


// A click is a break in SLOPE, so what finds one is the second difference:
// |x[n] - 2x[n-1] + x[n-2]|, which is a crude highpass -- w^2 on a sine, 4 on
// a discontinuity.  Measured against the material's own, so the number is a
// ratio and not a level: below about 4 there is nothing there but the tone,
// and the same runs before the fix read 141 and 353.
//
// The side only, because that is the only place decorr is, and past the first
// forty blocks, because a chain starting from silent states has a transient of
// its own that is not a click.
console.log('\nWidener: moving decorr does not click')
{
  const F     = 220
  const w     = 2 * Math.PI * F / RATE
  const tone  = (ch, s, b) => (ch ? -1 : 1) * Math.sin(w * (b * BLOCK + s))
  const own   = w * w

  const clicks = async (blocks, depthAt) => {
    const d = await driver('StereoWidener',
      {width: 1, decorr: depthAt(0), freq: 20})
    const [L, R] = d.run(blocks, tone, b => d.set('decorr', depthAt(b)))
    const side = i => (L[i] - R[i]) / 2
    let worst = 0

    for (let i = 40 * BLOCK; i < L.length; i++)
      worst = Math.max(worst,
        Math.abs(side(i) - 2 * side(i - 1) + side(i - 2)))

    return worst / own
  }

  // A knob is dragged at MOUSE rate, not block rate: the value holds for six
  // blocks and then jumps six blocks' worth at once.  Downwards, because the
  // last step of that drag lands on depth 0, where the mapping is steepest.
  const drag = (from, to, secs, hz) => {
    const blocks = RATE / BLOCK      // a second of them
    const per    = blocks / hz       // between one mouse event and the next
    const n      = secs * blocks     // the whole drag

    return b => from + (to - from) *
      Math.min(1, Math.floor(b / per) * per / n)
  }

  for (const [label, blocks, at] of [
    ['drag 1 -> 0 in 0.3s at 60Hz', 200, drag(1, 0, 0.3, 60)],
    ['drag 0 -> 1 in 0.3s at 60Hz', 200, drag(0, 1, 0.3, 60)],
    ['step 1 -> 0',   200, b => b < 100 ? 1 : 0],
    ['step 0 -> 1',   200, b => b < 100 ? 0 : 1],
    ['step 1 -> 0.5', 200, b => b < 100 ? 1 : 0.5],
  ]) {
    const got = await clicks(blocks, at)
    check(`${label}: no break in slope`, got < 4, `${got.toFixed(1)}x the tone`)
  }
}


console.log('\nWidener: nothing goes non-finite')
{
  for (const decorr of [0, 1]) {
    const d = await driver('StereoWidener', {width: 2, decorr, freq: 2000})
    const out = d.run(64, material)
    check(`decorr ${decorr}: finite`, finite(out))
  }
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll checks passed\n')
process.exit(failed ? 1 : 0)
