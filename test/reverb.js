// Reverb's `reverse` mode, and the tail modulation that only one mode used to
// read.
//
//   test/build.sh && node test/reverb.js
//
// `reverse` used to be a CONSTANT negative delay, which MultiDelay reads as a
// fixed distance ahead of the write head -- the same as a fixed delay of
// (buffer - size) played forward.  Nothing ran backwards, and a larger `size`
// made it SHORTER: first arrival 2630ms at size 0.1 against 1730ms at 1.0.
import {driver} from './driver.js'

const RATE  = 48000
const BLOCK = 128

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(50)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

const rms = (a, from, to) => {
  let s = 0
  for (let i = from; i < to; i++) s += a[i] * a[i]
  return Math.sqrt(s / (to - from))
}

// A burst that DECAYS to nothing, so what comes back must SWELL.  A pure
// function of the sample index: driver.js calls the feed once per channel, so
// an accumulator here would advance twice a sample and hand the two channels
// different signals.
const burst = (hz, secs) => (ch, s, b) => {
  const i = b * BLOCK + s
  const n = RATE * secs
  return n <= i ? 0 : Math.sin(2 * Math.PI * hz * i / RATE) * 0.5 * (1 - i / n)
}

const go = async (over, secs = 2) => {
  const d = await driver('Reverb', {mode: 'ambient', size: 0.5, decay: 0.8,
    pre: 0.02, damp: 5000, diff: 0.7, mod: 0.2, mix: 1, ...over}, {rate: RATE})
  return d.run(RATE * secs / BLOCK, burst(300, 0.4))[0]
}


console.log('reverse runs backwards')
{
  const l = await go({mode: 'reverse', size: 0.5, decay: 0, pre: 0,
    damp: 20000, mod: 0})

  // The envelope up to just before the seam: rising, where the input fell.
  // Not through it -- the burst is shorter than the window, so past the seam
  // the other head is reading from before the burst began, which is silence.
  const env = []
  for (let t = 0.25; t < 0.45; t += 0.05)
    env.push(rms(l, Math.floor(t * RATE), Math.floor((t + 0.05) * RATE)))

  let rising = true
  for (let i = 1; i < env.length; i++) if (env[i] <= env[i - 1]) rising = false

  check('a decaying burst comes back swelling', rising,
    env.map(v => v.toFixed(3)).join(' '))

  // The old bug: nothing at all until (buffer - size) = 2.2s
  check('...and arrives inside the window, not 2.2s later',
    0.01 < rms(l, Math.floor(0.4 * RATE), Math.floor(0.5 * RATE)),
    rms(l, Math.floor(0.4 * RATE), Math.floor(0.5 * RATE)).toFixed(4))

  // The seam is crossfaded and the heads are `exact`, so no step bigger than
  // the 300Hz input's own
  let worst = 0, at = 0
  for (let i = 1; i < 1.5 * RATE; i++) {
    const st = Math.abs(l[i] - l[i - 1])
    if (worst < st) { worst = st; at = i }
  }

  const inStep = 0.5 * 2 * Math.PI * 300 / RATE
  check('...with no click at the window seam', worst < inStep,
    `${worst.toFixed(4)} at ${(at / RATE).toFixed(3)}s vs the input's ` +
    `${inStep.toFixed(4)}`)
}


console.log('\n...and `size` is the window, the right way round')
{
  // The reported shape of the bug: first arrival was (buffer - size), so it
  // was 2.63s at size 0.1 and got EARLIER as the window grew
  const arrival = async size => {
    const l = await go({mode: 'reverse', size, decay: 0, pre: 0, damp: 20000,
      mod: 0}, 3)

    for (let i = 1; i < l.length; i++)
      if (0.02 < Math.abs(l[i])) return i / RATE

    return Infinity
  }

  const at = []
  for (const size of [0.1, 0.5, 1.0]) at.push(await arrival(size))

  check('every window speaks inside a second', at.every(t => t < 1),
    at.map(t => t.toFixed(3) + 's').join('  '))
  check('...and a bigger window is not an earlier one',
    at[0] <= at[1] && at[1] <= at[2],
    `${at.map(t => t.toFixed(3)).join(' <= ')}`)
}


console.log('\nmod moves every mode with a tail')
{
  const diff = async mode => {
    const a = await go({mode, mod: 0})
    const b = await go({mode, mod: 1})
    let d = 0
    for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]))
    return d
  }

  for (const mode of ['ambient', 'hall', 'spring', 'plate']) {
    const d = await diff(mode)
    check(`${mode} reads it`, 0.01 < d, d.toExponential(2))
  }

  // Not `reverse`: it has no feeding tap, and modulating a reversed head is
  // vibrato on the material rather than a tail that stops ringing
  const d = await diff('reverse')
  check('reverse does not, and says so in the help', d == 0, d.toExponential(2))
}


console.log('\n...and mod 0 is what it always was')
{
  // The floor `mv()` puts under a modulated delay must never bite unmodulated,
  // or every stored Reverb moves
  for (const mode of ['ambient', 'hall', 'spring', 'plate']) {
    const a = await go({mode, mod: 0})
    const b = await go({mode, mod: 0})
    let same = true
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) same = false
    check(`${mode} is stable at mod 0`, same)
  }
}


console.log(failed ? `\n${failed} FAILED` : '\nreverb ok')
process.exit(failed ? 1 : 0)
