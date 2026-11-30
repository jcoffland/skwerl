// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// An NES preset's layer, played a frame at a time (docs/NES_Instrument.md):
// the sequences' loop and release points, the registers the effects make --
// against FamiTracker's own numbers -- and the preset document.
//
//   test/build.sh && node test/nesinst.js
import {join}        from 'path'
import {WORK}        from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {SeqState, presetOf, presetsOf, nesFile, blankLayer, layerAt} =
  await import(join(WORK, 'algo/nesInst.js'))
const {LayerState, fxFor, periodOf, vibrato} =
  await import(join(WORK, 'algo/nesFx.js'))


// A sequence played for `frames`, released before frame `at`
function play(seq, frames, at = Infinity) {
  const st  = new SeqState
  const out = []
  seq = {loop: -1, release: -1, ...seq}

  for (let f = 0; f < frames; f++) {
    if (f == at) st.release(seq)
    out.push(st.tick(seq, at <= f))
  }

  return out
}

same('no loop: holds the last step', play({steps: [15, 12, 10]}, 5),
  [15, 12, 10, 10, 10])
same('loop: back to the loop point', play({steps: [1, 2, 3], loop: 1}, 6),
  [1, 2, 3, 2, 3, 2])
same('release, no loop: waits on the release point',
  play({steps: [15, 14, 13, 6, 0], release: 2}, 5), [15, 14, 13, 13, 13])
same('release with a loop before it: loops while held',
  play({steps: [15, 14, 13, 6, 3, 0], loop: 1, release: 2}, 6),
  [15, 14, 13, 14, 13, 14])
// Released, the release point plays once more and the sequence goes on from
// it, as FamiTracker's does
same('released: the release point again, then on to the end',
  play({steps: [15, 14, 13, 6, 3, 0], loop: 1, release: 2}, 9, 4),
  [15, 14, 13, 14, 13, 6, 3, 0, 0])
same('a loop after the release loops the tail',
  play({steps: [9, 8, 4, 2], loop: 2, release: 1}, 8, 3),
  [9, 8, 8, 8, 4, 2, 4, 2])
same('...and so does one on it',
  play({steps: [9, 8, 4, 2], loop: 1, release: 1}, 8, 3),
  [9, 8, 8, 8, 4, 2, 8, 4])


// A layer, `frames` of it from a key on A4, its registers each frame.
// `fields` is the preset's layer over a blank one; `knobs` the face's.
const seq = (steps, more = {}) => ({steps, loop: -1, release: -1, ...more})

function run(fields, frames, {note = 69, from = null, knobs, off,
  vel = 1, preset} = {}) {
  const layer = {...blankLayer(fields.target), ...fields}
  const L = new LayerState
  const out = []
  L.start(layer, note, vel, from, fxFor(layer, knobs, preset))

  for (let f = 0; f < frames; f++) {
    if (f == off) L.release(layer)
    if (L.on && L.done) L.on = false
    out.push({...L.tick(layer, fxFor(layer, knobs, preset), note)})
    if (!L.on) out[f].vol = 0
  }
  return out
}

const A4 = periodOf('pulse', 69)
const col = (rows, k) => rows.map(r => r[k])

check('A4 is $0FD on a pulse', A4 == 0xfd, A4)

{
  same('volume: a step a frame',
    col(run({vol: seq([15, 12, 9, 6])}, 6), 'vol'), [15, 12, 9, 6, 6, 6])
  same('velocity scales it, FamiTracker\'s way',
    col(run({vol: seq([15, 8, 1])}, 3, {vel: 0.5}), 'vol'), [8, 4, 1])
  same('duty steps', col(run({duty: seq([0, 1, 2], {loop: 0})}, 6), 'duty'),
    [0, 1, 2, 0, 1, 2])

  const arp = run({arp: seq([0, 4, 7], {loop: 0, mode: 'absolute'})}, 3)
  same('absolute arp: the period of each note', col(arp, 'period'),
    [69, 73, 76].map(n => periodOf('pulse', n)))

  const fix = run({arp: seq([60, 62], {mode: 'fixed'})}, 4)
  same('fixed arp, then back to the note', col(fix, 'period'),
    [60, 62, 69, 69].map(n => periodOf('pulse', n)))

  same('pitch adds to the period', col(run({pitch: seq([2], {loop: 0})}, 3),
    'period'), [A4 + 2, A4 + 4, A4 + 6])
  same('absolute pitch sets it', col(run({pitch: seq([3, 5], {loop: 0,
    mode: 'absolute'})}, 4), 'period'), [A4 + 3, A4 + 5, A4 + 3, A4 + 5])
  same('hipitch in sixteens', col(run({hipitch: seq([1])}, 2), 'period'),
    [A4 + 16, A4 + 16])
  same('pitch does not build under a running arp',
    col(run({arp: seq([0, 0, 0]), pitch: seq([2], {loop: 0})}, 5), 'period'),
    [A4 + 2, A4 + 2, A4 + 2, A4 + 4, A4 + 6])
}

