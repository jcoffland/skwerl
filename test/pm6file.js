// PM-6 banks on file: both formats of the `pm6` kind reach a component as its
// presets, a drop builds one, and the library says what a bank holds.
//
//   node test/pm6file.js     (regenerate test/.work first: test/build.sh)
//
// IndexedDB is not in Node, so the user store is stubbed in memory, as in
// test/versions.js.  The presets are built in code.
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {default: user}     = await import(join(WORK, 'engine/LibraryStore.js'))
const {default: resolveMedia, forgetHeld} =
  await import(join(WORK, 'engine/MediaResolve.js'))
const {DROP_COMP, mediaData} = await import(join(WORK, 'engine/mediaDrop.js'))
const {fileKind}  = await import(join(WORK, 'engine/mediaImport.js'))
const {default: preview} = await import(join(WORK, 'engine/mediaPreview.js'))
const {pm6File, readPresets} = await import(join(WORK, 'engine/pm6File.js'))
const {default: Syx, initPreset} = await import(join(WORK, 'algo/SyxFile.js'))

const items = new Map()
user.all  = async () => [...items.values()]
user.get  = async (kind, path) => items.get(path)
user.load = async (kind, path) => items.get(path).data
user.put  = async (kind, path, data, meta = {}) => {
  items.set(path, {kind, path, data, meta, size: data.length ?? data.size,
    mtime: Date.now(), done: true})
  return path
}
user.preview    = async () => null
user.putPreview = async () => {}

const preset = (name, alg) =>
  Object.assign(initPreset(), {name, algorithm: alg})
const bank  = [preset('BRASS', 22), preset('E.PIANO', 5), preset('BELLS', 11)]

await user.put('pm6', 'mine/Bank.syx', Syx.write(bank).buffer)
await user.put('pm6', 'mine/Bank.skwerl-pm6', pm6File(bank))

const SYX = 'user:pm6/mine/Bank.syx'
const DOC = 'user:pm6/mine/Bank.skwerl-pm6'


console.log('reading a bank')
{
  const fromSyx = await readPresets(SYX)
  const fromDoc = await readPresets(DOC)
  check('a .syx holds 32, padded', fromSyx.length == 32, fromSyx.length)
  same('...its first three ours', fromSyx.slice(0, 3).map(v => v.name),
    ['BRASS', 'E.PIANO', 'BELLS'])
  check('a .skwerl-pm6 holds what was written',
    JSON.stringify(fromDoc) == JSON.stringify(bank))
}


console.log('resolved onto a component')
{
  // What the worker would be sent: every `set` of every previewEdit
  const sent = {}
  const engine = {previewEdit: (cid, ops) => {
    for (const [, path, v] of ops) (sent[cid] ??= {})[path.at(-1)] = v
  }}

  const graph = {components: {
    a: {type: 'PM6', data: {banks: [{src: SYX, preset: 0}], bank: 0}},
    b: {type: 'PM6', data: {banks: [{src: DOC, preset: 1}, {src: null}],
      bank: 0}},
  }}
  forgetHeld()
  await resolveMedia(graph, engine)

  check('a .syx arrives as its bank\'s _presets',
    sent.a?._banks?.[0]?._presets?.length == 32)
  check('...as does a .skwerl-pm6', sent.b?._banks?.[0]?._presets?.length == 3)
  same('...preset for preset', sent.b?._banks?.[0]?._presets?.map(v =>
    v.algorithm), [22, 5, 11])
  check('a bank with no file arrives as nothing', sent.b?._banks?.[1] === null)
  check('the other caches are cleared alongside', sent.a?._levels === null)
}


console.log('the library')
{
  check('a .syx imports as pm6, whatever its case',
    await fileKind({name: 'X.SYX'}) == 'pm6')
  check('...and a .skwerl-pm6', await fileKind({name: 'x.skwerl-pm6'}) == 'pm6')
  check('dropped on the grid it is a PM-6', DROP_COMP.pm6 == 'PM6')
  const many = await mediaData(SYX), one = await mediaData(DOC)
  // Each carried (see engine/carry.js): a .syx is a file only imported, kept
  // by its hash; a .skwerl-pm6 a document, copied
  check('...a bank per preset of a .syx', many?.banks?.length == 32 &&
    many.banks.every((b, i) => /^blob:/.test(b.src) &&
      b.src == many.banks[0].src && b.preset == i))
  same('...and of a .skwerl-pm6', one?.banks?.map(b => b.preset), [0, 1, 2])
  same('...a copy of it, named as the preset is', {...one?.banks?.[0],
    src: /^doc:pm6\//.test(one?.banks?.[0]?.src)},
    {src: true, name: 'BRASS', preset: 0})

  const p = await preview(DOC)
  check('the preview is the first preset\'s algorithm',
    p?.type == 'pm6' && p.algorithm == 22, JSON.stringify(p))
  check('...and the bank\'s size', p?.presets == 3)
}

done('pm6file')
