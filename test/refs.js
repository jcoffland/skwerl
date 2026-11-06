// References: what a loaded file's paths become (upgrade.fixRefs, the document
// readers), what a project holds once it is carried -- audio by hash, a
// document a copy of its own -- what an export takes with it, and a library
// entry placed as a copy (see engine/carry.js, engine/mediaCarry.js,
// engine/Libraries.js, docs/Storage.md).
//
//   node test/refs.js       (regenerate test/.work first: test/build.sh)
import 'fake-indexeddb/auto'
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const at = path => import(join(WORK, path))
const {default: registry, parse, format} = await at('engine/MediaRegistry.js')
const {default: user}       = await at('engine/LibraryStore.js')
const {upgradeConfig}       = await at('engine/upgrade.js')
const {fixRefs}             = await at('engine/mediaRefs.js')
const {default: libraries, expandRefs, upgradable, upgradeCommands} =
  await at('engine/Libraries.js')
const {blobsOf, installBlobs} = await at('engine/mediaCarry.js')
const {carry, carryIn}      = await at('engine/carry.js')
const {blobRef, hashOf, docOf, writeTables} = await at('engine/blobTable.js')
const {blobs: carriedBlobs, docs: carriedDocs} = await at('engine/Carried.js')
const {hashOf: blobHash}    = await at('engine/blobHash.js')
const {packProject, unpackProject, unpackLibrary} =
  await at('engine/projectFile.js')
const {sampsOf}             = await at('engine/sampleFile.js')
const {partsToTakes}        = await at('engine/projectParts.js')

await registry.ready()
await user.put('sample', 'drums/kick.wav', new Blob(['RIFFkick']))
await user.put('sample', 'drums/snare.wav', new Blob(['RIFFsnare']))
// As bytes, as a document imported from disk is
await user.put('sample', 'loop.skwerl-samp', new Blob([
  JSON.stringify({samp: 2, src: 'user:sample/drums/snare.wav', regions: []})]))

const kick  = format('user', 'sample', 'drums/kick.wav')
const snare = format('user', 'sample', 'drums/snare.wav')
const loop  = format('user', 'sample', 'loop.skwerl-samp')


console.log('on load')
{
  const config = {type: 'Thing', data: {src: 'user:sample/drums/kick.wav',
    banks: [{src: 'user:sample/drums/snare.wav'}, {src: 'disk:sample/x.wav'}],
    lanes: [{clips: [{src: 'user:sample/drums/kick.wav'}]}]},
    state: {wave: {data: {src: 'user:sample/nowhere.wav'}}}}
  fixRefs(config)

  same('a path to one of the user`s own becomes its id', config.data.src, kick)
  check('...in a bank, a clip', config.data.banks[0].src == snare &&
    config.data.lanes[0].clips[0].src == kick)
  same('a shipped one is left as it is', config.data.banks[1].src,
    'disk:sample/x.wav')
  same('...and one this library has nothing at',
    config.state.wave.data.src, 'user:sample/nowhere.wav')

  const sampler = upgradeConfig({type: 'Sampler', inputs: {}, outputs: {},
    data: {src: 'user:sample/drums/kick.wav'}})
  same('a loaded Sampler holds the id', sampler.data.banks[0].src, kick)

  same('a sample document`s file is read as its id',
    sampsOf(JSON.stringify({samp: 2, src: 'user:sample/drums/snare.wav',
      regions: []}))[0].src, snare)

  await registry.move(kick, 'kit/kick.wav')
  same('moved, the id reads back where it is now', parse(kick).path,
    'kit/kick.wav')
  same('...and what it holds', await (await registry.raw(kick)).text(),
    'RIFFkick')
}


console.log('\ncarried')
{
  const project = {components: {
    s:   {type: 'Sampler', data: {src: kick}},
    box: {type: 'compound', data: {graph: {components: {
      inner: {type: 'Sampler', data: {banks: [{src: loop}]}}}}}},
  }}
  await carryIn(project)
  const doc = project.components.box.data.graph.components.inner.data
    .banks[0].src

  check('audio is carried by its hash', hashOf(project.components.s.data.src)
    == await blobHash(new Blob(['RIFFkick'])), project.components.s.data.src)
  check('...a document as a copy of its own', !!docOf(doc), doc)
  same('...reading as the copy, what it refers to carried too', JSON.parse(
    await registry.text(doc)).src, blobRef(await blobHash(
      new Blob(['RIFFsnare']))))
  same('...from the entry it was copied from', carriedDocs.entry(docOf(doc))
    .from.id, parse(loop).id)

  writeTables(project, {blob: h => carriedBlobs.info.get(h),
    doc: id => carriedDocs.entry(id)})
  same('saved, the tables list it all', [Object.keys(project.blobs).length,
    Object.keys(project.docs)], [2, [docOf(doc)]])
  same('...the blob`s name with it', project.blobs[hashOf(project.components
    .s.data.src)].name, 'kick.wav')

  await registry.write('sample', parse(doc).path, JSON.stringify({samp: 2,
    src: project.components.s.data.src}), undefined, 'doc')
  writeTables(project, {blob: h => carriedBlobs.info.get(h),
    doc: id => carriedDocs.entry(id)})
  same('a copy edited here is the project`s, as it is now',
    Object.keys(project.blobs).length, 1)
  same('...and the library`s is as it was', sampsOf(await registry.text(loop))
    [0].src, snare)

  same('reads its bytes by hash', await (await registry.raw(
    project.components.s.data.src)).text(), 'RIFFkick')
}


