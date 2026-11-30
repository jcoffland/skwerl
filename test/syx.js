// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// DX7 sysex: the bulk and single-preset dumps, read into PM-6 preset documents.
//
//   node test/syx.js
//
// A round trip alone proves nothing about the layout -- a table with two bytes
// swapped reads back what it wrote.  So the layout is checked against bytes
// written out here by hand from the DX7's own sysex chart, and only then is the
// round trip trusted with everything else.  Every preset is built in code: no
// test reads a patch file.
import Syx, {initPreset} from '../src/algo/SyxFile.js'
import {check, same, done} from './lib/check.js'

const OP = 17, BODY = 6               // a packed operator; the bulk header


// INIT VOICE, as a DX7 documents it
const initOp = level => ({
  eg: {rates: [99, 99, 99, 99], levels: [99, 99, 99, 0]},
  scale: {break: 39, left: {depth: 0, curve: '-lin'},
    right: {depth: 0, curve: '-lin'}},
  rateScale: 0, ampSens: 0, velSens: 0, level, fixed: false, coarse: 1,
  fine: 0, detune: 0,
})

same('INIT VOICE', initPreset(), {
  name: 'INIT VOICE',
  pitchEG: {rates: [99, 99, 99, 99], levels: [50, 50, 50, 50]},
  algorithm: 1, feedback: 0, keySync: true,
  lfo: {speed: 35, delay: 0, pmd: 0, amd: 0, sync: true, wave: 'triangle',
    pms: 3},
  transpose: 0,
  ops: [initOp(99), initOp(0), initOp(0), initOp(0), initOp(0), initOp(0)],
})


// ...and its packed bytes, by hand: OP6 first, so OP1's level is the sixth
// operator's byte 14
const bulk = Syx.write([initPreset()])
same('bulk header', [...bulk.subarray(0, BODY)], [0xf0, 0x43, 0, 9, 0x20, 0])
check('bulk length', bulk.length == 4104, bulk.length)
check('bulk ends F7', bulk.at(-1) == 0xf7)
check('bulk checksum',
  !(bulk.subarray(BODY, -1).reduce((a, b) => a + b) & 0x7f))
same('packed OP6', [...bulk.subarray(BODY, BODY + OP)],
  [99, 99, 99, 99, 99, 99, 99, 0, 39, 0, 0, 0, 7 << 3, 0, 0, 1 << 1, 0])
check('packed OP1 level', bulk[BODY + 5 * OP + 14] == 99)
same('packed preset', [...bulk.subarray(BODY + 102, BODY + 118)],
  [99, 99, 99, 99, 50, 50, 50, 50, 0, 1 << 3, 35, 0, 0, 0, 3 << 4 | 1, 24])
same('packed name', String.fromCharCode(...bulk.subarray(BODY + 118,
  BODY + 128)), 'INIT VOICE')

const single = Syx.writePreset(initPreset())
same('single header', [...single.subarray(0, BODY)],
  [0xf0, 0x43, 0, 0, 1, 0x1b])
check('single length', single.length == 163, single.length)


// Every field that shares a byte, set by hand in a bulk dump and read back.
// OP6 and OP1 differ, so the operators' order is checked too.
const b = Syx.write([initPreset()])
const at = BODY
b[at + 11] = 2 << 2 | 1                // OP6 curves: right +exp, left -exp
b[at + 12] = 10 << 3 | 5               // detune +3, rate scaling 5
b[at + 13] = 3 << 5 | 6 << 2 | 2       // junk bits above, velocity 6, AMS 2
b[at + 14] = 120                       // a level past 99
b[at + 15] = 17 << 1 | 1               // coarse 17, fixed
b[at + 5 * OP + 12] = 0                // OP1 detune -7
b[at + 110] = 4                        // algorithm 5
b[at + 111] = 1 << 3 | 6               // key sync, feedback 6
b[at + 116] = 5 << 4 | 4 << 1 | 1      // PMS 5, sine, LFO sync
b[at + 117] = 36                       // transpose +12
b.set([0x41, 0x7f, 0x42, 32, 32, 32, 32, 32, 32, 32], at + 118)  // a DEL

const v = Syx.parse(b).presets[0]
const op6 = v.ops[5]
same('curves', [op6.scale.left.curve, op6.scale.right.curve], ['-exp', '+exp'])
same('detune, rate scaling', [op6.detune, op6.rateScale], [3, 5])
same('velocity, AMS, junk masked', [op6.velSens, op6.ampSens], [6, 2])
check('level clamped', op6.level == 99, op6.level)
same('coarse, fixed', [op6.coarse, op6.fixed], [17, true])
same('OP1 is the last operator', [v.ops[0].detune, v.ops[0].level], [-7, 99])
same('algorithm, feedback, key sync', [v.algorithm, v.feedback, v.keySync],
  [5, 6, true])
same('LFO', [v.lfo.pms, v.lfo.wave, v.lfo.sync], [5, 'sine', true])
check('transpose', v.transpose == 12, v.transpose)
check('name', v.name == 'A B', JSON.stringify(v.name))

b[at + 116] = 7 << 1                   // a wave past S&H
check('wave clamped', Syx.parse(b).presets[0].lfo.wave == 's&h')


// Random presets, through both dumps.  Built by reading random single-preset
// bytes, which the reader clamps, so every field is somewhere in its range.
// Small values as often as large, or the narrow fields clamp to their largest.
let seed = 12345
const rand = n => ((seed = seed * 1103515245 + 12345 >>> 0) >>> 16) % n
const raw  = () => rand([100, 32, 8][rand(3)])

const presets = []
for (let i = 0; i < 32; i++) {
  const bytes = Syx.writePreset(initPreset())
  for (let j = BODY; j < BODY + 145; j++) bytes[j] = raw()
  for (let j = BODY + 145; j < BODY + 155; j++) bytes[j] = 32 + rand(95)
  presets.push(Syx.parse(bytes).presets[0])
}

check('bulk round trip',
  JSON.stringify(Syx.parse(Syx.write(presets)).presets) ==
    JSON.stringify(presets))
check('single round trip',
  presets.every(v => JSON.stringify(Syx.parse(Syx.writePreset(v)).presets[0]) ==
    JSON.stringify(v)))
check('fields vary', [v => v.algorithm, v => v.lfo.wave, v => v.ops[2].velSens,
  v => v.ops[4].scale.right.curve].every(f => 2 < new Set(presets.map(f)).size))

const short = Syx.parse(Syx.write(presets.slice(0, 3))).presets
check('a short bank pads to 32', short.length == 32, short.length)
same('...with INIT VOICE', short[3], initPreset())


// Dumps back to back, and something that is not one
const two = new Uint8Array([...Syx.writePreset(presets[0]),
  ...Syx.writePreset(presets[1])])
same('two dumps in one file', Syx.parse(two).presets.map(v => v.name),
  [presets[0].name, presets[1].name])

let threw = false
try {Syx.parse(new Uint8Array([0xf0, 0x41, 0, 0, 0xf7]))} catch {threw = true}
check('not a DX7 dump throws', threw)

done('syx')
