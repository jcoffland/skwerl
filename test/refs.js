// References to the user's own media by id: what a loaded file's paths become
// (upgrade.fixRefs, the document readers), what a deleted asset leaves (a
// tombstone), and what an export carries so it opens in another library (see
// engine/mediaRefs.js, engine/mediaCarry.js, docs/Storage.md).
//
//   node test/refs.js       (regenerate test/.work first: test/build.sh)
import 'fake-indexeddb/auto'
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const at = path => import(join(WORK, path))
const {default: registry, parse, format} = await at('engine/MediaRegistry.js')
const {default: user}       = await at('engine/AssetStore.js')
const {upgradeConfig}       = await at('engine/upgrade.js')
const {refsOf, fixRefs}     = await at('engine/mediaRefs.js')
const {assetsOf, installAssets, carried} = await at('engine/mediaCarry.js')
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


console.log('\nexport and import')
{
  const project = {components: {
    s:   {type: 'Sampler', data: {src: kick}},
    box: {type: 'compound', data: {graph: {components: {
      inner: {type: 'Sampler', data: {src: loop}}}}}},
  }}

  same('every reference, compounds included', [...refsOf(project)].sort(),
    [kick, loop].sort())

  const assets = await assetsOf(project)
  same('an export carries those and what they refer to',
    assets.map(a => a.path).sort(),
    ['kit/kick.wav', 'loop.skwerl-samp', 'drums/snare.wav'].sort())

  const file = await packProject(JSON.stringify(project), new Map, assets)
  const back = await unpackProject(file)
  same('...in the file', back.assets.map(a => a.id).sort(),
    assets.map(a => a.id).sort())

  // Another library: as this one, with all three gone
  for (const uri of [kick, snare, loop]) await registry.remove(uri)
  check('deleted, a reference says what it was', parse(kick).missing &&
    parse(kick).gone == 'kit/kick.wav')

  let err = ''
  try {await registry.raw(kick)} catch (e) {err = e.message}
  same('...in words', err, 'kick.wav was deleted')

  await user.put('sample', 'kit/kick.wav', new Blob(['someone else`s']))
  same('opened, what it carried comes in', await installAssets(back.assets), 3)
  same('...under the ids it had', await (await registry.raw(kick)).text(),
    'RIFFkick')
  check('...beside what is already at its path',
    parse(kick).path == 'kit/kick 2.wav', parse(kick).path)
  same('...and what it carried refers on', sampsOf(
    await registry.text(loop))[0].src, snare)
  same('opened again, nothing more', await installAssets(back.assets), 0)
}


console.log('\na library')
{
  await user.put('sample', 'pad.wav', new Blob(['RIFFpad']))
  const pad = format('user', 'sample', 'pad.wav')
  const lib = {library: 'Mine', version: '1.0', components: {
    Pad: {type: 'compound', data: {graph: {components: {
      s: {type: 'Sampler', data: {banks: [{src: pad}]}}}}}},
  }}

  const file = await carried('library', JSON.stringify(lib))
  const back = await unpackLibrary(file)
  same('exported, it carries what its entries refer to',
    back.assets.map(a => a.path), ['pad.wav'])
  same('...and is the library it was', back.lib.components.Pad.data.graph
    .components.s.data.banks[0].src, pad)

  const bare = {library: 'Plain', version: '1.0', components: {}}
  same('one that refers to nothing stays a plain file',
    typeof await carried('library', JSON.stringify(bare)), 'string')

  await registry.remove(pad)
  same('opened elsewhere, its media comes in', await installAssets(
    back.assets), 1)
  same('...under its id', await (await registry.raw(pad)).text(), 'RIFFpad')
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
