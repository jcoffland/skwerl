// Auto Tune, driven directly.  The output pitch is traced with the same YIN
// tracker the component detects with -- verified against synthetic truth in
// pitchtrack.js -- but BAND-LIMITED around the expected note: a wide-open
// tracker reads a shifter's faint octave content as pitch, and the 300c
// "wobble" that shows up is the measurement's, not the audio's.  Vibrato
// checks also keep the note inside one semitone: a vibrato straddling a snap
// boundary makes the target itself alternate, which is real autotune warble
// and not a settling failure.
//
//   test/build.sh && node test/autotune.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './harness.js'
import {driver}         from './driver.js'
import {dftMag, cents}  from './measure.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

await installGlobals()
const {default: PitchTracker} =
  await import(join(here, '.work/algo/PitchTracker.js'))

let failed = 0


function check(label, ok, detail = '') {
  if (!ok) failed++
  console.log(`  ${label.padEnd(52)} ${ok ? 'ok' : 'FAILED'} ${detail}`)
}


const saw = ph => {
  let x = 0
  for (let k = 1; k <= 24; k++) x += Math.sin(2 * Math.PI * k * (ph % 1)) / k
  return x * 0.5
}

// A steady note, stateless in (b, s) -- the driver feeds channels separately
const tone = f => (ch, s, b) => saw((b * BLOCK + s) * f / RATE)

// ±30c vibrato at 5.5Hz on 222Hz: inside the A semitone, top to bottom
const vib = (ch, s, b) => {
  const t = (b * BLOCK + s) / RATE
  return saw((222 * t - 222 * 0.0175 *
    Math.cos(2 * Math.PI * 5.5 * t) / (2 * Math.PI * 5.5)) % 1)
}


// Strongest harmonic series on a ±120c grid around `want`, settled half only
function combF0(x, want) {
  const from = x.length >> 1
  let best = 0, bestF = want

  for (let c = -120; c <= 120; c += 2) {
    const f = want * 2 ** (c / 1200)
    let e = 0
    for (let k = 1; k * f < 5000 && k <= 8; k++)
      e += dftMag(x, from, x.length - from, k * f)
    if (best < e) {best = e; bestF = f}
  }
  return bestF
}


// Pitch trace of the settled tail: centre and vibrato depth, in cents
function trace(x, lo, hi) {
  const t     = new PitchTracker(RATE, lo, hi)
  const notes = []

  for (let b = 0; b * BLOCK < x.length; b++) {
    t.push(x.subarray(b * BLOCK, (b + 1) * BLOCK))
    if (40000 < b * BLOCK && t.freq)
      notes.push(69 + 12 * Math.log2(t.freq / 440))
  }

  const mean  = notes.reduce((a, b) => a + b, 0) / notes.length
  const depth = Math.sqrt(
    notes.reduce((a, n) => a + (n - mean) ** 2, 0) / notes.length)
  return {center: 440 * 2 ** ((mean - 69) / 12), depth: depth * 100 * Math.SQRT2}
}


const rms = (x, from = 0) => {
  let s = 0
  for (let i = from; i < x.length; i++) s += x[i] * x[i]
  return Math.sqrt(s / (x.length - from))
}


console.log('\nAuto Tune: a flat note lands on the scale, in every mode')
for (const mode of ['psola', 'stft', 'pvdr']) {
  // 225Hz sits 39c above A3; chromatic pulls it down to 220
  const d = await driver('AutoTune', {mode})
  const [L] = d.run(500, tone(225))
  const c = cents(combF0(L, 220), 220)

  // The dry saw's rms is 0.445 whatever its pitch
  const dB = 20 * Math.log10(rms(L, L.length >> 1) / 0.445)
  check(`${mode}: 225Hz -> 220Hz`, Math.abs(c) <= 5, `${c.toFixed(1)}c`)
  check(`${mode}: level survives`, -5 <= dB && dB <= 1, `${dB.toFixed(1)}dB`)
}


console.log('\nAuto Tune: what is already right is left alone')
{
  const d = await driver('AutoTune')
  const [L] = d.run(500, tone(233.08))
  const c = cents(combF0(L, 233.08), 233.08)
  check('A#3 stays A#3', Math.abs(c) <= 5, `${c.toFixed(1)}c`)

  const d2 = await driver('AutoTune', {amount: 0})
  const [L2] = d2.run(500, tone(225))
  const c2 = cents(combF0(L2, 225), 225)
  check('amount 0 is a passthrough', Math.abs(c2) <= 5, `${c2.toFixed(1)}c`)
}


console.log('\nAuto Tune: the scale and root steer the snap')
{
  // C4 is not in D major; its nearest degree is C#4
  const d = await driver('AutoTune', {scale: 'Major', root: 2})
  const [L] = d.run(500, tone(261.63))
  const c = cents(combF0(L, 277.18), 277.18)
  check('C4 -> C#4 in D major', Math.abs(c) <= 5, `${c.toFixed(1)}c`)
}


console.log('\nAuto Tune: a wired target overrides the scale')
{
  const d = await driver('AutoTune')
  d.inputs.target.connected = true
  d.inputs.target[0].fill(261.63)
  const [L] = d.run(500, tone(225))
  const c = cents(combF0(L, 261.63), 261.63)
  check('225Hz hard-tuned to C4', Math.abs(c) <= 5, `${c.toFixed(1)}c`)
}


console.log('\nAuto Tune: retune is the character knob')
{
  const hard = await driver('AutoTune', {retune: 0.001})
  const slow = await driver('AutoTune', {retune: 0.12})
  const h = trace(hard.run(700, vib)[0], 150, 350)
  const s = trace(slow.run(700, vib)[0], 150, 350)

  // The detector's ~27ms group delay leaves some of a 5.5Hz vibrato behind
  // even at instant retune -- the correction chases the wiggle one frame
  // late.  Real hard-tune behaves the same way; what matters is the gap to
  // the slow setting.
  check('hard retune flattens vibrato', h.depth <= 15,
    `${h.depth.toFixed(0)}c of 30c`)
  check('hard retune centres the note', Math.abs(cents(h.center, 220)) <= 3,
    `${h.center.toFixed(1)}Hz`)
  check('slow retune spares vibrato', 15 <= s.depth,
    `${s.depth.toFixed(0)}c of 30c`)
  check('slow retune still centres it', Math.abs(cents(s.center, 220)) <= 5,
    `${s.center.toFixed(1)}Hz`)
}


console.log('\nAuto Tune: one detector, both channels')
{
  const d = await driver('AutoTune')
  const [L, R] = d.run(400, vib)
  let maxD = 0
  for (let i = 0; i < L.length; i++)
    maxD = Math.max(maxD, Math.abs(L[i] - R[i]))
  check('identical channels stay identical', !maxD, `${maxD}`)
}


console.log('\nAuto Tune: unvoiced audio passes untouched')
{
  const d = await driver('AutoTune')
  let seed = 1
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return (seed / 0x3fffffff - 1) * 0.2
  }
  const [L] = d.run(400, noise)
  const level = rms(L, 10000) / 0.1155

  check('noise keeps its level', 0.9 < level && level < 1.1, level.toFixed(2))
  check('no pitch is reported', !d.outputs.freq[0][BLOCK - 1])
  check('output finite', L.every(Number.isFinite))
}


console.log(failed ? `\n${failed} FAILED\n` : '\nAll ok\n')
process.exit(failed ? 1 : 0)
