// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The bowed string and the body, measured directly rather than through a graph.
// A bow is not a resonator that was struck: it is a nonlinear oscillator, so
// what has to be checked is that it oscillates, that it settles on Helmholtz
// motion rather than on one mode, and that it lands on the pitch it was asked
// for while doing it.
//
//   test/build.sh && node test/bowed.js
import {readFileSync} from 'fs'
import {fileURLToPath} from 'url'
import {dirname, join} from 'path'
import {driver, response, peakOf} from './lib/driver.js'
import {installGlobals, Engine} from './lib/harness.js'
import {peak, rms, finite, dftMag, findFreq, cents} from './lib/measure.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const BLOCK = 128
const RATE  = 48000

await installGlobals()



const secs = t => Math.ceil(t * RATE / BLOCK)
const dB   = x => 20 * Math.log10(x + 1e-12)

// A window well clear of the attack, and short enough to stay inside a run of
// `secs(1.1)`: a window running off the end reads as NaN and every comparison
// against it then passes
const AT  = (0.67 * RATE) | 0
const LEN = 16384

// A lone string with nothing else on its bridge: `symp` is a junction, and a
// junction includes its own diagonal, so on one voice it is a loss rather than
// a coupling.  Zeroed here for the same reason string.js zeroes the plucked
// string's: these measure the string, and the bridge has a section of its own.
const bowed = (values, blocks = secs(1.1)) => driver('Bowed',
  {gate: 1, noise: 0, symp: 0, ...values}).then(d => ({d, out: d.run(blocks)}))


// How far the partials are from a sawtooth's, RMS over 2..10, in dB.  The
// bridge force of a string in Helmholtz motion is a ramp, so its partials fall
// 6 dB an octave -- one number for "is the bow driving this or is it ringing".
function sawErr(buf, f) {
  const ref = dftMag(buf, AT, LEN, f)
  let sum = 0

  for (let k = 2; k <= 10; k++) {
    const e = dB(dftMag(buf, AT, LEN, f * k) / ref) + 20 * Math.log10(k)
    sum += e * e
  }

  return Math.sqrt(sum / 9)
}


// Everything that is not one of the first forty harmonics, as a share of the
// whole.  What rosin puts into the tone and nothing else does.
function grit(buf, f) {
  let all = 0
  for (let i = AT; i < AT + LEN; i++) all += buf[i] * buf[i]

  let harm = 0
  for (let k = 1; k <= 40 && f * k < 20000; k++)
    harm += 2 * dftMag(buf, AT, LEN, f * k) ** 2 / LEN

  return dB(Math.max(1e-12, all - harm) / all) / 2
}


const CELLO = [65.41, 82.41, 110, 146.83, 196, 261.63, 349.23, 440, 587, 880]


console.log('\nBowed: a steady bow makes a tone out of nothing')
{
  // No excitation port to patch, and nothing is struck.  If the friction curve
  // stops sticking -- a saturator in its place, a sign flipped -- there is no
  // sound at all rather than a duller one, so this is the first thing to fail.
  let quiet = 0

  for (const f of CELLO) {
    const {out} = await bowed({freq: f})
    if (dB(rms(out[0], AT, AT + LEN)) < -30 || !finite(out)) quiet++
  }

  check('every pitch speaks', !quiet, `${CELLO.length - quiet}/${CELLO.length}`)
}


console.log('\nBowed: it plays the pitch it is asked for')
{
  const errs = []

  for (const f of CELLO) {
    const {out} = await bowed({freq: f})
    errs.push(cents(findFreq(out[0], AT, LEN, f, 0.06), f))
  }

  const worst = Math.max(...errs.map(Math.abs))
  check('within 5 cents from C2 to A5', worst < 5,
    `worst ${worst.toFixed(1)}c`)

  // A stick-slip oscillator need not run at exactly the round trip it sits on,
  // and with a heuristic friction table this came out 6 to 8 cents sharp.  The
  // impedance-balanced one holds it inside a cent either way, so the tolerance
  // here is tight enough that losing that would show up.
  check('and within 2 cents, not merely in tune', worst < 2,
    `worst ${worst.toFixed(2)}c`)
}


