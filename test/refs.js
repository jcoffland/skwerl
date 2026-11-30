// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// References: what an item of the user's own is named by, what a project
// holds once it is carried -- audio by hash, a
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
const {default: libraries, expandRefs, upgradable, upgradeCommands} =
  await at('engine/Libraries.js')
const {blobsOf, installBlobs} = await at('engine/mediaCarry.js')
const {carry, carryIn}      = await at('engine/carry.js')
const {blobRef, hashOf, writeTables} = await at('engine/blobTable.js')
const {blobs: carriedBlobs} = await at('engine/Carried.js')
const {hashOf: blobHash}    = await at('engine/blobHash.js')
const {sampsOf}             = await at('engine/sampleFile.js')
const {packProject, unpackProject, unpackLibrary} =
  await at('engine/projectFile.js')

await registry.ready()
await user.put('sample', 'drums/kick.wav', new Blob(['RIFFkick']))
await user.put('sample', 'drums/snare.wav', new Blob(['RIFFsnare']))
// As bytes, as a document imported from disk is
await user.put('sample', 'loop.skwerl-samp', new Blob([
  JSON.stringify({samp: 2, src: 'user:sample/drums/snare.wav', regions: []})]))

const kick  = format('user', 'sample', 'drums/kick.wav')
const snare = format('user', 'sample', 'drums/snare.wav')
const loop  = format('user', 'sample', 'loop.skwerl-samp')


console.log('by id')
{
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
  const bank = project.components.box.data.graph.components.inner.data
    .banks[0]

  check('audio is carried by its hash', hashOf(project.components.s.data.src)
    == await blobHash(new Blob(['RIFFkick'])), project.components.s.data.src)
  check('...a document copied in, in place', Array.isArray(bank.regions) &&
    bank.name == 'loop', JSON.stringify(bank))
  same('...what it refers to carried too', bank.src, blobRef(await blobHash(
    new Blob(['RIFFsnare']))))
  same('...from the library item it was copied from', bank.from?.id,
    parse(loop).id)

  writeTables(project, {blob: h => carriedBlobs.info.get(h)})
  same('saved, the table lists it all, and there is no other',
    [Object.keys(project.blobs).length, 'docs' in project], [2, false])
  same('...the blob`s name with it', project.blobs[hashOf(project.components
    .s.data.src)].name, 'kick.wav')

  bank.src = project.components.s.data.src
  writeTables(project, {blob: h => carriedBlobs.info.get(h)})
  same('a copy edited here is the project`s, as it is now',
    Object.keys(project.blobs).length, 1)
  same('...and the library`s is as it was', sampsOf(await registry.text(loop))
    [0].src, 'user:sample/drums/snare.wav')

  same('reads its bytes by hash', await (await registry.raw(
    project.components.s.data.src)).text(), 'RIFFkick')
}


console.log('\nexport and import')
{
  const project = {components: {s: {type: 'Sampler',
    data: {src: await carry(kick)}}}}
  writeTables(project, {blob: h => carriedBlobs.info.get(h)})

  const file = await packProject(JSON.stringify(project),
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
  writeTables(synths, {blob: h => carriedBlobs.info.get(h)})
  await user.put('library', 'Synths.skwerl-lib', JSON.stringify(synths))
  await libraries.load('Synths.skwerl-lib')

  const ref  = {lib: 'Synths', name: 'Lead', id: 'e-lead'}
  const box  = {type: 'compound', ref, name: 'Mine'}
  expandRefs(box)
  const libBank = libraries.libs.Synths.components.Lead.data.graph.components
    .s.data.banks[0]
  const myBank  = box.data.graph.components.s.data.banks[0]

  check('placed, a library entry is a copy: no link', !box.ref &&
    !!box.data?.graph)
  same('...from its entry, at what it is now', [box.from.id, box.from.version],
    ['e-lead', libraries.entryHash(ref)])
  check('...holding its own copy of what the entry holds', myBank !== libBank
    && JSON.stringify(myBank) == JSON.stringify(libBank))
  same('...the instance`s own kept', box.name, 'Mine')
  check('up to date, nothing to upgrade', !upgradable(box))

  libraries.libs.Synths.components.Lead.data.graph.components.s.name = 'x'
  check('the entry changed, it can be', upgradable(box))
  const graph = {components: {box}, connections: []}
  same('Upgrade replaces it, as one step', upgradeCommands(graph, ['box'])
    .map(c => c[0]), ['begin-block', 'begin-block', 'del-comp', 'add-comp',
      'end-block', 'end-block'])
}


done('refs')
