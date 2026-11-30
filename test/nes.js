// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The NES channels, played through an NES Instrument preset
// (docs/NES_Instrument.md): pitch quantized to the periods
// the chip holds, the duty cycles, the LFSR's two loop lengths, the triangle
// holding its step, a high pulse's aliasing, the sweep, and the chip's mixer.
//
//   test/build.sh && node test/nes.js
import {join}        from 'path'
import {driver}      from './lib/driver.js'
import {WORK}        from './lib/harness.js'
import {findFreq, cents} from './lib/measure.js'
import {check, done} from './lib/check.js'

const {CPU, pulsePeriod, triPeriod} = await import(join(WORK, 'algo/apu.js'))
const {blankLayer} = await import(join(WORK, 'algo/nesInst.js'))
const {NesMix} = await import(join(WORK, 'algo/nesChannels.js'))

const BLOCK = 128
const RATE  = 48000
const hz    = key => 440 * 2 ** ((key - 69) / 12)
const seq   = (steps, more = {}) => ({steps, loop: -1, release: -1, ...more})


// One DFT bin through a 4-term Blackman-Harris window, so a component 80dB
// down is not buried in the leakage of the fundamental
function bin(buf, from, len, f, rate = RATE) {
  let re = 0, im = 0

  for (let i = 0; i < len; i++) {
    const p = 2 * Math.PI * i / (len - 1)
    const w = 0.35875 - 0.48829 * Math.cos(p) + 0.14128 * Math.cos(2 * p) -
      0.01168 * Math.cos(3 * p)
    const a = 2 * Math.PI * f * i / rate
    re += buf[from + i] * w * Math.cos(a)
    im -= buf[from + i] * w * Math.sin(a)
  }

  return Math.hypot(re, im)
}


// A preset of these layers, a key held on `key`, `blocks` of its output.
// `onBlock(b, d)` for anything moved while it plays.
async function play(layers, key, blocks, {filter = 'nes', rate = RATE,
  vel = 1, onBlock} = {}) {
  const d = await driver('NESInstrument', {gate: 1, vel, freq: hz(key),
    filter}, {rate})
  d.comp.onEdit({data: {banks: [{layers: [].concat(layers).map(l =>
    ({...blankLayer(l.target), ...l}))}], bank: 0}})
  return d.run(blocks, undefined, b => onBlock?.(b, d))[0]
}

const pulse = (more = {}) => ({target: 'pulse', ...more})


// Pitch: what plays is the period's frequency, not the note's
for (const [key, target, per] of [[69, 'pulse', pulsePeriod],
  [108, 'pulse', pulsePeriod], [57, 'triangle', triPeriod]]) {
  const want = CPU / ((target == 'pulse' ? 16 : 32) * (per(hz(key)) + 1))
  const out  = await play({target}, key, 200)
  const got  = findFreq(out, 8192, 16384, want, 0.02)

  check(`${target} ${key}: plays the period's pitch`,
    Math.abs(cents(got, want)) < 0.5,
    `${got.toFixed(2)}Hz want ${want.toFixed(2)}, ` +
    `${cents(want, hz(key)).toFixed(1)} cents off the note`)
}


// Duty: 50% has no even harmonics, 25% does, and 75% is 25% inverted
{
  const f = CPU / (16 * (pulsePeriod(hz(57)) + 1))
  const h = async duty => {
    const out = await play(pulse({duty: seq([duty])}), 57, 200)
    return [1, 2, 4].map(k => bin(out, 8192, 16384, k * f))
  }
  const [d1, d2, d3] = [await h(1), await h(2), await h(3)]
  const db = (a, b) => 20 * Math.log10(a / b)

  check('50%: the 2nd harmonic is gone', db(d2[1], d2[0]) < -60,
    `${db(d2[1], d2[0]).toFixed(1)}dB`)
  check('25%: the 2nd harmonic is there', -10 < db(d1[1], d1[0]),
    `${db(d1[1], d1[0]).toFixed(1)}dB`)
  check('75% has 25%\'s spectrum', [0, 1, 2].every(k =>
    Math.abs(db(d3[k], d1[k])) < 0.1))
}


// The LFSR at its fastest rate, with the sample rate a quarter of the CPU's
// so one clock is one sample: the output repeats exactly at 93 in mode 1 and
// at 32767 in mode 0, and not before.  MIDI 59 is FamiTracker's 47, whose
// low four bits are 15: rate 0.
{
  const rate = CPU / 4
  const corr = (buf, lag, from = 70000, len = 4096) => {
    let xy = 0, xx = 0, yy = 0
    for (let i = from; i < from + len; i++) {
      xy += buf[i] * buf[i + lag]
      xx += buf[i] * buf[i]
      yy += buf[i + lag] * buf[i + lag]
    }
    return xy / Math.sqrt(xx * yy)
  }
  const noise = mode => ({target: 'noise', duty: seq([mode])})

  const m1 = await play(noise(1), 59, 700, {rate, filter: 'flat'})
  const m0 = await play(noise(0), 59, 1100, {rate, filter: 'flat'})

  check('mode 1 loops every 93 clocks', 0.9999 < corr(m1, 93),
    corr(m1, 93).toFixed(5))
  check('mode 1 does not loop at 31', corr(m1, 31) < 0.5,
    corr(m1, 31).toFixed(3))
  check('mode 0 loops every 32767 clocks', 0.9999 < corr(m0, 32767),
    corr(m0, 32767).toFixed(5))
  check('mode 0 does not loop at 93', Math.abs(corr(m0, 93)) < 0.1,
    corr(m0, 93).toFixed(3))
}


