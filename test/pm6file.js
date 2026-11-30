// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// PM-6 banks on file: both formats of the `pm6` kind read, a drop builds a
// component of copies of their presets, and the library says what one holds.
//
//   node test/pm6file.js     (regenerate test/.work first: test/build.sh)
//
// IndexedDB is not in Node, so the user store is stubbed in memory, as in
// test/versions.js.  The presets are built in code.
import {join} from 'path'
import {WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

const {default: user}     = await import(join(WORK, 'engine/LibraryStore.js'))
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


console.log('the library')
{
  check('a .syx imports as pm6, whatever its case',
    await fileKind({name: 'X.SYX'}) == 'pm6')
  check('...and a .skwerl-pm6', await fileKind({name: 'x.skwerl-pm6'}) == 'pm6')
  check('dropped on the grid it is a PM-6', DROP_COMP.pm6 == 'PM6')
  const many = await mediaData(SYX), one = await mediaData(DOC)
  // Each a COPY of its preset (see engine/carry.js): a bank is the preset
  check('...a bank per preset of a .syx', many?.banks?.length == 32 &&
    many.banks.every(b => b.ops?.length == 6 && !b.src))
  same('...and of a .skwerl-pm6, preset for preset', one?.banks?.map(b =>
    [b.name, b.algorithm]), [['BRASS', 22], ['E.PIANO', 5], ['BELLS', 11]])

  const p = await preview(DOC)
  check('the preview is the first preset\'s algorithm',
    p?.type == 'pm6' && p.algorithm == 22, JSON.stringify(p))
  check('...and the bank\'s size', p?.presets == 3)
}

done('pm6file')
