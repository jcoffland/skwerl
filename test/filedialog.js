// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The one file dialog: where it opens, what it writes, and what it can turn
// audio into (see docs/File_Access.md).
//
// Four things worth holding still.  A PLACE has to prefer the library you write
// to over the shipped one, or every Open in the app lands in built-in media
// again.  Remembering has to be per place, or a distortion browse and a plain
// wavetable browse drag each other around.  A kind set has to keep its EMPTY
// branches, since a save needs a folder with nothing in it yet to land in.  And
// a transcode has to come out sample for sample, because a lossless one that
// quietly is not is the sort of thing nobody notices until the audio is gone.
//
// A wav needs no encoder, so it runs in Node; the compressed formats are
// WebCodecs and are not (see test/export.js).
//
//   node test/filedialog.js
import WaveFile from '../src/algo/WaveFile.js'
import {check, done, same} from './lib/check.js'

// mediaPlaces reads localStorage as it loads, so it has to exist first
const store = new Map()
globalThis.localStorage = {
  getItem: k => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
}

const {placeOf, recall, recallKind, remember, PLACES} =
  await import('../src/engine/mediaPlaces.js')
const {saveFormats, formatOf, withExt} =
  await import('../src/engine/mediaFormats.js')
const {kindRows} = await import('../src/engine/mediaTree.js')
const {KINDS}    = await import('../src/engine/MediaRegistry.js')
const registry   = (await import('../src/engine/MediaRegistry.js')).default
const {transcode} = await import('../src/engine/mediaTranscode.js')
const {blobSink}  = await import('../src/engine/sink.js')
const {savableFor, saveMediaTo} = await import('../src/engine/mediaSave.js')


// --- Places -----------------------------------------------------------------
console.log('a place is a purpose')
{
  const dist = placeOf('distortion')
  const bare = placeOf(null, 'curve')
  const all  = placeOf(null)

  same('a named place carries its folder', [dist.kinds, dist.dir],
    [['wavetable'], 'distortion'])
  check('...which is one that ships', PLACES.distortion.dir == 'distortion')
  same('a bare kind is a place of its own', [bare.kinds, bare.dir],
    [['curve'], ''])
  check('...and no place at all is the whole library',
    5 < all.kinds.length, `${all.kinds.length} kinds`)

  // The strip is drawn only where there is a choice, so this is what decides it
  check('one kind offers no choice', dist.kinds.length == 1)
  check('...a Sampler takes two', placeOf('sample').kinds.length == 2)
}


console.log('\nwhere you were, per place')
{
  const dist = placeOf('distortion')
  const wt   = placeOf('wavetable')

  remember(wt, {source: 'user', kind: 'wavetable', path: 'mine'}, {a: true})

  check('a place remembers its own', recall(wt)?.at.path == 'mine')
  check('...and the folders it had open', !!recall(wt)?.open.a)
  check('another place is not dragged along', !recall(dist))

  // ...but a place used for the first time has the kind to go on
  check('a new place falls back to the kind',
    recallKind(dist)?.at.path == 'mine')

  remember(dist, {source: 'user', kind: 'wavetable', path: 'distortion'}, {})

  check('and once it has its own, it keeps it',
    recall(dist)?.at.path == 'distortion')
  check('...without moving the other one', recall(wt).at.path == 'mine')
}


