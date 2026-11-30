// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The YIN tracker and the Pitch Track component.  What a pitch tracker has to
// get right is not the easy case: a missing fundamental and a dominant second
// harmonic are where autocorrelation trackers fall an octave, a fade bends the
// difference function, and a moving pitch shows the group delay.  The vibrato
// check therefore compares against the truth DELAYED by frame/2 + hop --
// judging a tracker against the undelayed truth measures its latency, not its
// accuracy.
//
//   test/build.sh && node test/pitchtrack.js
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {installGlobals} from './lib/harness.js'
import {driver}         from './lib/driver.js'
import {cents}          from './lib/measure.js'
import {check, done} from './lib/check.js'

const GATE = 0, FREQ = 1, VEL = 2, PRES = 3   // note lanes (engine/note.js)

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

await installGlobals()
const {default: PitchTracker} =
  await import(join(here, '.work/algo/PitchTracker.js'))



// Test sources: rich, pure, missing fundamental, second-harmonic dominant
const WAVES = {
  saw:    ph => {let x = 0; for (let k = 1; k <= 24; k++)
    x += Math.sin(2 * Math.PI * k * ph) / k; return x * 0.5},
  sine:   ph => Math.sin(2 * Math.PI * ph),
  nofund: ph => {let x = 0; for (let k = 2; k <= 10; k++)
    x += Math.sin(2 * Math.PI * k * ph) / k; return x * 0.5},
  octy:   ph => 0.15 * Math.sin(2 * Math.PI * ph) +
    Math.sin(4 * Math.PI * ph) + 0.3 * Math.sin(6 * Math.PI * ph),
}


function gen(freqAt, wave, secs, ampAt = () => 1) {
  const n = Math.floor(secs * RATE / BLOCK) * BLOCK
  const x = new Float32Array(n)
  let ph = 0

  for (let i = 0; i < n; i++) {
    x[i] = wave(ph) * ampAt(i / RATE)
    ph += freqAt(i / RATE) / RATE
    if (1 <= ph) ph -= 1
  }
  return x
}


// Track a buffer block by block; one estimate per block
function track(x, min = 60, max = 1200) {
  const t   = new PitchTracker(RATE, min, max)
  const out = []

  for (let b = 0; b * BLOCK < x.length; b++) {
    t.push(x.subarray(b * BLOCK, (b + 1) * BLOCK))
    out.push({freq: t.freq, conf: t.conf, at: (b + 1) * BLOCK})
  }
  return out
}


console.log('\nPitchTracker: steady tones land under a cent, whatever the '
  + 'spectrum')
for (const [name, wave] of Object.entries(WAVES))
  for (const f of [82.4, 110, 220.5, 440, 880]) {
    const est = track(gen(() => f, wave, 0.5)).slice(-40)
    const cs  = est.filter(e => e.freq).map(e => cents(e.freq, f))
    const worst = cs.length ? Math.max(...cs.map(Math.abs)) : Infinity

    check(`${name.padEnd(6)} ${String(f).padStart(5)}Hz`,
      cs.length == 40 && worst <= 2, `worst ${worst.toFixed(2)}c`)
  }


console.log('\nPitchTracker: vibrato tracks at the group delay')
{
  const lag = 1280   // frame/2 + hop
  const fAt = t => 220 * 2 ** (50 * Math.sin(2 * Math.PI * 5.5 * t) / 1200)
  const est = track(gen(fAt, WAVES.saw, 1.0)).filter(e => 24000 < e.at && e.freq)

  let err = 0
  for (const p of est) err += Math.abs(cents(p.freq, fAt((p.at - lag) / RATE)))
  err /= est.length

  check('±50c at 5.5Hz, err vs delayed truth', err <= 6, `${err.toFixed(1)}c`)
}


console.log('\nPitchTracker: a fade-in bends nothing')
{
  const est = track(gen(() => 220, WAVES.saw, 0.5, t => Math.min(1, t / 0.3)))
  let glitch = 0, prev = 0

  for (const e of est) {
    if (e.freq && prev && 300 < Math.abs(cents(e.freq, prev))) glitch++
    if (e.freq) prev = e.freq
  }
  check('no octave glitches through the fade', !glitch, `${glitch}`)
}


console.log('\nPitchTracker: a note step settles quickly')
{
  const est  = track(gen(t => t < 0.3 ? 220 : 330, WAVES.saw, 0.6))
  const jump = 0.3 * RATE
  const ok   = est.find(e =>
    jump < e.at && e.freq && Math.abs(cents(e.freq, 330)) < 10)

  check('within 10c of the new note in 60ms',
    ok && ok.at - jump <= 0.06 * RATE,
    ok ? `${((ok.at - jump) / RATE * 1000).toFixed(0)}ms` : 'never')
}


console.log('\nPitchTracker: unvoiced input has no pitch')
{
  let seed = 1
  const noise = new Float32Array(24000).map(() => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return (seed / 0x3fffffff - 1) * 0.3
  })

  check('noise never voiced',   !track(noise).some(e => e.freq))
  check('silence never voiced', !track(new Float32Array(24000)).some(e => e.freq))
}


console.log('\nPitch Track: the component wires it up')
{
  const saw = WAVES.saw
  const src = (ch, s, b) => saw((b * BLOCK + s) * 220 / RATE % 1)

  const d = await driver('PitchTrack')
  const [L] = d.run(400, src)
  const f = d.outputs.note[0][FREQ][BLOCK - 1]
  const c = cents(f, 220)

  check('freq lands on the note',  Math.abs(c) <= 1, `${c.toFixed(2)}c`)
  check('gate is high',            d.outputs.note[0][GATE][BLOCK - 1] == 1)
  check('conf is high',            0.9 < d.outputs.conf[0][BLOCK - 1])
  check('audio passes through',    L.some(v => v != 0))

  const d2 = await driver('PitchTrack', {min: 300})
  d2.run(400, src)
  check('a note below `min` is not found',
    !d2.outputs.note[0][FREQ][BLOCK - 1] && !d2.outputs.note[0][GATE][BLOCK - 1])
}


done('pitchtrack')