console.log('\nBowed: the loop is exactly as long as it claims')
{
  // The pitch under the bow is the nonlinearity's, so it cannot say whether the
  // delay lines are right.  Lifting the bow can: at bow 0 the friction injects
  // nothing at all, so what is left is a plain linear loop, and what it rings
  // at is the round trip.  This is the assertion that catches a wrong
  // interpolator or a missing loopDelay compensation -- and it has to hold for
  // the SPLIT lines, where one section is short and the other long.
  const errs = []

  for (const f of [65.41, 110, 220, 440, 880]) {
    const d = await driver('Bowed',
      {gate: 1, noise: 0, freq: f, decay: 20, mute: 8})
    const out = d.run(500, () => 0, b => d.set('bow', b < 200 ? 0.2 : 0))
    errs.push(cents(findFreq(out[0], 30000, 24000, f, 0.06), f))
  }

  const worst = Math.max(...errs.map(Math.abs))
  check('the free ring is within 1 cent', worst < 1,
    `worst ${worst.toFixed(2)}c`)
}


console.log('\nBowed: the bow builds Helmholtz motion, not one mode')
{
  // A resonator driven by noise gives its own modes back; a bow gives a ramp.
  // The difference is the whole model, and the number that separates them is
  // the second partial: 6 dB down on a sawtooth, 20 or more on a string that
  // has settled on its fundamental.
  const worst = []

  for (const f of CELLO.slice(0, 7)) {
    const {out} = await bowed({freq: f})
    worst.push(sawErr(out[0], f))
  }

  check('partials fall 6 dB an octave up to F4',
    Math.max(...worst) < 8, `worst ${Math.max(...worst).toFixed(1)} dB`)

  const {out} = await bowed({freq: 110})
  const p2 = dB(dftMag(out[0], AT, LEN, 220) / dftMag(out[0], AT, LEN, 110))
  check('the second partial is a sawtooth\'s and not a sine\'s',
    -10 < p2 && p2 < -2, `${p2.toFixed(1)} dB`)
}


console.log('\nBowed: bow is the loudness, force is the tone')
{
  // Schelleng: the least bow force that will hold Helmholtz motion and the most
  // that will not crush the string both scale with bow VELOCITY.  A friction
  // curve pinned to an absolute velocity therefore leaves the playable band
  // somewhere different at every dynamic, and measured, the level bifurcates by
  // 36 dB partway up the bow's range with no force that avoids it.  Scaling the
  // break-away velocity and the force with the bow puts the control inside the
  // band wherever the bow is, and makes the whole junction a function of the
  // relative velocity as a FRACTION of the bow speed -- so the tone comes out
  // exactly scale-invariant rather than approximately so.
  const errs = [], levels = []

  for (const bow of [0.0015, 0.006, 0.025, 0.1, 0.3, 0.6]) {
    const {out} = await bowed({freq: 110, bow})
    errs.push(sawErr(out[0], 110))
    levels.push(dB(rms(out[0], AT, AT + LEN)))
  }

  const spread = Math.max(...errs) - Math.min(...errs)
  check('the tone is identical at every bow speed', spread < 0.5,
    `${spread.toFixed(2)} dB of sawtooth error across 52 dB of bow`)

  const range = levels[levels.length - 1] - levels[0]
  const up = levels.every((l, i) => !i || levels[i - 1] + 3 < l)
  check('and the level rises the whole way, over 45 dB', up && 45 < range,
    `${range.toFixed(1)} dB`)

  const fErr = [], fLevel = []
  for (const force of [0.3, 1, 2, 4, 8, 20]) {
    const {out} = await bowed({freq: 110, force})
    fErr.push(sawErr(out[0], 110))
    fLevel.push(dB(rms(out[0], AT, AT + LEN)))
  }

  const fTone  = Math.max(...fErr) - Math.min(...fErr)
  const fRange = Math.max(...fLevel) - Math.min(...fLevel)
  check('force moves the tone', 8 < fTone, `${fTone.toFixed(1)} dB`)
  // Not silent on level, and it should not be: under the Schelleng minimum the
  // string is both raw AND quieter, because it is not holding the motion.  What
  // has to hold is that the tone is the bigger half of what it does, against
  // `bow`, which moves 52 dB of level for none of the tone at all.
  check('and less of the level than of the tone', fRange < fTone,
    `${fRange.toFixed(1)} dB of level against ${fTone.toFixed(1)} of tone`)

  // Over the Schelleng minimum it is a clean sawtooth; under it the string
  // cannot hold the motion and the tone is raw.  Both ends are worth having,
  // and this is what says the knob still crosses between them.
  check('and crosses the Schelleng minimum inside its range',
    10 < fErr[0] && fErr[fErr.length - 1] < 4,
    `${fErr[0].toFixed(0)} dB raw at 0.3, ` +
    `${fErr[fErr.length - 1].toFixed(0)} at 20`)
}


