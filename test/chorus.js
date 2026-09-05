// Chorus: several heads sweeping around a base delay, the two channels half a
// cycle apart.  What makes it a chorus rather than a vibrato is that the
// channels disagree, so that is what is measured -- the two sweeps against
// each other, not just that something moved.
//
//   test/build.sh && node test/chorus.js
import {driver}       from './driver.js'
import {finite, peak} from './measure.js'

const BLOCK = 128
const RATE  = 48000

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


// An impulse train, so a head's position can be read off where a copy lands.
// One impulse per 4096 samples is well clear of the longest delay.
const impulses = (ch, s, b) => ((b * BLOCK + s) % 4096) ? 0 : 1

// Where the copy of the impulse at `from` landed, in samples -- as the
// CENTROID of it and not its peak.  A head at a fractional delay spreads the
// impulse over the interpolator's four taps, so the largest sample is only the
// nearest whole one: reading the peak quantizes the answer to +-1 sample,
// which is the same size as the thing being measured here.
function tapAt(buf, from) {
  let at = -1, top = 0

  for (let i = from + 4; i < from + 4000; i++)
    if (top < Math.abs(buf[i])) {top = Math.abs(buf[i]); at = i}

  if (top < 1e-3) return -1

  let num = 0, den = 0

  for (let i = at - 3; i <= at + 3; i++) {
    const w = Math.abs(buf[i])
    num += w * (i - from)
    den += w
  }

  return num / den
}


console.log('\nChorus: the channels sweep against each other')
{
  // Wet only, one line, a slow sweep: the two channels' heads should sit
  // either side of the base delay and swap over as the cycle goes round.
  const d = await driver('Chorus',
    {lines: 1, rate: 0.5, depth: 0.004, time: 0.014, mix: 1, feedback: 0})

  const [L, R] = d.run(600, impulses)
  const seen = []

  for (let i = 0; i < 16; i++) {
    const at = i * 4096
    if (L.length < at + 4000) break
    seen.push([tapAt(L, at), tapAt(R, at)])
  }

  const base = 0.014 * RATE
  const dep  = 0.004 * RATE

  check('both channels delay by about the base time',
    seen.every(([l, r]) => Math.abs(l - base) < dep * 1.2 &&
      Math.abs(r - base) < dep * 1.2),
    `${seen.length} impulses read`)

  // The sweep is anti-phase, so wherever the left head is early the right one
  // is late by the same amount.  In phase, this sum would be 2x the deviation
  // at every point instead of a few samples.
  //
  // A few samples and not zero, and not because of the measurement: the two
  // heads are up to 2 * depth apart, so one channel's copy of an impulse
  // leaves the line hundreds of samples after the other's, and the sweep has
  // moved on by then.  At this depth and rate that is about 5 samples of
  // honest disagreement -- the deviations are equal at equal TIMES, and these
  // are read at equal impulses.
  const err = Math.max(...seen.map(([l, r]) => Math.abs(l + r - 2 * base)))
  check('...and one is as early as the other is late', err < 6,
    `worst ${err.toFixed(1)} samples off the base pair`)

  // ...and it actually moves, by about what the knob says
  const spread = Math.max(...seen.map(([l]) => l)) -
    Math.min(...seen.map(([l]) => l))
  check('the sweep reaches the depth', dep < spread && spread < dep * 2.3,
    `${spread.toFixed(0)} samples for a depth of +-${dep.toFixed(0)}`)
}


console.log('\nChorus: rate sets how fast')
{
  // The wet signal's own envelope goes round once a cycle.  Rather than trust
  // a peak-finder, the head position is sampled and its period counted.
  const period = async rate => {
    const d = await driver('Chorus',
      {lines: 1, rate, depth: 0.006, time: 0.02, mix: 1})

    const n = Math.ceil(RATE * 3 / BLOCK)
    const [L] = d.run(n, impulses)
    const at  = []

    for (let i = 0; i * 4096 + 4000 < L.length; i++)
      at.push(tapAt(L, i * 4096))

    // Zero crossings of the deviation from the mean, which is two per cycle
    const mean = at.reduce((a, b) => a + b, 0) / at.length
    let cross  = 0

    for (let i = 1; i < at.length; i++)
      if ((at[i - 1] < mean) != (at[i] < mean)) cross++

    return cross / 2 / (L.length / RATE)
  }

  for (const rate of [1, 2]) {
    const got = await period(rate)
    check(`${rate}Hz reads back as ${rate}Hz`, Math.abs(got - rate) < 0.35,
      `${got.toFixed(2)}Hz`)
  }
}


