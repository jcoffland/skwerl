// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The NES DMC (docs/NES_Instrument.md): the DPCM encoder, and a DMC layer of an NES
// Instrument preset playing what it encodes -- at the rate it was encoded for
// and at others, looped and not, from the key map (docs/NES_Instrument.md).
//
//   test/build.sh && node test/nesdmc.js
import {join}        from 'path'
import {driver}      from './lib/driver.js'
import {WORK}        from './lib/harness.js'
import {findFreq, cents} from './lib/measure.js'
import {check, same, done} from './lib/check.js'

const {encode, levels, dmcHz, MAX_BYTES, START} =
  await import(join(WORK, 'algo/dpcm.js'))
const {bytesToBase64} = await import(join(WORK, 'algo/util.js'))
const {GATE} = await import(join(WORK, 'engine/note.js'))

const BLOCK = 128
const RATE  = 48000
const sine  = (f, secs, rate = RATE) => Float32Array.from(
  {length: Math.round(secs * rate)}, (_, i) => Math.sin(2 * Math.PI * f * i / rate))


// The encoder: 16 L + 1 bytes, the second's cap, and a level that follows
{
  const short = encode(sine(440, 0.01), RATE, 15)
  check('a sample is 16 L + 1 bytes', short.length % 16 == 1, short.length)

  const long = encode(sine(440, 3), RATE, 15)
  check('...and 4081 at most', long.length == MAX_BYTES, long.length)

  const lv   = levels(encode(sine(440, 0.5), RATE, 15))
  const hz   = dmcHz(15)
  // findFreq reads at 48kHz: asked for what 440Hz looks like there
  const got  = findFreq(Float32Array.from(lv, v => v - START), 2000, 8000,
    440 * RATE / hz, 0.05) * hz / RATE
  check('encoded at rate 15, the levels are the tone',
    Math.abs(cents(got, 440)) < 2, `${got.toFixed(1)}Hz`)

  // A level moves 2 a bit, so only a tone slow enough to be followed gets
  // the whole swing: 100Hz needs 1.2 a bit, 440Hz would need 5
  const low   = levels(encode(sine(100, 0.5), RATE, 15)).subarray(2000)
  const swing = Math.max(...low) - Math.min(...low)
  check('a slow tone gets nearly the full swing', 116 < swing && swing <= 126,
    swing)

  // ...the padding after it 64 and 66
  same('silence holds the level', [...new Set(levels(encode(
    new Float32Array(4800), RATE, 15)))].sort(), [62, 64, 66])
}


// A preset of one DMC layer, its sample on any note
async function dmc(more = {}, bytes = encode(sine(440, 0.5), RATE, 15)) {
  const d = await driver('NESInstrument', {gate: 1, vel: 1, freq: 261.6256,
    filter: 'flat'})
  d.comp.onEdit({data: {banks: [{layers: [{target: 'dmc',
    bytes: bytesToBase64(bytes), rate: 15, loop: false, delta: 64,
    ...more}]}], bank: 0}})
  return d
}

// Voice 0 over `blocks`, the gate falling at `off`
function run(d, blocks, off = Infinity) {
  const out = new Float32Array(blocks * BLOCK)

  for (let b = 0; b < blocks; b++) {
    for (let s = 0; s < BLOCK; s++)
      d.inputs.note[0][GATE][s] = b * BLOCK + s < off ? 1 : 0
    for (const v of d.ctx.voices) v.live = false
    d.comp.process(d.inputs, d.outputs, d.ctx)
    d.live = d.ctx.voices[0].live
    out.set(d.outputs.audio[0][0], b * BLOCK)
  }

  return out
}

const peak = (buf, a, b) =>
  Math.max(...buf.subarray(a, b).map(Math.abs))

{
  const at15 = run(await dmc(), 150)
  const f15  = findFreq(at15, 4000, 8192, 440, 0.05)
  check('played at the rate it was encoded for: 440Hz', Math.abs(cents(f15,
    440)) < 2, `${f15.toFixed(1)}Hz`)

  const at14 = run(await dmc({rate: 14}), 150)
  const want = 440 * 54 / 72
  const f14  = findFreq(at14, 4000, 8192, want, 0.05)
  check('...and at rate 14, slower by 54/72', Math.abs(cents(f14, want)) < 2,
    `${f14.toFixed(1)}Hz want ${want.toFixed(1)}`)

  // Half a second, padded to 2081 bytes, ends 24110 samples in.  The level
  // it leaves is DC, which the blocker takes a while to settle.
  const one = run(await dmc(), 300, 2000)
  check('one-shot: plays on past the key up', 0.2 < peak(one, 10000, 20000))
  check('...and stops at its end', peak(one, 34000, 38000) < 0.01,
    peak(one, 34000, 38000).toFixed(4))

  const loop = await dmc({loop: true})
  const held = run(loop, 400)
  check('loop: goes round while held', 0.2 < peak(held, 40000, 50000))
  const up = run(await dmc({loop: true}), 300, 10000)
  check('...and stops on the key up', peak(up, 20000, 38000) < 0.01)
}

{
  const c4 = run(await dmc(), 100)
  const d  = await dmc()
  d.set('freq', 293.66)
  check('any key plays it the same', run(d, 100).every((v, i) => v == c4[i]))

  const old = await driver('NESInstrument', {gate: 1, vel: 1,
    freq: 261.6256, filter: 'flat'})
  old.comp.onEdit({data: {banks: [{layers: [{target: 'dmc', samples: [
    {bytes: bytesToBase64(encode(sine(440, 0.5), RATE, 15))}], sample: 0,
    keys: {60: {sample: 0, rate: 15, loop: false, delta: 64}}}]}], bank: 0}})
  check('...and a layer with a key map plays its lowest key\'s sample',
    run(old, 100).every((v, i) => v == c4[i]))

  const k = await dmc()
  run(k, 10, 600)
  check('a sound keeps its voice past the key up', k.live)
}


done('nesdmc')