console.log('\nBowed: lifting the bow leaves the note ringing')
{
  // A bow resting on a string is a mute: at zero relative velocity the friction
  // reflection is 1, and a reflection of 1 is a rigid clamp.  So a note whose
  // bow merely slows to nothing has to still be released, and here it is --
  // rho = f*mu/(f*mu + 4|v|) goes to zero as the force does, and the force is
  // carried down by the bow speed.  It used to take a hand-placed threshold
  // under which the bow counted as lifted; the physical friction law does not
  // need one, and there is no such constant any more.
  const d = await driver('Bowed',
    {gate: 1, noise: 0, freq: 110, decay: 6, mute: 6})
  const out = d.run(700, () => 0, b => {
    d.set('bow', b < 200 ? 0.09 : 0)
    d.set('gate', b < 200 ? 1 : 0)
  })

  const under = dB(rms(out[0], 20000, 25000))
  const after = dB(rms(out[0], 30000, 35000))
  const late  = dB(rms(out[0], 70000, 80000))

  check('it still sounds a tenth of a second later', -12 < after - under,
    `${(after - under).toFixed(1)} dB down`)
  // A whole second of a 6s mute is 10dB of it, and that is what this asks for:
  // the ring has to be falling on the schedule `mute` was given, not merely
  // ending sometime
  check('and it falls away on the schedule mute asks for', late < after - 8,
    `${(late - after).toFixed(1)} dB over the second after`)

  // A short mute is a finger coming off the string; it has to beat the ring
  const q = await driver('Bowed',
    {gate: 1, noise: 0, freq: 110, decay: 6, mute: 0.05})
  const qOut = q.run(700, () => 0, b => {
    q.set('bow', b < 200 ? 0.09 : 0)
    q.set('gate', b < 200 ? 1 : 0)
  })
  check('a short mute stops it instead',
    dB(rms(qOut[0], 30000, 35000)) < after - 20,
    `${(dB(rms(qOut[0], 30000, 35000)) - under).toFixed(1)} dB down`)
}