// --- The tree ---------------------------------------------------------------
console.log('\na place narrows the tree')
{
  const items = [
    {source: 'user', kind: 'wavetable', path: 'a.skwerl-wt'},
    {source: 'user', kind: 'curve',     path: 'b.skwerl-curve'},
    {source: 'user', kind: 'midi',      path: 'c.mid'},
  ]
  const rows = f => kindRows(items, 'user',
    {filter: f, isOpen: () => false, dirsOnly: true})
    .filter(r => r.type == 'kind').map(r => r.kind)

  // KINDS order IS the display order, in the tree, the gallery and the icon
  // strip alike (Joseph, 2026-09-13) -- so it is checked here rather than left
  // to whatever an object literal happens to be written in
  const order = Object.keys(KINDS)

  same('the order starts with what holds the rest', order.slice(0, 4),
    ['project', 'library', 'sample', 'midi'])
  same('...and ends with what the recorder leaves', order.slice(-1),
    ['recording'])

  // Which kinds a source has is the SOURCE's answer, asked in one place: there
  // is no shipped EQ setting and no shipped recording, and a third source will
  // have a list of its own (see MediaLibrary.carries)
  check('the shipped set carries what ships',
    registry.carries('disk', 'wavetable') && !registry.carries('disk', 'eq') &&
    !registry.carries('disk', 'recording'))
  check('...and your own library carries everything',
    Object.keys(KINDS).every(k => registry.carries('user', k)))
  check('...a kind nothing has is nobody\'s',
    !registry.carries('user', 'nonesuch'))

  same('every kind with something in it', rows({}),
    ['midi', 'wavetable', 'curve'])
  check('...in the order they are declared in',
    rows({}).every((k, i, a) => !i || order.indexOf(a[i - 1]) < order.indexOf(k)))
  same('a place shows only its own', rows({kinds: ['wavetable', 'curve']}),
    ['wavetable', 'curve'])
  same('...narrowed further by the strip',
    rows({kinds: ['wavetable', 'curve'], kind: 'curve'}), ['curve'])

  // An empty kind is noise -- unless it is one being asked for.  Saving into a
  // kind with nothing in it yet needs the branch to exist to be saved into.
  same('an empty kind is dropped', rows({kinds: ['eq']}).length ? ['eq'] : [],
    ['eq'])
  same('...but only where a place asks for it', rows({}).includes('eq')
    ? ['eq'] : [], [])
}


// --- Formats ----------------------------------------------------------------
console.log('\nwhat a kind can be written as')
{
  const wt  = await saveFormats('wavetable')
  const eq  = await saveFormats('eq')

  check('a wavetable has two forms', wt.length == 2)
  check('...the document first', wt[0].ext == '.skwerl-wt')
  check('...and the lossy one second', wt[1].ext == '.wav')
  check('a kind with one form offers one', eq.length == 1, eq[0].ext)

  check('an item is offered as what it already is',
    formatOf(wt, 'Growl 01.wav').id == 'wav')
  check('...whatever the case of it', formatOf(wt, 'Growl.WAV').id == 'wav')
  check('...falling back to the first', formatOf(wt, 'Growl').id == 'wt')

  // The extension is REPLACED, not appended: "Growl.wav" saved as a document
  // is "Growl.skwerl-wt" and not "Growl.wav.skwerl-wt"
  same('a name takes the type it is saved as',
    [withExt('Growl', wt[0], wt), withExt('Growl.wav', wt[0], wt),
      withExt('Growl.skwerl-wt', wt[1], wt)],
    ['Growl.skwerl-wt', 'Growl.skwerl-wt', 'Growl.wav'])
  check('...and a typed name is trimmed', withExt('  Growl  ', wt[1], wt) ==
    'Growl.wav')
}


// --- Saving -----------------------------------------------------------------
console.log('\nwhat a type writes')
{
  // The one kind with two forms, and the only thing the Type dropdown picks
  // between.  Its `.wav` used to be an Export button writing into the library.
  check('a document saves as itself', savableFor('WaveDoc', 'wt').ext ==
    '.skwerl-wt')
  check('...and as a Serum table', savableFor('WaveDoc', 'wav').ext == '.wav')
  check('a type with one form ignores the id',
    savableFor('Curve', 'anything').kind == 'curve')
  check('...and an unknown type writes nothing',
    !savableFor('NotAThing', 'wt'))

  // The path comes back with its extension already on it: the dialog put it
  // there, from the same Type the form is picked by.  Nothing may re-derive it.
  const wrote = []
  registry.write = async (kind, path, data, meta, source) => {
    wrote.push({kind, path, source, text: String(data).slice(0, 40)})
    return path
  }

  const uri = await saveMediaTo({type: 'Curve', data: {points: [{x: 0, y: 1}]}},
    {source: 'user', kind: 'curve', path: 'shapes/Rise.skwerl-curve'})

  check('a save lands where the dialog chose',
    uri == 'user:curve/shapes/Rise.skwerl-curve', uri)
  check('...in the folder it named', wrote[0]?.path == 'shapes/Rise.skwerl-curve')
  check('...and in the source it named', wrote[0]?.source == 'user')
  check('...with the component\'s own data in it',
    wrote[0]?.text.includes('points'), wrote[0]?.text)
}


