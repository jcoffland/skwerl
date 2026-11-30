// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The project's time signature, and the two different questions it answers.
//
//   test/build.sh && node test/timesig.js
//
// `barBeats` used to be `parseInt(timeSig) || 4` -- the numerator, denominator
// thrown away -- so 6/8 was six beats to the bar instead of three, and every
// x/8 signature ran twice as long as it should.  `ctx.sigTop` was worse: a
// literal 4 in the ctx that no time signature ever reached, which is what made
// FreqSelect's `bar` mode 4/4 whatever the project said.
import {join} from 'path'
import {fileURLToPath} from 'url'
import {dirname} from 'path'
import {driver} from './lib/driver.js'
import {check, done} from './lib/check.js'

const here  = dirname(fileURLToPath(import.meta.url))
const WORK  = join(here, '.work')
const RATE  = 48000
const BLOCK = 128

const {parseSig, barBeats, barPulses} =
  await import(join(WORK, 'engine/MusicalTime.js'))
const {fmtBar, ticks} = await import(join(WORK, 'engine/transport.js'))

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps

// A port buffer is float32, so a rate that is not exact there lands about
// 2e-8 off -- 2/3 does, 0.5 does not
const nearF = (a, b) => near(a, b, 1e-6)


// A beat is a quarter note, so a bar of N/D lasts N*4/D of them
console.log('how long a bar is')
{
  const cases = [['4/4', 4], ['3/4', 3], ['2/4', 2], ['6/8', 3], ['7/8', 3.5],
    ['12/8', 6], ['5/16', 1.25], ['2/2', 4]]

  for (const [sig, want] of cases)
    check(`${sig} lasts ${want} beats`, near(barBeats(sig), want),
      `${barBeats(sig)}`)

  // 6/8 and 3/4 are the same LENGTH and a different COUNT, which is the whole
  // reason the pair is carried rather than one derived number
  check('6/8 and 3/4 are the same length', barBeats('6/8') == barBeats('3/4'))
  check('...and a different count',
    barPulses('6/8') == 6 && barPulses('3/4') == 3,
    `${barPulses('6/8')} vs ${barPulses('3/4')}`)
}


console.log('\nanything malformed is 4/4')
{
  for (const bad of ['', null, undefined, 'x', '4', '4/', '/4', '0/4', '4/0'])
    check(`${JSON.stringify(bad)} falls back`,
      barBeats(bad) == 4 && barPulses(bad) == 4)

  const {top, bottom} = parseSig('7/8')
  check('a good one parses whole', top == 7 && bottom == 8, `${top}/${bottom}`)
}


// The readout counts the signature's own pulse, not quarter notes
console.log('\nbar.beat counts what the player counts')
{
  const view = sig => ({timed: false, bpm: 120, beats: barBeats(sig),
    pulses: barPulses(sig), start: 0, end: 1})

  // 4/4: four beats, each one quarter note
  const v44 = view('4/4')
  // The downbeat is the bar alone: a bar LINE has to read as the number the
  // ruler labels it with (see transport.fmtBar)
  check('4/4 reads 1 at the downbeat', fmtBar(v44, 0) == '1', fmtBar(v44, 0))
  check('...1.4 on the last beat', fmtBar(v44, 3) == '1.4', fmtBar(v44, 3))
  check('...and 2 in the next bar', fmtBar(v44, 4) == '2', fmtBar(v44, 4))

  // 7/8: three and a half beats, but SEVEN eighths to count
  const v78 = view('7/8')
  check('7/8 reads 1 at the downbeat', fmtBar(v78, 0) == '1', fmtBar(v78, 0))
  check('...1.7 on the last eighth', fmtBar(v78, 3) == '1.7', fmtBar(v78, 3))
  check('...and 2 a bar in', fmtBar(v78, 3.5) == '2', fmtBar(v78, 3.5))

  // 6/8 counts six where 3/4 counts three, over the same span
  const v68 = view('6/8'), v34 = view('3/4')
  check('6/8 counts six to the bar', fmtBar(v68, 2.5) == '1.6', fmtBar(v68, 2.5))
  check('...where 3/4 counts three', fmtBar(v34, 2.5) == '1.3', fmtBar(v34, 2.5))

  // Off the downbeat it still counts, which is what tells the two apart
  check('a beat in the bar keeps its pulse', fmtBar(v44, 1) == '1.2',
    fmtBar(v44, 1))

  // A view built before `pulses` existed still reads as it always did
  check('a view with no pulses falls back to beats',
    fmtBar({timed: false, bpm: 120, beats: 4, start: 0, end: 1}, 3) == '1.4')
}


console.log('\nthe ruler draws a line per counted pulse')
{
  const v = sig => ({timed: false, bpm: 120, beats: barBeats(sig),
    pulses: barPulses(sig), start: 0, end: barBeats(sig) * 4})

  // Four bars across `w`, so a bar is w/4 px.  Beat lines show while a pulse is
  // 8px apart, so between 24 and 48px a bar 3/4's three still fit and 6/8's six
  // no longer do -- the width that proves the ruler counts pulses, not beats.
  const w = 120
  check('3/4 fits its three at 30px a bar', ticks(v('3/4'), w).beats)
  check('...where 6/8 has six and does not', !ticks(v('6/8'), w).beats)
  check('...and both fit given room', ticks(v('3/4'), 400).beats &&
    ticks(v('6/8'), 400).beats)
}


// FreqSelect's `bar` mode read ctx.sigTop, which nothing ever wrote
console.log('\nFreqSelect follows the project')
{
  const rate = async (sig, mode = 'bar') => {
    const d = await driver('FreqSelect', {mode, rate: 1}, {rate: RATE})

    // driver.js builds the minimum a component needs; the transport arrays are
    // the processor's, so this run supplies them
    d.ctx.barBeats = barBeats(sig)
    d.ctx.bpm = new Float32Array(BLOCK).fill(120)
    d.comp.process(d.inputs, d.outputs, d.ctx)
    return d.outputs.freq[0][0]
  }

  // 120bpm: a 4/4 bar is 2s, so one cycle a bar is 0.5Hz
  check('4/4 at 120bpm is 0.5Hz', nearF(await rate('4/4'), 0.5),
    `${await rate('4/4')}`)
  check('3/4 is faster, not the same', nearF(await rate('3/4'), 2 / 3),
    `${(await rate('3/4')).toFixed(4)}`)
  check('6/8 matches 3/4, being the same length',
    nearF(await rate('6/8'), await rate('3/4')))
  check('7/8 is 4/7 of a semibreve', nearF(await rate('7/8'), 120 / (60 * 3.5)),
    `${(await rate('7/8')).toFixed(4)}`)

  // The note divisions are unaffected by any of this
  check('1/4 is still a beat', nearF(await rate('4/4', '1/4'), 2))
  check('Hz is still 1', nearF(await rate('7/8', 'Hz'), 1))
  check('kHz is still 1000', nearF(await rate('7/8', 'kHz'), 1000))
}


done('timesig')