console.log('\nBowed: every control is worth turning')
{
  // Measured over each port's OWN range, read from the config, so widening one
  // widens what is asserted about it.  Hardcoded endpoints meant these went on
  // testing the old range after it moved -- the same mistake as a tolerance
  // that exists to accommodate a measurement.  A control that spans less than
  // this is mis-scaled, or has stopped being connected to anything.
  const cfg = (await driver('Bowed', {})).comp.constructor.config.inputs

  // Sampled ACROSS the range, not just at its ends.  Half of these are not
  // monotonic -- `pos` is a comb, so what it changes is which partials are
  // there rather than a number that rises -- and comparing two endpoints on a
  // metric that turns round in the middle reports a coincidence.  `pos` from
  // 0.02 to 0.95 reads 3.7 dB apart and moves 20 in between.
  const span = async (port, metric, want, unit, from) => {
    const {min, max, scale} = cfg[port]
    const lo = from ?? min
    const seen = []

    for (let i = 0; i <= 6; i++) {
      const t = i / 6
      const at = scale == 'log' && 0 < lo ? lo * Math.pow(max / lo, t)
        : lo + (max - lo) * t
      seen.push(metric((await bowed({freq: 110, [port]: at})).out[0]))
    }

    const got = Math.max(...seen) - Math.min(...seen)
    check(`${port} spans its range`, want < got,
      `${got.toFixed(1)} ${unit} over ${lo}..${max}`)
  }

  const level = buf => dB(rms(buf, AT, AT + LEN))
  const tone  = buf => sawErr(buf, 110)

  await span('bow', level, 45, 'dB')
  await span('force', tone, 8, 'dB of sawtooth error')
  await span('pos', tone, 8, 'dB of sawtooth error')
  await span('decay', tone, 8, 'dB of sawtooth error')
  await span('noise', buf => grit(buf, 110), 3, 'dB of grit')
  await span('symp', level, 3, 'dB')
  // `bright`'s bottom is where the bow cannot overcome the loop's loss at all,
  // so it is silent rather than dull -- measured from 500Hz up instead
  await span('bright', tone, 8, 'dB of sawtooth error', 500)
  // `mute` is not in this list: it only acts after a release, so with the gate
  // held it does nothing at all and a span here would be measuring the wrong
  // thing.  "a short mute stops it instead", above, is its test.
}


console.log('\nBowed: nothing in the range can make it blow up')
{
  const cfg = (await driver('Bowed', {})).comp.constructor.config
  const ends = []

  // Every knob at each end of its range, at three pitches, and the pitch
  // swept underneath: an interpolated delay in a feedback loop is not passive
  // while it moves, and a bend is what finds that out
  for (const [port, spec] of Object.entries(cfg.inputs)) {
    if (spec.min == undefined) continue
    ends.push([port, spec.min], [port, spec.max])
  }

  let bad = 0, top = 0

  for (const [port, v] of ends)
    for (const f of [65.41, 220, 880]) {
      const d = await driver('Bowed', {gate: 1, freq: f, [port]: v})
      const out = d.run(secs(0.5), () => 0, b => d.set('freq',
        f * (1 + 0.06 * Math.sin(b * 0.3))))
      if (!finite(out)) bad++
      top = Math.max(top, peak(out[0]))
    }

  check('finite at every extreme, bending', !bad, `${ends.length * 3} runs`)
  check('and inside the buffer', top < 4, `peak ${top.toFixed(2)}`)
}


console.log('\nBowed: a reused voice does not inherit the last note')
{
  // The delay lines still hold the note before.  A new pitch is a new string
  // and starts clean; the SAME pitch again is a bow returning to a string that
  // is still sounding, which is a bow change and has to be left alone.
  const d = await driver('Bowed', {gate: 1, noise: 0, freq: 110, decay: 20})
  const out = d.run(600, () => 0, b => {
    if (b == 200) {d.set('gate', 0); d.set('bow', 0)}
    if (b == 260) {d.set('freq', 293.66); d.set('gate', 1); d.set('bow', 0.09)}
  })

  const old = dftMag(out[0], 44000, 16384, 110)
  const now = dftMag(out[0], 44000, 16384, 293.66)
  check('the old pitch is gone from the new note', old < now * 0.05,
    `${dB(old / now).toFixed(1)} dB below it`)
}


// Measured with a sine, never with noise -- see `response` in driver.js for the
// half-octave-wide reason why
const resp = (vals, f) => response('Body', vals, f)


