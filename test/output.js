// The project output stage: headroom, and the soft clip's shape.
//
//   node test/output.js
//
// Run test/build.sh first.  The graph harness deliberately stops at the summed
// bus (see README), so this is where the last stage before the speakers gets
// checked.
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'

const here = dirname(fileURLToPath(import.meta.url))
const {outputStage, dBToGain, DEFAULT_HEADROOM, MIN_HEADROOM} =
  await import(join(here, '.work/engine/outputStage.js'))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`  ${name.padEnd(34)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}

// One channel through the stage
const run = (samples, gain = 1, clip = true) => {
  const buf = Float32Array.from(samples)
  outputStage([buf], gain, clip)
  return buf
}

const KNEE = 0.7   // must match outputStage.js


check('-9 dB is the default', DEFAULT_HEADROOM === -9)
check('dB to gain', Math.abs(dBToGain(-9) - 0.35481338923357547) < 1e-12,
  `${dBToGain(-9)}`)
check('0 dB is unity', dBToGain(0) === 1)

// Headroom alone
{
  const g   = dBToGain(-9)
  const out = run([0.5, -0.25, 0], g, false)
  const ok  = Math.abs(out[0] - Math.fround(0.5 * g)) < 1e-7 &&
              Math.abs(out[1] - Math.fround(-0.25 * g)) < 1e-7 && out[2] === 0
  check('headroom scales, sign kept', ok, `${out[0]} ${out[1]}`)
}

// Below the knee the clip must be exactly transparent -- not approximately.
// A master stage that colours quiet material is the thing this must not be.
{
  const xs = []
  for (let i = -700; i <= 700; i++) xs.push(i / 1000)
  const on  = run(xs, 1, true)
  const off = run(xs, 1, false)
  let max = 0
  for (let i = 0; i < xs.length; i++)
    max = Math.max(max, Math.abs(on[i] - off[i]))
  check('unity below the knee', max === 0, `max diff ${max}`)
}

// ...and above it, bounded, monotonic, odd, and continuous in slope
{
  const xs = []
  for (let i = 0; i <= 8000; i++) xs.push(i / 1000)      // 0 .. 8, well past FS
  const out = run(xs, 1, true)
  const neg = run(xs.map(x => -x), 1, true)

  let bounded = true, mono = true, odd = true
  for (let i = 0; i < xs.length; i++) {
    if (1 < out[i]) bounded = false
    if (0 < i && out[i] < out[i - 1]) mono = false
    if (out[i] !== -neg[i]) odd = false
  }
  check('never exceeds full scale', bounded, `peak ${out[out.length - 1]}`)
  check('monotonic', mono)
  check('odd symmetric', odd)

  // Slope either side of the knee.  tanh' is 1 at the origin, so the handover
  // is C1 -- a kink here would be audible as harmonics appearing abruptly.
  const at = x => {
    const b = Float32Array.from([x])
    outputStage([b], 1, true)
    return b[0]
  }
  const h = 1e-4
  const lo = (at(KNEE - h) - at(KNEE - 2 * h)) / h
  const hi = (at(KNEE + 2 * h) - at(KNEE + h)) / h
  check('slope continuous at the knee', Math.abs(lo - hi) < 5e-3,
    `${lo.toFixed(4)} vs ${hi.toFixed(4)}`)
}

// A hot mix at the default headroom stays clear of the clip: that is what
// makes -9 dB headroom and a 0.7 knee a pair rather than two guesses.
{
  const out = run([1, -1], dBToGain(DEFAULT_HEADROOM), true)
  check('full-scale patch clears the knee', Math.abs(out[0]) < KNEE,
    `${Math.abs(out[0]).toFixed(4)} < ${KNEE}`)
}

// Two channels, one call
{
  const a = Float32Array.from([0.5]), b = Float32Array.from([-0.5])
  outputStage([a, b], 0.5, false)
  check('all channels processed', a[0] === 0.25 && b[0] === -0.25)
}

// The last place a NaN can be caught before it leaves the engine.  It is
// silenced rather than passed on, and the caller is told so it can stop and
// name whatever wrote it (see AudioProcessor.onBadAudio).
{
  const buf = Float32Array.from([0.5, NaN, 0.25, Infinity, -Infinity])
  const bad = outputStage([buf], 1, true)
  check('not-a-number is silenced', bad === true &&
    buf[1] === 0 && buf[3] === 0 && buf[4] === 0, [...buf].join(' '))
  check('...and clean audio is not', outputStage([buf], 1, true) === false)
}

check('minimum headroom is well below', MIN_HEADROOM < DEFAULT_HEADROOM)

console.log(failed ? `\n${failed} check(s) failed` : '\noutput stage ok')
process.exit(failed ? 1 : 0)
