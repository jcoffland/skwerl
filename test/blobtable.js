// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What a document carries (engine/blobTable.js): its blob table written from
// every reference in it, wherever it is; read back checked, the entries a
// part takes with it, and inline audio made blobs.
//
//   node test/blobtable.js
import {blobRef, hashOf, reach, writeTables, readTable, tableFor, carryOut}
  from '../src/engine/blobTable.js'
import {check, same, done} from './lib/check.js'

const h = c => c.repeat(64)
const A = h('a'), B = h('b'), C = h('c'), D = h('d'), E = h('e')
const info = hash => ({kind: 'sample', name: `${hash[0]}.wav`})

// A project using A on a Sampler, B on a bank, C on a lane's clip, D through
// a compound's element, and E under a sample document a bank holds a copy of
// -- and a reference that is neither
const project = () => ({
  components: {
    s: {type: 'Sampler', data: {src: blobRef(A)}},
    w: {type: 'Wavetable', data: {banks: [{src: blobRef(B)},
      {src: 'disk:wavetable/x.wav'}]}},
    l: {type: 'Lanes', data: {lanes: [{clips: [{src: blobRef(C)}]}]}},
    c: {type: 'Compound', data: {graph: {components: {
      in: {type: 'Sampler', data: {banks: [{src: blobRef(E), regions: []}]}},
      el: {type: 'Pad', state: {p: {data: {src: blobRef(D)}}}},
    }}}},
  },
})


console.log('references')
same('blob:<hash> both ways', hashOf(blobRef(A)), A)
same('...and nothing else is one', [hashOf('disk:sample/a.wav'), hashOf(null),
  hashOf('blob:abc')], [null, null, null])

{
  // Found by walking, not by a list of places: one kept where nothing named,
  // and one an undo patch holds as a bare value
  const doc = {components: {x: {type: 'New', data: {deep: {list: [
    {media: blobRef(A)}]}}}}, undo: [['set', ['data', 'src'], blobRef(B)]],
    frames: [{kind: 'equation', src: 'tanh(x) / 2'}],
    blobs: {[C]: info(C)}, _cache: blobRef(D)}
  same('a reference anywhere is found -- not an equation, the tables, nor ' +
    'bookkeeping', [...reach(doc)].sort(), [A, B])
}

same('every field, compounds, and copies held', [...reach(project())].sort(),
  [A, B, C, D, E])
same('a set`s items', [...reach({items: [{src: blobRef(A)},
  {name: 'x', src: blobRef(B)}]})], [A, B])
same('a component on its own, as a library entry`s version is', [...reach(
  {type: 'compound', data: {graph: {components: {w: {type: 'Wavetable',
    data: {banks: [{src: blobRef(B)}]}}}}}})], [B])


console.log('\nwritten')
{
  const p = writeTables(project(), {blob: info})
  same('one blob table, at the top', Object.keys(p.blobs).sort(),
    [A, B, C, D, E])
  same('...an entry from what it is asked', p.blobs[A], info(A))

  p.blobs[A] = {kind: 'sample', name: 'kept.wav'}
  delete p.components.l
  writeTables(p, {blob: () => {throw new Error('asked')}})
  same('written again: an entry kept as it is, nothing asked',
    p.blobs[A].name, 'kept.wav')
  check('...what is no longer used dropped', !(C in p.blobs))

  let threw = null
  try {writeTables(project())} catch (e) {threw = e.message}
  same('a reference to nothing is refused', threw,
    `Nothing carried for blob:${A}`)
  check('no references, no tables', !('blobs' in writeTables({})))
}


console.log('\nread')
{
  const p = writeTables(project(), {blob: info})
  check('a whole table reads', readTable(p) == p)

  delete p.blobs[E]
  let threw = null
  try {readTable(p)} catch (e) {threw = e.message}
  same('a reference with no entry is refused, in a copy too', threw,
    `Nothing carried for blob:${E}`)
}


console.log('\ncopied out')
{
  const lib  = writeTables(project(), {blob: info})
  const part = {components: {c: structuredClone(lib.components.c)}}
  same('a part takes the entries of what it reaches', Object.keys(
    tableFor(part, hash => lib.blobs[hash])).sort(), [D, E])
}


console.log('\ncarried out')
{
  const put = async (b64, ext, name) => ({hash: b64 == 'QUJD' ? A : B,
    kind: ext == '.wav' ? 'wavetable' : 'sample', name})
  const wt   = await carryOut({items: [{name: 'Growl', wav: 'QUJD'},
    {name: 'Saw', src: blobRef(C)}]}, put)
  same('a wavetable set`s inline .wav, a blob', wt.items[0],
    {name: 'Growl', src: blobRef(A)})
  same('...its entry in the table', wt.blobs[A], {kind: 'wavetable',
    name: 'Growl'})

  const samp = await carryOut({samp: 3, items: [{name: 'Kick',
    audio: {ext: '.flac', data: 'REVG'}}]}, put)
  same('a sample set`s carried audio, a blob', samp.items[0],
    {name: 'Kick', src: blobRef(B)})
  same('...and tables written over it keep it', Object.keys(writeTables(samp)
    .blobs), [B])
}

done('blobtable')