console.log('\nBody: every level at 0 dB is a bypass')
{
  // Peaks and shelves in series pass everything they are not boosting, which is
  // why the component has no dry/wet control -- there is nothing to mix.  A
  // parallel bank of bandpasses could not do this.  It is also what lets the
  // mode set grow without the component quietly turning into a gain, so `lo`
  // belongs in here too: it defaults negative, and a bypass has to mean ALL of
  // them flat.
  const flat = {air: 0, wood: 0, hill: 0, lo: 0}
  let worst = 0

  for (const f of [50, 98, 175, 390, 1000, 2300, 8000])
    worst = Math.max(worst, Math.abs(await resp(flat, f)))

  check('flat within a hundredth of a dB', worst < 0.01,
    `worst ${worst.toFixed(4)} dB`)
}


console.log('\nBody: each band moves its own modes')
{
  // With the OTHER bands flat: eleven modes overlap, as a real body's do, so a
  // neighbouring band at its maximum fills in the notch this one is making.
  const only = (band, db) => ({air: 0, wood: 0, hill: 0, lo: 0, [band]: db})

  for (const [band, hz, other] of [['air', 98, 2300], ['wood', 175, 2300],
    ['hill', 2300, 98]]) {
    const up   = await resp(only(band, 24), hz)
    const down = await resp(only(band, -24), hz)
    const upO  = await resp(only(band, 24), other)
    const dnO  = await resp(only(band, -24), other)

    check(`${band} spans 40 dB at ${hz} Hz`, 40 < up - down,
      `${(up - down).toFixed(1)} dB`)
    check(`and leaves ${other} Hz alone`, Math.abs(upO - dnO) < 3,
      `${Math.abs(upO - dnO).toFixed(2)} dB`)
  }

  // The box scales, the bridge does not: every instrument in the family has its
  // hill in the same octave, because a violin's bridge is not much smaller than
  // a cello's.  Measured as WHERE the peak is rather than how tall it is at one
  // frequency -- a level at a fixed frequency also moves when a neighbouring
  // mode's skirt slides over it, which says nothing about either.
  const peakNear = (vals, want) => {
    const freqs = []
    for (let i = -8; i <= 8; i++) freqs.push(want * Math.pow(2, i / 48))
    return peakOf('Body', vals, freqs)
  }

  const box = [], hill = []
  for (const size of [0.5, 1, 2]) {
    box.push(await peakNear(
      {size, wood: 0, hill: 0, air: 24, lo: 0}, 98 / size))
    hill.push(await peakNear(
      {size, wood: 0, air: 0, hill: 24, lo: 0}, 2300))
  }

  check('the air mode follows size',
    box.every((f, i) => Math.abs(cents(f, 98 / [0.5, 1, 2][i])) < 40),
    box.map(f => f.toFixed(0)).join(', ') + ' Hz')
  check('and the bridge hill does not',
    hill.every(f => Math.abs(cents(f, 2300)) < 40),
    hill.map(f => f.toFixed(0)).join(', ') + ' Hz')
}


console.log('\nBody: it stops radiating below its lowest air mode')
{
  // Most of why a real cello's bottom C has so little fundamental in it.  The
  // shelf has to follow `size` too -- it is the same air resonance.
  const deep = await resp({}, 45)
  const mid  = await resp({}, 175)
  check('the low shelf is in the response', deep < mid - 8,
    `${deep.toFixed(1)} dB at 45 Hz against ${mid.toFixed(1)} at 175`)

  // A bigger box radiates lower, so its corner moves down and 45 Hz comes out
  // from behind the shelf.  Still under it -- at size 2 the corner is 49 Hz --
  // so what this asks for is less attenuation, not none.
  const big = await resp({size: 2}, 45)
  check('and it follows the box down', deep + 3 < big,
    `${big.toFixed(1)} dB at 45 Hz against ${deep.toFixed(1)} at size 1`)
}