// --- Moving -----------------------------------------------------------------
// A move can land on something, and both the things that do one -- a rename and
// a drag onto a folder -- go through here.  The store REFUSES to move onto an
// occupied path, so getting this wrong is not a silent overwrite; it is a move
// that fails.  Getting it wrong the other way IS a silent overwrite.
console.log('\na move that lands on something')
{
  const held = new Map([['a/one.wav', 1], ['b/one.wav', 2]])
  const gone = []

  registry.store = () => ({
    writable: true,
    get:    async (kind, path) => held.has(path) ? {path} : undefined,
    remove: async (kind, path) => {gone.push(path); held.delete(path)},
    move:   async (kind, path, dest) => {
      if (held.has(dest)) throw new Error(`Already here: ${dest}`)
      held.set(dest, held.get(path))
      held.delete(path)
    },
  })

  // Somewhere empty: nothing to ask about
  let asked = 0
  registry.confirm = async () => {asked++; return true}

  await registry.move('user:sample/a/one.wav', 'c/one.wav')
  check('a clear path is not asked about', !asked)
  check('...and the item is there', held.has('c/one.wav') && !held.has('a/one.wav'))

  // Onto something, declined
  registry.confirm = async () => {asked++; return false}
  const no = await registry.move('user:sample/c/one.wav', 'b/one.wav')

  check('landing on something asks', asked == 1)
  check('...declining moves nothing', no === null && held.has('c/one.wav'))
  check('...and leaves what was there', held.get('b/one.wav') == 2)

  // Onto something, accepted
  registry.confirm = async () => {asked++; return true}
  const yes = await registry.move('user:sample/c/one.wav', 'b/one.wav')

  check('accepting moves it', yes == 'user:sample/b/one.wav', yes)
  check('...over what was there', held.get('b/one.wav') == 1)
  check('...which was dropped first, not left', gone.includes('b/one.wav'))
  check('...and the source is gone', !held.has('c/one.wav'))

  // A move onto itself is not an overwrite of itself
  const was  = asked
  const same = await registry.move('user:sample/b/one.wav', 'b/one.wav')

  check('a move that goes nowhere asks nothing', asked == was && !!same,
    `${asked - was} asks`)

  registry.confirm = null
}


