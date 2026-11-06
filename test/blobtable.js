// What a document carries (engine/blobTable.js): blob and doc tables written
// from the named fields and through the copies carried, read back checked,
// copied out under new ids, and inline audio made blobs.
//
//   node test/blobtable.js
import {blobRef, docRef, hashOf, docOf, reach, writeTables, readTable, reid,
  carryOut} from '../src/engine/blobTable.js'
import {check, same, done} from './lib/check.js'

const h = c => c.repeat(64)
const A = h('a'), B = h('b'), C = h('c'), D = h('d'), E = h('e')
const info = hash => ({kind: 'sample', name: `${hash[0]}.wav`})

// A sample document carried, over E
const SD = {kind: 'sample', name: 'Kit.skwerl-samp', doc: {samp: 2,
  src: blobRef(E)}}

// A project using A on a Sampler, B on a bank, C on a lane's clip, D through
// a compound's element, and E through the sample document a bank carries --
// and a reference that is neither
const project = () => ({
  components: {
    s: {type: 'Sampler', data: {src: blobRef(A)}},
    w: {type: 'Wavetable', data: {banks: [{src: blobRef(B)},
      {src: 'disk:wavetable/x.wav'}]}},
    l: {type: 'Lanes', data: {lanes: [{clips: [{src: blobRef(C)}]}]}},
    c: {type: 'Compound', data: {graph: {components: {
      in: {type: 'Sampler', data: {banks: [{src: docRef('sample', 'sd')}]}},
      el: {type: 'Pad', state: {p: {data: {src: blobRef(D)}}}},
    }}}},
  },
})
const carried = id => id == 'sd' ? SD : null


console.log('references')
same('blob:<hash> and doc:<kind>/<id> both ways', [hashOf(blobRef(A)),
  docOf(docRef('sample', 'x'))], [A, 'x'])
same('...and nothing else is one', [hashOf('disk:sample/a.wav'), docOf(null),
  docOf('doc:sample/x/y')], [null, null, null])

const r = reach(project(), carried)
same('every named field, compounds, and through what is carried',
  [[...r.blobs].sort(), [...r.docs]], [[A, B, C, D, E], ['sd']])
same('a set`s items', [...reach({items: [{src: blobRef(A)},
  {name: 'x', src: blobRef(B)}]}).blobs], [A, B])
same('a lanes file`s clips', [...reach({lanes: [{clips: [{src:
  blobRef(D)}]}]}).blobs], [D])
same('a component on its own, as a library entry`s version is', [...reach(
  {type: 'compound', data: {graph: {components: {w: {type: 'Wavetable',
    data: {banks: [{src: blobRef(B)}]}}}}}}).blobs], [B])


console.log('\nwritten')
{
  const p = writeTables(project(), {blob: info, doc: carried})
  same('one blob table, at the top', Object.keys(p.blobs).sort(),
    [A, B, C, D, E])
  same('...an entry from what it is asked', p.blobs[A], info(A))
  same('...and the documents it carries', p.docs, {sd: SD})

  p.blobs[A] = {kind: 'sample', name: 'kept.wav'}
  delete p.components.l
  writeTables(p, {blob: () => {throw new Error('asked')}})
  same('written again: an entry kept as it is, nothing asked',
    p.blobs[A].name, 'kept.wav')
  check('...what is no longer used dropped', !(C in p.blobs))
  same('...and a carried copy read from its own table', p.docs.sd, SD)

  const edited = {...SD, doc: {samp: 2, src: blobRef(A)}}
  writeTables(p, {doc: id => id == 'sd' ? edited : null})
  check('a copy edited is written as it is now, and what it reaches',
    p.docs.sd == edited && !(E in p.blobs))

  let threw = null
  try {writeTables(project())} catch (e) {threw = e.message}
  same('a reference to nothing is refused', threw,
    `Nothing carried for blob:${A}`)
  check('no references, no tables', !('blobs' in writeTables({})))
}


console.log('\nread')
{
  const p = writeTables(project(), {blob: info, doc: carried})
  check('whole tables read', readTable(p) == p)

  delete p.blobs[E]
  let threw = null
  try {readTable(p)} catch (e) {threw = e.message}
  same('a reference with no entry is refused, through a copy too', threw,
    `Nothing carried for blob:${E}`)
}


console.log('\ncopied out')
{
  const lib  = writeTables(project(), {blob: info, doc: carried})
  const part = {components: {c: structuredClone(lib.components.c)}}
  const out  = reid(part, {blob: hash => lib.blobs[hash],
    doc: id => lib.docs[id]}, () => 'new')

  same('a copy`s documents under new ids', Object.keys(out.docs), ['new'])
  same('...its references rewritten', part.components.c.data.graph
    .components.in.data.banks[0].src, docRef('sample', 'new'))
  same('...and the blobs it reaches, through them', Object.keys(out.blobs)
    .sort(), [D, E])
  same('...the original untouched', lib.components.c.data.graph.components
    .in.data.banks[0].src, docRef('sample', 'sd'))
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