// Drive the bank with a sine burst, then silence, and see what rings on.  A
// SINE, so the only thing that can excite a string is the drive frequency
// landing on one of its partials -- a richer drive would light every string up
// and say nothing about which one answered.
async function halo(vals, f, blocks = 900) {
  const d = await driver('OpenStrings', vals)
  const w = 2 * Math.PI * f / RATE
  const out = d.run(blocks, (ch, s, b) =>
    b < 75 ? 0.3 * Math.sin(w * (b * BLOCK + s)) : 0)

  return {out, during: dB(rms(out[0], 4000, 9000)),
    after: dB(rms(out[0], 14000, 24000))}
}


// Every voice's own output, which `run` does not give -- it returns voice 0.
async function pair(vals, blocks, setup) {
  const d = await driver('Bowed', {gate: 1, noise: 0, ...vals}, {voices: 2})
  setup(d)

  const bufs = [new Float32Array(blocks * BLOCK),
    new Float32Array(blocks * BLOCK)]

  for (let b = 0; b < blocks; b++) {
    d.run(1)
    for (let vo = 0; vo < 2; vo++)
      bufs[vo].set(d.outputs.audio[vo][0], b * BLOCK)
  }

  return bufs
}


console.log('\nBowed: strings on one bridge reach each other')
{
  // A double stop.  Voice 1's bow is off, so anything coming out of it arrived
  // through the bridge and nowhere else.
  const silent = symp => pair({symp, decay: 6, freq: 110}, 500, d => {
    d.set('freq', 220, 1)
    d.set('bow', 0.06, 0)
    d.set('bow', 0, 1)
    d.set('gate', 0, 1)
  })

  const off = await silent(0)
  const on  = await silent(0.03)
  const q   = (b) => dB(rms(b, 40000, 60000))

  check('an unbowed string answers a bowed one', -20 < q(on[1]) - q(on[0]),
    `${(q(on[1]) - q(on[0])).toFixed(1)} dB below the bowed string`)
  check('and does not when symp is off', q(off[1]) - q(off[0]) < -60,
    `${(q(off[1]) - q(off[0])).toFixed(1)} dB`)

  // It costs a lone string almost nothing, because the junction SCALES the
  // reflection -- gain*(1 - symp) at every frequency -- rather than adding a
  // differently filtered copy of it.  Summed the other way it dragged the pitch
  // 10 cents and grew a unison by 32 dB.
  const bare = await bowed({freq: 110, symp: 0})
  const coup = await bowed({freq: 110, symp: 0.02})
  const drift = Math.abs(cents(findFreq(coup.out[0], AT, LEN, 110, 0.05), 110) -
    cents(findFreq(bare.out[0], AT, LEN, 110, 0.05), 110))

  check('and costs a lone string no tuning', drift < 0.5,
    `${drift.toFixed(2)}c at symp 0.02`)
}


console.log('\nBowed: a unison on one bridge does not run away')
{
  // The bridge broadcasts, so it cannot be antisymmetrised: a unison is the
  // case where every string it carries is in phase with every other, and it is
  // one that finds out whether the junction is really passive.  Four strings,
  // the same pitch, the longest decay, the most symp.
  const d = await driver('Bowed',
    {gate: 1, noise: 0, symp: 0.08, freq: 110, bow: 0.06, decay: 20},
    {voices: 4})

  const level = blocks => {
    let e = 0
    for (let b = 0; b < blocks; b++) {
      d.run(1)
      for (let vo = 0; vo < 4; vo++)
        for (let s = 0; s < BLOCK; s++) e += d.outputs.audio[vo][0][s] ** 2
    }
    return Math.sqrt(e / (blocks * BLOCK * 4))
  }

  const early = level(300)
  level(2000)
  const late = level(300)

  check('a coherent bridge does not grow', late < early * 1.4,
    `${(late / early).toFixed(3)}x over 15s`)
}