console.log('\nChorus: the controls do nothing they should not')
{
  const dry = await driver('Chorus', {mix: 0, depth: 0.004, lines: 3})
  const [L, R] = dry.run(64, impulses)
  let worst = 0

  for (let b = 0; b < 64; b++)
    for (let s = 0; s < BLOCK; s++) {
      const i = b * BLOCK + s
      worst = Math.max(worst, Math.abs(L[i] - impulses(0, s, b)),
        Math.abs(R[i] - impulses(1, s, b)))
    }

  check('mix 0 is the dry input', worst < 1e-7, `worst ${worst.toExponential(1)}`)

  const flat = await driver('Chorus',
    {lines: 1, depth: 0, time: 0.01, mix: 1, rate: 2})
  const [fL, fR] = flat.run(200, impulses)

  check('depth 0 is a plain delay', tapAt(fL, 8192) == Math.round(0.01 * RATE) &&
    tapAt(fL, 8192) == tapAt(fR, 8192),
    `${tapAt(fL, 8192)} samples, both channels`)
}


console.log('\nChorus: a control that moves steps nothing')
{
  // Three ways this component can step, all measured the same way.  A line is
  // a whole delay head arriving at full level; the base delay and the sweep
  // width are read with no slew limiting at all, so a knob's own step in
  // either of them is the read head teleporting.
  //
  // The SECOND difference, and over the whole fade rather than the samples
  // either side of the change: a smooth tone barely has one, an isolated step
  // has all of one, and the last 1% of a fade being dropped in one sample --
  // which is what `smooth`'s default snap does -- lands one time constant
  // later, where a window on the change itself never sees it.
  const d2 = (buf, from, to) => {
    let m = 0
    for (let i = Math.max(2, from); i < to; i++)
      m = Math.max(m, Math.abs(buf[i] - 2 * buf[i - 1] + buf[i - 2]))
    return m
  }

  const AT = 200
  const W  = 64 * BLOCK
  const w  = 2 * Math.PI * 300 / RATE
  const tone = (ch, s, b) => 0.5 * Math.sin(w * (b * BLOCK + s))

  const moves = async (port, from, to) => {
    const d = await driver('Chorus', {lines: 3, rate: 0.3, depth: 0.004,
      time: 0.014, mix: 1, [port]: from})

    const at  = AT * BLOCK
    const out = d.run(500, tone, b => {if (b == AT) d.set(port, to)})
    const ref = d2(out[0], at - W, at)
    const now = d2(out[0], at, at + 2 * W)

    check(`${port} ${from} -> ${to}`, now < ref * 3,
      `${now.toExponential(1)} against the tone's own ${ref.toExponential(1)}`)
  }

  for (const [from, to] of [[1, 2], [2, 4], [4, 1], [3, 2]])
    await moves('lines', from, to)

  for (const to of [0.0145, 0.015, 0.02]) await moves('time', 0.014, to)
  for (const to of [0, 0.005, 0.008])     await moves('depth', 0.004, to)
}


console.log('\nChorus: nothing runs away')
{
  for (const feedback of [0, 0.5, 0.95]) {
    const d = await driver('Chorus',
      {lines: 4, rate: 3, depth: 0.02, time: 0.001, mix: 1, feedback})

    const out = d.run(400, (ch, s, b) =>
      0.7 * Math.sin(2 * Math.PI * 220 * (b * BLOCK + s) / RATE))

    check(`feedback ${feedback}: finite and bounded`,
      finite(out) && peak(out[0]) < 4, `peak ${peak(out[0]).toFixed(2)}`)
  }
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll checks passed\n')
process.exit(failed ? 1 : 0)