// Sweep: up by a quarter of the period is 4/3 the pitch, the first step 8
// half frames in; down from 110Hz the second step would pass the 11 bits
{
  const p0  = pulsePeriod(220)
  const p1  = p0 - (p0 >> 2)
  const up  = await play(pulse({fx: [{type: 'sweep-up', x: 7, y: 2}]}), 57,
    60)
  const f0  = findFreq(up, 200, 2800, CPU / (16 * (p0 + 1)), 0.02)
  const f1  = findFreq(up, 3600, 2400, CPU / (16 * (p1 + 1)), 0.02)
  check('sweep up: the period less a quarter',
    Math.abs(cents(f1, CPU / (16 * (p1 + 1)))) < 5 &&
    Math.abs(cents(f0, CPU / (16 * (p0 + 1)))) < 5,
    `${f0.toFixed(1)} -> ${f1.toFixed(1)}Hz`)

  const down = await play(pulse({fx: [{type: 'sweep-down', x: 7, y: 1}]}),
    45, 200)
  const tail = Math.max(...down.subarray(12000).map(Math.abs))
  check('sweep down past 11 bits mutes', tail < 0.01, tail.toFixed(4))
}


// A quiet note still sounds; the triangle holds its step when cut
{
  const peak = buf => Math.max(...buf.subarray(4096).map(Math.abs))
  const full = peak(await play({target: 'noise'}, 60, 100, {filter: 'flat'}))
  const low  = peak(await play({target: 'noise'}, 60, 100, {filter: 'flat',
    vel: 0.01}))
  check('a quiet note still sounds', 0 < low && low < full / 8,
    `${low.toFixed(3)} of ${full.toFixed(3)}`)

  const tri = await play({target: 'triangle'}, 45, 400, {filter: 'flat',
    onBlock: (b, d) => b == 100 && d.set('gate', 0)})
  const tail = Math.max(...tri.subarray(300 * BLOCK).map(Math.abs))
  check('a cut triangle holds its step', tail < 0.02, tail.toFixed(4))
}


// Aliasing: a pulse high enough that its harmonics fold.  Every folded one
// below 18kHz is from above 30kHz, deep in the kernel's stopband.
{
  const f   = CPU / (16 * (pulsePeriod(hz(105)) + 1))
  const out = await play(pulse({duty: seq([1])}), 105, 400)
  const ref = bin(out, 8192, 32768, f)
  let worst = -Infinity, at = 0

  for (let k = 2; k < 200; k++) {
    const a = Math.abs(k * f - RATE * Math.round(k * f / RATE))
    if (Math.abs(k * f - a) < 1 || 18000 < a || a < 100) continue
    if (Math.min(...[1, 2, 3, 4, 5].map(j => Math.abs(a - j * f))) < 50)
      continue

    const db = 20 * Math.log10(bin(out, 8192, 32768, a) / ref)
    if (worst < db) {worst = db; at = a}
  }

  check('pulse at 3.5kHz: no alias over -80dB', worst < -80,
    `${worst.toFixed(1)}dB at ${at.toFixed(0)}Hz`)
}


// The chip's mixer: two pulses compress each other, and the DMC ducks the
// triangle -- both nonlinear, so neither is the sum of its parts
{
  const swing = (slots, lo, hi) => {
    const m = new NesMix(1, RATE)
    const at = levels => {
      levels.forEach((v, i) => m.set(0, 0, slots[i], v))
      return m.out[0]
    }
    return at(hi) - at(lo)
  }

  const one = swing([0], [0], [15])
  const two = swing([0, 1], [0, 0], [15, 15])
  check('two pulses at 15: less than twice one', 1.6 < two / one &&
    two / one < 1.8, (two / one).toFixed(3))

  const bare  = swing([2, 4], [0, 0], [15, 0])
  const under = swing([2, 4], [0, 100], [15, 100])
  check('the DMC ducks the triangle', under < 0.85 * bare,
    `${(20 * Math.log10(under / bare)).toFixed(1)}dB`)
}


// Two layers at once: a kick's triangle and noise both sound
{
  const both = await play([{target: 'triangle'}, {target: 'noise'}], 40, 60)
  const tri  = await play({target: 'triangle'}, 40, 60)
  const rms  = b => Math.sqrt(b.reduce((a, x) => a + x * x, 0) / b.length)
  check('a triangle and a noise layer together', rms(tri) < rms(both),
    `${rms(tri).toFixed(3)} -> ${rms(both).toFixed(3)}`)

  const off = await play([{target: 'triangle'}, {target: 'noise', off: true}],
    40, 60)
  check('...and one switched off is silent', off.every((v, i) => v == tri[i]))
}


done('nes')