// --- Renaming a folder ------------------------------------------------------
// A folder is a PREFIX, not a thing, so renaming one re-keys everything under
// it -- nested folders and the marker that makes an empty one exist included.
// Getting the prefix wrong moves the wrong files; getting the marker wrong
// leaves a folder that cannot be found again.
console.log('\nrenaming a folder')
{
  const start = () => new Map([
    ['old/.dir', 1], ['old/a.skwerl', 2], ['old/deep/.dir', 3],
    ['old/deep/b.skwerl', 4], ['older/keep.skwerl', 5], ['new/a.skwerl', 6],
  ])
  let held = start()
  const gone = []

  registry.store = () => ({
    writable: true,
    all:    async () => [...held.keys()].map(path => ({path})),
    get:    async (kind, path) => held.has(path) ? {path} : undefined,
    remove: async (kind, path) => {gone.push(path); held.delete(path)},
    move:   async (kind, path, dest) => {
      if (held.has(dest)) throw new Error(`Already here: ${dest}`)
      held.set(dest, held.get(path))
      held.delete(path)
    },
  })

  // Somewhere clear
  let n = await registry.moveDir('project', 'old', 'fresh', 'user')

  check('everything under it moved', n == 4, `${n} items`)
  check('...the marker with it', held.has('fresh/.dir'))
  check('...and a nested folder whole',
    held.has('fresh/deep/.dir') && held.has('fresh/deep/b.skwerl'))
  check('...leaving nothing behind',
    ![...held.keys()].some(p => p.startsWith('old/')))

  // A name that merely starts the same is not under it
  check('a sibling with a shared prefix is untouched',
    held.has('older/keep.skwerl'))

  // Onto a folder holding the same name, declined
  held = start()
  let asked = null
  n = await registry.moveDir('project', 'old', 'new', 'user',
    t => {asked = t; return false})

  check('a collision asks once, with every path', asked?.length == 1 &&
    asked[0] == 'new/a.skwerl', JSON.stringify(asked))
  check('...declining moves nothing at all', n === null &&
    held.has('old/a.skwerl') && held.has('old/deep/b.skwerl'))
  check('...and leaves what was there', held.get('new/a.skwerl') == 6)

  // ...and accepted
  held = start()
  gone.length = 0
  n = await registry.moveDir('project', 'old', 'new', 'user', () => true)

  check('accepting moves the lot', n == 4, `${n} items`)
  check('...over what clashed', held.get('new/a.skwerl') == 2)
  check('...which was dropped first', gone.includes('new/a.skwerl'))
  check('...and the rest came too', held.has('new/deep/b.skwerl'))

  // No answer offered is not a silent overwrite
  held = start()
  n = await registry.moveDir('project', 'old', 'new', 'user')
  check('with nobody to ask, a collision refuses', n === null &&
    held.get('new/a.skwerl') == 6)

  // An empty folder is one with only its marker; a missing one has nothing
  held = start()
  check('a folder that is not there moves nothing',
    await registry.moveDir('project', 'nope', 'new', 'user') === 0)
}


// --- Transcoding ------------------------------------------------------------
console.log('\naudio out in another format')
{
  const RATE = 48000
  const LEN  = 5000

  // Two channels that cannot be confused for each other, so a swap shows
  const want = [new Float32Array(LEN), new Float32Array(LEN)]
  for (let i = 0; i < LEN; i++) {
    want[0][i] = Math.sin(i * 0.01)
    want[1][i] = Math.sin(i * 0.003) * 0.5
  }

  const wav = WaveFile.write(want, RATE)

  // The store this reads through, which is the whole of what a source is to it
  registry.store = () => ({
    load: async () => wav,
    get:  async () => ({size: wav.byteLength, mtime: 0}),
    writable: true,
  })

  const sink = blobSink('audio/wav')
  let seen   = 0

  await transcode('user:sample/t.wav', 'wav', sink,
    {onProgress: f => {seen = f}})

  const out = WaveFile.parse(await sink.blob.arrayBuffer())

  check('it came back as a wav', out.rate == RATE, `${out.rate}Hz`)
  check('...the same length', out.channels[0].length == LEN,
    out.channels[0].length)
  check('...in as many channels', out.channels.length == 2)
  check('...and it reported the end', 0.99 < seen, seen.toFixed(3))

  // Sample for sample, within the two int16 round trips a wav costs -- one
  // writing the source, one writing the output.  A block dropped, doubled or
  // handed over in the wrong order is nowhere near this small.
  let worst = 0
  for (let c = 0; c < 2; c++)
    for (let i = 0; i < LEN; i++)
      worst = Math.max(worst, Math.abs(out.channels[c][i] - want[c][i]))

  check('every sample survived', worst < 1e-4, worst.toExponential(2))

  // Nothing is held: the blocks come off the container in order and go into
  // the encoder, so what the sink saw is the audio and not a copy of it
  check('and it streamed rather than assembling', 1 < sink.parts.length,
    `${sink.parts.length} pieces`)
}


done('filedialog')