console.log('\nOpen Strings: the strings nobody is playing answer back')
{
  // What StringModel's `symp` cannot do.  There the coupling runs between
  // VOICES, so it says nothing unless two notes are held at once; here the
  // resonators exist whether anything is playing or not, which is what a real
  // open string is.
  const open = await halo({}, 220)          // A3, a cello open string
  const shut = await halo({}, 82.41)        // F2, sharing no partial with any

  // Against the drive's own level rather than an absolute floor, so re-gridding
  // `couple` cannot quietly turn this into a check that nothing happened
  check('an open string rings after the note stops',
    open.during - 20 < open.after,
    `${(open.after - open.during).toFixed(1)} dB below the note itself`)
  check('and a pitch it shares nothing with does not',
    shut.after < open.after - 10,
    `${shut.after.toFixed(1)} dB against ${open.after.toFixed(1)}`)

  // The halo is the STRING's pitch, not the drive's -- that is the difference
  // between a resonator bank and a delay
  const got = findFreq(open.out[0], 20000, 16384, 220, 0.04)
  check('and it rings at the string\'s own pitch',
    Math.abs(cents(got, 220)) < 2, `${cents(got, 220).toFixed(1)}c`)
}


console.log('\nOpen Strings: a shared partial is enough')
{
  // D4 is not a cello open string, but it is twice open D3 -- so the D string
  // answers it.  This is why the halo appears on notes all over the instrument
  // rather than only on four of them.
  const shared = await halo({}, 293.66)
  const not    = await halo({}, 82.41)

  check('a note an octave above an open string rings it',
    not.after + 10 < shared.after,
    `${shared.after.toFixed(1)} dB against ${not.after.toFixed(1)}`)
}


console.log('\nOpen Strings: the controls and the sets')
{
  const cc = (await driver('OpenStrings', {})).comp.constructor.config
    .inputs.couple
  const lo = await halo({couple: cc.min}, 220)
  const hi = await halo({couple: cc.max}, 220)
  check('couple spans its range', 30 < hi.after - lo.after,
    `${(hi.after - lo.after).toFixed(1)} dB over ${cc.min}..${cc.max}`)

  const brief = await halo({decay: 0.2}, 220)
  const long  = await halo({decay: 40}, 220)
  check('decay spans its range', 10 < long.after - brief.after,
    `${(long.after - brief.after).toFixed(1)} dB`)

  // Every set, every extreme, and a tuning that moves them all
  const cfg = (await driver('OpenStrings', {})).comp.constructor.config
  let bad = 0, top = 0

  for (const set of cfg.inputs.set.choices)
    for (const tune of [cfg.inputs.tune.min, 0, cfg.inputs.tune.max])
      for (const couple of [cfg.inputs.couple.min, cfg.inputs.couple.max]) {
        const {out} = await halo({set, tune, couple, decay: 40}, 220, 400)
        if (!finite(out)) bad++
        top = Math.max(top, peak(out[0]))
      }

  check('finite at every set, tuning and coupling', !bad,
    `${cfg.inputs.set.choices.length * 6} runs`)
  check('and bounded', top < 8, `worst peak ${top.toFixed(2)}`)

  // Tuning the whole instrument moves which notes answer
  const home = await halo({}, 220)
  const away = await halo({tune: 1}, 220)
  check('tune moves the strings off the note', away.after < home.after - 10,
    `${away.after.toFixed(1)} dB a semitone out`)
}