// The key up: no release point cuts; one plays the tail
{
  const cut = run({vol: seq([15, 10], {loop: 1})}, 4, {off: 2})
  same('no release point: cut on the key up', col(cut, 'on'),
    [true, true, false, false])

  const tail = run({vol: seq([15, 8, 4, 0], {release: 1})}, 7, {off: 2})
  same('a release point: the tail', col(tail, 'vol').slice(0, 6),
    [15, 8, 8, 4, 0, 0])
  same('...and the note over a frame after it', col(tail, 'on'),
    [true, true, true, true, true, false, false])
}

// Effects, by FamiTracker's arithmetic
{
  const fx = (type, x, y) => ({fx: [{type, x, y}]})

  same('0xy arpeggio: root, +x, +y', col(run(fx('arp', 4, 7), 4), 'period'),
    [69, 73, 76, 69].map(n => periodOf('pulse', n)))
  same('...and with no y, root and +x', col(run(fx('arp', 12, 0), 4),
    'period'), [69, 81, 69, 81].map(n => periodOf('pulse', n)))
  same('1xx slide up: x off the period a frame',
    col(run(fx('slide-up', 3), 3), 'period'), [A4 - 3, A4 - 6, A4 - 9])
  same('Pxx fine pitch: 80 is none, 90 sixteen on',
    col(run(fx('fine', 0x90), 1), 'period'), [A4 + 16])
  same('Hxy sweep: x the divider, y the shift, up',
    ['div', 'shift', 'up'].map(k => run(fx('sweep-up', 3, 2), 1)[0][k]),
    [3, 2, true])
  // ...under no duty sequence: one that runs overrides it, as FamiTracker's
  same('Vxx duty', col(run({...fx('duty', 1), duty: seq([])}, 1), 'duty'),
    [1])

  // Depth 15 swings 127 either way (FamiTracker's table: 128 * sin of a
  // quarter turn less a sixteenth), a whole cycle in 64 / speed frames
  const vib = col(run(fx('vibrato', 4, 15), 16), 'period').map(p => p - A4)
  check('4xy vibrato: depth F swings 127 either way',
    Math.max(...vib) == 127 && Math.min(...vib) == -127,
    `${Math.min(...vib)}..${Math.max(...vib)}`)
  check('...a cycle in 64 / speed frames', vib[15] == vibrato(64 & 63, 15) &&
    vib[3] == 127, vib.join(','))

  same('Axy volume slide: y eighths down a frame',
    col(run(fx('vol-slide', 0, 8), 4), 'vol'), [14, 13, 12, 11])
  const trem = col(run(fx('tremolo', 8, 15), 8), 'vol')
  check('7xy tremolo takes volume away', Math.min(...trem) < 15 &&
    Math.max(...trem) == 15, trem.join(','))

  same('Sxx note cut after x frames', col(run(fx('cut', 2), 4), 'on'),
    [true, true, false, false])
  same('Gxx note delay: x frames of nothing first',
    col(run(fx('delay', 2), 4), 'on'), [false, false, true, true])

  const porta = col(run(fx('porta', 20), 6, {from: 64}), 'period')
  const from  = periodOf('pulse', 64)
  check('3xx portamento: from the last note, x a frame, to this one',
    porta[0] == from - 20 && porta[5] == A4, porta.join(','))
}

// How velocity meets the volume: FamiTracker's scale, Capcom's first step
// held under it, or Konami's attenuation -- at least 1, or to 0 with a floor
// of 0
{
  const at = (vol, volume, vel, floor) => col(run({vol: seq(vol)}, vol.length,
    {vel, preset: {volume, floor}}), 'vol')
  const env = [15, 12, 9, 6, 3]
  same('scale: 15 12 9 6 3 at 7/15', at(env, 'scale', 7 / 15),
    [7, 5, 4, 2, 1])
  same('subtract: 8 off, at least 1', at(env, 'subtract', 7 / 15),
    [7, 4, 1, 1, 1])
  same('...or to 0', at(env, 'subtract', 7 / 15, 0), [7, 4, 1, 0, 0])
  same('cap: 12 9 6 3 from 7, its own steps down', at([12, 9, 6, 3], 'cap',
    7 / 15, 0), [7, 4, 1, 0])
  same('...and under the velocity, the envelope as it is', at([6, 3, 0],
    'cap', 7 / 15), [6, 3, 0])

  // The key up at frame 2: the envelope runs on and a step comes off every
  // 2 frames, until there is nothing left of it and the note is over --
  // at a floor of 1 too, where a held envelope would otherwise sound at 1
  // for ever
  const fade = (floor, vel = 1) => col(run({vol: seq([12, 11, 10, 9, 8, 7, 6,
    5])}, 14, {off: 2, vel, preset: {fade: 2, floor, volume: 'subtract'}}),
  'vol')
  same('fade: the envelope on under a step every 2 frames', fade(0),
    [12, 11, 10, 8, 7, 5, 4, 2, 2, 1, 1, 0, 0, 0])
  same('...ended at a floor of 1 too', fade(1), fade(0))
  same('...where a quiet one holds 1 until the envelope is gone',
    fade(1, 10 / 15).slice(6), [1, 1, 1, 1, 1, 0, 0, 0])

  // Only the volume fades: a duty with a release point releases
  const duty = col(run({vol: seq([9]), duty: seq([2, 2, 0], {loop: 0,
    release: 2})}, 5, {off: 2, preset: {fade: 4}}), 'duty')
  same('...the duty released all the same', duty, [2, 2, 0, 0, 0])
}