console.log('\nexport and import')
{
  const project = {components: {s: {type: 'Sampler',
    data: {src: await carry(kick)}}}}
  writeTables(project, {blob: h => carriedBlobs.info.get(h)})

  const file = await packProject(JSON.stringify(project), new Map,
    await blobsOf(project))
  const back = await unpackProject(file)
  same('an export carries the bytes of every blob it lists',
    [...back.blobs.keys()], Object.keys(project.blobs))

  // Another library: this browser`s, for another account
  user.use('refs-elsewhere')
  same('opened elsewhere, its blobs come in', await installBlobs(back.blobs), 1)
  same('...read by hash', await (await registry.raw(back.project.components.s
    .data.src)).text(), 'RIFFkick')
  same('...and not twice', await installBlobs(back.blobs), 0)

  let err = ''
  try {await installBlobs(new Map([['f'.repeat(64), new Blob(['x'])]]))}
  catch (e) {err = e.message}
  check('bytes that are not their name are refused', /Not what/.test(err))
  user.use('skwerl-library-local')
}


console.log('\ncopies')
{
  await user.put('sample', 'lead.wav', new Blob(['RIFFlead']))
  const synths = {library: 'Synths', version: '1.0', components: {
    Lead: {id: 'e-lead', type: 'compound', data: {graph: {components: {
      s: {type: 'Sampler', data: {banks: [{src: format('user', 'sample',
        'loop.skwerl-samp')}]}}}}}},
  }}
  await carryIn(synths)
  writeTables(synths, {blob: h => carriedBlobs.info.get(h),
    doc: id => carriedDocs.entry(id)})
  await user.put('library', 'Synths.skwerl-lib', JSON.stringify(synths))
  await libraries.load('Synths.skwerl-lib')

  const ref  = {lib: 'Synths', name: 'Lead', id: 'e-lead'}
  const box  = {type: 'compound', ref, name: 'Mine'}
  expandRefs(box)
  const libDoc = synths.components.Lead.data.graph.components.s.data.banks[0]
    .src
  const myDoc  = box.data.graph.components.s.data.banks[0].src

  check('placed, a library entry is a copy: no link', !box.ref &&
    !!box.data?.graph)
  same('...from its entry, at what it is now', [box.from.id, box.from.hash],
    ['e-lead', libraries.entryHash(ref)])
  check('...carrying its own copies of what the entry carries',
    docOf(myDoc) && myDoc != libDoc && !!carriedDocs.entry(docOf(myDoc)))
  same('...the instance`s own kept', box.name, 'Mine')
  check('up to date, nothing to upgrade', !upgradable(box))

  libraries.libs.Synths.components.Lead.data.graph.components.s.name = 'x'
  check('the entry changed, it can be', upgradable(box))
  const graph = {components: {box}, connections: []}
  same('Upgrade replaces it, as one step', upgradeCommands(graph, ['box'])
    .map(c => c[0]), ['begin-block', 'begin-block', 'del-comp', 'add-comp',
      'end-block', 'end-block'])
}


console.log('\nold parts')
{
  await user.put('sample', '.part-samp_1-1762380000000-0.wav', new Blob(['take']))
  const was = format('user', 'sample', '.part-samp_1-1762380000000-0.wav')

  same('a hidden part is brought into takes/', await partsToTakes(), 1)
  check('...named for its component and when it was recorded',
    /^takes\/samp_1 \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.wav$/
      .test(parse(was).path), parse(was).path)
  same('...listed', (await registry.list({source: 'user', kind: 'sample'}))
    .filter(i => i.path.startsWith('takes/')).length, 1)
  same('...and nothing more the next time', await partsToTakes(), 0)
}


done('refs')
