// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The one reader of a wavetable file, either format, and of a sample document
// (engine/wavetableFile.js, engine/sampleFile.js; docs/Banks_Dialog.md): what
// an item is, and what each user takes of one.
//
//   test/build.sh && node test/tablefile.js
import {join}        from 'path'
import {WORK}        from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {wavetableOf, itemsOf, tableDoc, tableSamples, wavetableFile} =
  await import(join(WORK, 'engine/wavetableFile.js'))
const {wavFromDoc}  = await import(join(WORK, 'engine/wtWave.js'))
const {RAW_SIZE}    = await import(join(WORK, 'engine/frameDoc.js'))
const {sampsOf, sampsFile} = await import(join(WORK, 'engine/sampleFile.js'))
const {bytesToBase64} = await import(join(WORK, 'algo/util.js'))
const {sampFile, blankSamp} = await import(join(WORK, 'engine/sampleDoc.js'))
const {default: WaveTable}  = await import(join(WORK, 'algo/WaveTable.js'))

const bytes = s => new TextEncoder().encode(s).buffer
const buf   = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)


// A frame document: its frames as written, named for its file
const doc = {wt: 1, frames: [{kind: 'harm', amps: [0, 1]}, {kind: 'harm'}]}
const [d] = wavetableOf('a/Saw Stack.skwerl-wt', bytes(JSON.stringify(doc)))
same('a document: one item, its frames', [d.name, d.frames], ['Saw Stack',
  doc.frames])
check('...a document of it, through the gate', tableDoc(d).frames.length == 2)
check('...rendered at the raw size', tableSamples(d).size == RAW_SIZE &&
  tableSamples(d).data.length == 2 * RAW_SIZE)

// A .wav table: its samples and the frame size it says
const [w] = wavetableOf('b/Three.wav', buf(wavFromDoc(doc, 512)))
same('a .wav: its frame size', [w.name, w.size, w.data.length],
  ['Three', 512, 1024])
check('...a document of raw frames', tableDoc(w).frames.every(f =>
  f.kind == 'raw'))
check('...as samples, as they are', tableSamples(w).data === w.data)

// A size a table cannot index is resampled for the oscillator, and kept for
// the editors
const odd = Float32Array.from({length: 600 * 3}, (_, i) => Math.sin(i / 50))
const [o] = wavetableOf('c.wav', buf(WaveTable.framesToWav(odd, 600)))
check('600 a frame: kept in the item', o.size == 600)
check('...resampled to play', tableSamples(o).size == 2048 &&
  tableSamples(o).data.length == 3 * 2048)

// A sample document
const samp = sampFile(blankSamp('disk:sample/x.wav', 'X', 2))
const [s] = sampsOf(JSON.stringify(samp))
same('a sample document: one, as written', sampFile(s), samp)
let threw = false
try {sampsOf('{"samp": 2}')} catch (e) {threw = true}
check('...and not one refused', threw)



// --- Sets -------------------------------------------------------------------
// A set however many there are, one included (see engine/setFile.js) -- and a
// plain document written before that still reads as one
const one = JSON.parse(wavetableFile([{name: 'X', frames: doc.frames}]))
check('one document: a set of one', one.wt == 3 && one.items.length == 1 &&
  one.items[0].frames.length == 2)
same('...and an old plain one reads as its item', itemsOf('s/Old.skwerl-wt',
  bytes(JSON.stringify({wt: 1, frames: doc.frames}))).map(it => it.name),
  ['Old'])

// Anything else is a set: a document, a .wav's own bytes, a reference
const wavBytes = wavFromDoc(doc, 512)
const set = wavetableFile([{name: 'Doc', frames: doc.frames},
  {name: 'Carried', wav: buf(wavBytes)},
  {name: 'Ref', src: 'disk:wavetable/a.skwerl-wt', item: 2}])
const raw = itemsOf('s/Set.skwerl-wt', bytes(set))
same('a set: its items as written', raw.map(it => [it.name, !!it.frames,
  typeof it.wav, it.src ?? null, it.item ?? 0]),
[['Doc', true, 'undefined', null, 0], ['Carried', false, 'string', null, 0],
  ['Ref', false, 'undefined', 'disk:wavetable/a.skwerl-wt', 2]])

const [, carried] = wavetableOf('s/Set.skwerl-wt', bytes(set))
check('a carried .wav reads as the file would', carried.size == 512 &&
  carried.data.length == 1024 &&
  carried.data.every((v, i) => v == w.data[i]))
same('...and goes out as audio, as a sample set carries it',
  JSON.parse(set).items[1].audio, {ext: '.wav',
    data: bytesToBase64(new Uint8Array(buf(wavBytes)))})

const unnamed = itemsOf('s/Kit.skwerl-wt',
  bytes(JSON.stringify({wt: 2, items: [{frames: doc.frames}, {src: 'x'}]})))
same('an item with no name is named for the file', unnamed.map(it => it.name),
  ['Kit 1', 'Kit 2'])

// Samples: a set however many there are, a document carrying its audio or not
const audio = {ext: '.wav', data: 'UklGRg=='}
const {samp: _, ...item} = samp
same('one sample document: a set of one', sampsFile([samp]),
  {samp: 4, items: [item]})
const own = sampsFile([{...samp, audio}])
same('...carrying its audio', own.items[0],
  {...item, src: null, audio})
same('...and read back with it', sampsOf(own)[0].audio, audio)

const sset = sampsFile([samp, {name: 'Kick', src: 'disk:sample/k.skwerl-samp',
  item: 2}, {name: 'Hat', audio}])
check('several: a set', sset.items.length == 3)
same('...read back as written, a reference into another set by its item',
  sampsOf(sset).map(it => [it.name, it.src ?? null, it.item ?? 0, !!it.audio,
    !!it.regions]),
[['X', 'disk:sample/x.wav', 0, false, true], ['Kick',
  'disk:sample/k.skwerl-samp', 2, false, false], ['Hat', null, 0, true, false]])

done('tablefile')