console.log('\nCello: the shipped library entry runs')
{
  // The file itself, not a copy of it here, and reached the way a project
  // reaches it: as a LINKED reference, so what is being tested includes
  // expandRefs pushing the face's values down into the leaves.  A face whose
  // ref names a port that moved would still load, publish nothing, go quiet.
  const con = (srcID, srcPort, dstID, dstPort) =>
    ({srcID, srcPort, dstID, dstPort})
  const lib = JSON.parse(readFileSync(
    join(here, '../media/libraries/strings.skwerl-lib'), 'utf8'))
  const {default: libraries, expandRefs} =
    await import(join(here, '.work/engine/Libraries.js'))
  const {default: AudioComponent} =
    await import(join(here, '.work/engine/AudioComponent.js'))

  libraries.add(lib)

  // Every face element has to name a port that exists.  Cheap, and it is the
  // failure a hand-written entry has that a class component cannot.
  const entry = lib.components.Cello
  const inners = entry.data.graph.components
  const bad = []

  for (const el of entry.ui)
    for (const ref of [el.ref].flat().filter(Boolean)) {
      const inner = inners[ref.id]
      const cfg = inner && AudioComponent.getConfig(inner.type)
      if (!cfg || !(cfg.inputs[ref.port] || cfg.outputs[ref.port]))
        bad.push(`${el.input || el.output} -> ${ref.id}.${ref.port}`)
    }

  check('every face element names a port that exists', !bad.length,
    bad.join(', ') || `${entry.ui.length} elements`)

  const play = async face => {
    const e = new Engine()
    const vc = {type: 'compound', ref: {lib: 'strings', name: 'Cello'},
      x: 0, y: 0, inputs: face}
    expandRefs(vc)
    await e.load({
      components: {
        midi: {type: 'MIDIIn', x: 0, y: 8},
        vc,
        vsum: {type: 'VoiceSum', x: 8, y: 0},
        out:  {type: 'AudioOut', x: 12, y: 0},
      },
      connections: [
        con('midi', 'note', 'vc', 'note'),
        con('vc', 'audio', 'vsum', 'audio'),
        con('vsum', 'audio', 'out', 'audio'),
      ],
    })
    return {e, out: e.run(700, {2: g => g.noteOn(48), 260: g => g.noteOff(48)})}
  }

  const {e, out} = await play({})
  // One face port, three inner inputs: the string's own bundle, the envelope's
  // gate and the level.  Which LANE each is handed is that port's business
  // rather than this wire's (see engine/portTypes/note.js).
  const fan = e.graph.resolveInputs('vc', 'note')
  check('the note reaches the string, the envelope and the level',
    fan.length == 3, fan.map(f => `${f.id}.${f.port}`).join(', '))

  const loud = dB(rms(out[0], 16000, 32000))
  check('it makes sound', -40 < loud && finite(out), `${loud.toFixed(1)} dBFS`)

  // The envelope has to MULTIPLY the velocity, not add to it.  Adding pins the
  // bow open -- the sum never falls back to a bow speed low enough to take the
  // force down with it, so the note is held by a bow resting on the string.
  // Nothing structural catches that: the graph is identical either way, `op` is
  // an enum whose default is '+', and the instrument still makes a sound.
  // Note-off is at sample 33280 and `mute` is half a second, so 0.6s past it
  const held = dB(rms(out[0], 62000, 70000))
  check('and stops when the bow comes off', held < loud - 25,
    `${(held - loud).toFixed(1)} dB 0.6s after note-off`)

  // The attack has to be a bow leaning in, not a note switched on
  const onset = dB(rms(out[0], 1000, 3000))
  check('and leans in rather than switching on', onset < loud - 10,
    `${(onset - loud).toFixed(1)} dB over the first 40ms`)

  // `bow` is the ceiling the envelope sweeps up to, so turning it down has to
  // be quieter -- which says the scale-mode modulation reaches the port the
  // face names, and that a face value survives the trip through expandRefs
  const {out: low} = await play({bow: {value: 0.012}})
  const drop = loud - dB(rms(low[0], 16000, 32000))
  check('the Bow knob is the bow speed the envelope reaches', 8 < drop,
    `${drop.toFixed(1)} dB quieter at bow 0.012`)
}


done('bowed')