// The face knobs, over the preset's effects
{
  const k = knobs => col(run({}, 16, {knobs}), 'period').map(p => p - A4)
  // At speed 6 the phase steps past the peak itself
  const vib = k({vibrato: 15})
  check('vibrato knob: a vibrato where the preset has none',
    120 < Math.max(...vib) && Math.min(...vib) < -120, vib.join(','))
  const glide = col(run({}, 3, {from: 64, knobs: {glide: 10}}), 'period')
  check('glide knob: portamento at its speed',
    glide[0] == periodOf('pulse', 64) - 10, glide.join(','))
  check('bend knob: a semitone up at 1',
    run({}, 1, {knobs: {bend: 1}})[0].period == periodOf('pulse', 70))
}

// Noise counts FamiTracker's notes: rate (n & 15) ^ 15
{
  const n = run({target: 'noise', arp: seq([59 + 12], {mode: 'fixed'})}, 1)
  same('noise: FamiTracker\'s 59 is rate 4', n[0].rate, ((59 & 15) ^ 15))
  same('...and its duty is the mode', run({target: 'noise',
    duty: seq([1])}, 1)[0].mode, 1)
}

// The document
{
  const v1 = presetOf({name: 'Old', vol: {steps: [15, 9]}, duty: {steps: [1]}})
  same('a version 1 file is one pulse layer', [v1.name, v1.layers.length,
    v1.layers[0].target, v1.layers[0].vol.steps], ['Old', 1, 'pulse', [15, 9]])

  const odd = presetOf({layers: [
    {target: 'pulse'}, {target: 'pulse'}, {target: 'pulse'},
    {target: 'noise', fx: [{type: 'vibrato', x: 4, y: 4},
      {type: 'tremolo', x: 99, y: 3}, {type: 'tremolo', x: 1, y: 1}]},
  ]})
  same('two pulses at most, effects only where they apply, each once',
    [odd.layers.map(l => l.target), odd.layers[2].fx],
    [['pulse', 'pulse', 'noise'], [{type: 'tremolo', x: 15, y: 3}]])

  const kick = {name: 'Kick', group: 'Drums', layers: [
    {...blankLayer('triangle'), fx: [{type: 'slide-down', x: 40}]},
    {...blankLayer('noise'), vol: seq([15, 8, 0])}]}
  same('a file reads back as written', presetsOf(JSON.parse(nesFile(kick))),
    [presetOf(kick)])

  const mixed = presetOf({group: 'Drums', layers: [{target: 'noise'},
    {target: 'pulse', off: true}, {target: 'pulse'}, {target: 'dmc'}]})
  same('layers in the chip\'s order, one switched off kept so, no group',
    [mixed.layers.map(l => l.target + (l.off ? ' off' : '')), 'group' in mixed],
    [['pulse off', 'pulse', 'noise', 'dmc'], false])
  same('...a channel\'s layer, the 2nd pulse pulse 2, none for the triangle',
    [0, 1, 2, 3, 4].map(c => layerAt(mixed.layers, c)), [0, 1, -1, 2, 3])

  const [konami] = presetsOf(JSON.parse(nesFile({name: 'K',
    volume: 'subtract', fade: 4, layers: [blankLayer('pulse')]})))
  same('...a volume mode and a fade kept; FamiTracker\'s own said by nothing',
    [konami.volume, konami.fade, 'volume' in presetOf({volume: 'scale'}),
      'fade' in presetOf({fade: 0})], ['subtract', 4, false, false])

  const lead = {name: null, layers: [blankLayer('pulse')]}
  const two  = presetsOf(JSON.parse(nesFile([kick, lead])), 'Mine')
  same('...a file of banks too, an unnamed one numbered after the file',
    [two.length, two[0], two[1].name], [2, presetOf(kick), 'Mine 2'])
  same('...and one preset, the file\'s name', presetsOf(
    JSON.parse(nesFile(lead)), 'Mine').map(p => p.name), ['Mine'])
}


done('nesinst')
