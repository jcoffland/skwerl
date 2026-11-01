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
// One document is written as the plain document it always was
const plain = JSON.parse(wavetableFile([{name: 'X', frames: doc.frames}]))
check('one document: the plain document', plain.wt == 1 && !plain.items &&
  plain.frames.length == 2)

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
check('...and goes out as it came in', JSON.parse(set).items[1].wav ==
  bytesToBase64(new Uint8Array(buf(wavBytes))))

const unnamed = itemsOf('s/Kit.skwerl-wt',
  bytes(JSON.stringify({wt: 2, items: [{frames: doc.frames}, {src: 'x'}]})))
same('an item with no name is named for the file', unnamed.map(it => it.name),
  ['Kit 1', 'Kit 2'])

// Samples: one document plain, carrying its audio or not; a set otherwise
const audio = {ext: '.wav', data: 'UklGRg=='}
same('one sample document: plain', sampsFile([samp]), samp)
const own = sampsFile([{...samp, audio}])
check('...carrying its audio, still plain', own.samp == 2 && own.audio ==
  audio && own.src === null)
same('...and read back with it', sampsOf(JSON.stringify(own))[0].audio, audio)

const sset = sampsFile([samp, {name: 'Kick', src: 'disk:sample/k.wav'},
  {name: 'Hat', audio}])
check('several: a set', sset.samp == 3 && sset.items.length == 3)
same('...read back as written', sampsOf(JSON.stringify(sset)).map(it =>
  [it.name, it.src ?? null, !!it.audio, !!it.regions]),
[['X', 'disk:sample/x.wav', false, true], ['Kick', 'disk:sample/k.wav', false,
  false], ['Hat', null, true, false]])

done('tablefile')
