// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Folders in the user's library, and what `recent` means for a recording.
//
// A folder is a marker item (LibraryStore.mkdir), which makes two things easy to
// get wrong and invisible when they are: a marker showing up as a file in the
// library, and a marker counting as a recording -- where it would be listed,
// pruned, and the folder deleted out from under the recorder.
//
// IndexedDB is not in Node, so the store's own reads and writes are stubbed;
// what runs is every line of policy over them.
//
//   node test/folders.js
import user from '../src/engine/LibraryStore.js'
import {tree, DIR, isDir} from '../src/engine/MediaRegistry.js'
import {check, done} from './lib/check.js'
import recordings, {FOLDER, RENDERS, MAX_RECORDINGS}
  from '../src/engine/RecordingStore.js'

// The item store, in memory.  Only what these modules reach for.
function fakeStore() {
  const items = new Map()

  user.all    = async () => [...items.values()]
  user.get    = async (kind, path) => items.get(path) ?? undefined
  user.record = user.get
  user.remove = async (kind, path) => {items.delete(path)}

  user.create = async (kind, path, meta = {}) => {
    items.set(path, {kind, path, meta, size: 0, done: false})
    return path
  }

  user.put = async (kind, path, data, meta = {}) => {
    items.set(path, {kind, path, meta, size: 0, done: true})
    return path
  }

  user.update = async (kind, path, fields) => {
    const item = items.get(path)
    if (!item) return null

    const meta = fields.meta ? {...item.meta, ...fields.meta} : item.meta
    Object.assign(item, fields, {meta})

    return item
  }

  user.invalidate = () => {}
  user.changed    = () => {}

  return items
}


// --- Markers are folders, not files ----------------------------------------
console.log('folder markers')

{
  const files = [
    {path: 'a/one.wav'},
    {path: 'a/deep/two.wav'},
    {path: `empty/${DIR}`, dir: true},
    {path: `a/nested/${DIR}`, dir: true},
  ]

  const root  = tree(files)
  const names = root.dirs.map(d => d.name).sort()
  const a     = root.dirs.find(d => d.name == 'a')
  const empty = root.dirs.find(d => d.name == 'empty')

  check('an empty folder exists', !!empty)
  check('...and holds nothing', empty && !empty.files.length &&
    !empty.dirs.length)
  check('folders are the markers and the paths', names.join() == 'a,empty')
  check('a marker is not a file', !root.files.length &&
    a.files.length == 1 && a.files[0].name == 'one.wav')
  check('a folder inside one shows too',
    a.dirs.map(d => d.name).sort().join() == 'deep,nested')

  check('isDir wants the whole name', isDir(`x/${DIR}`) &&
    !isDir('x/my.dir') && !isDir('x/.directions'))
}


// --- The listing keeps markers and drops other dotted names ----------------
console.log('listing')

{
  const items = fakeStore()
  items.set('.session', {path: '.session', done: true})
  items.set('song.skwerl', {path: 'song.skwerl', done: true})
  items.set(`box/${DIR}`, {path: `box/${DIR}`, done: true})
  items.set('half.skwerl', {path: 'half.skwerl', done: false})

  const paths = (await user.scan('project')).files.map(f => f.path)

  check('the session stays hidden', !paths.includes('.session'))
  check('a marker is listed', paths.includes(`box/${DIR}`))
  check('an unfinished item is not', !paths.includes('half.skwerl'))
  check('...and the file itself is', paths.includes('song.skwerl'))
}


// --- Recordings -------------------------------------------------------------
console.log('recordings')

const take = async (items, name, date, sec = 60, folder) => {
  const path = await recordings.create({name, project: 'p', mime: 'audio/webm',
    ext: 'webm', slice: 5}, folder)

  items.get(path).meta.date = date
  await recordings.finish(path, sec, 1000)

  return path
}

{
  const items = fakeStore()

  const first = await take(items, 'p 1', 1)
  check('a take lands in the folder', first == `${FOLDER}/p 1`,
    `-> ${first}`)
  check('...which exists on its own', items.has(`${FOLDER}/${DIR}`))

  const again = await take(items, 'p 1', 2)
  check('a repeat does not overwrite it', again == `${FOLDER}/p 1 2`,
    `-> ${again}`)

  const list = await recordings.list()
  check('both are listed, newest first',
    list.map(r => r.id).join() == [again, first].join())
  check('the marker is not one of them', !list.some(r => isDir(r.id)))
}

{
  const items = fakeStore()
  for (let i = 0; i < 4; i++) await take(items, `p ${i}`, i)

  // What keeping one looks like: the same item, somewhere else
  const kept = items.get(`${FOLDER}/p 0`)
  items.delete(kept.path)
  items.set('mine/p 0', {...kept, path: 'mine/p 0'})

  check('a clip moved out is not listed',
    !(await recordings.list()).some(r => r.id == 'mine/p 0'))

  const dropped = await recordings.prune(1)

  check('prune says what it dropped', dropped == 2, `-> ${dropped}`)
  check('...and keeps the newest', items.has(`${FOLDER}/p 3`))
  check('...and drops the rest of `recent`',
    !items.has(`${FOLDER}/p 1`) && !items.has(`${FOLDER}/p 2`))
  check('the kept clip is untouched', items.has('mine/p 0'))
  check('the folder itself survives', items.has(`${FOLDER}/${DIR}`))
}

{
  // A render is kept from the start: not in `recent`, so nothing prunes it
  const items  = fakeStore()
  const render = await take(items, 'p render', 0, 60, RENDERS)
  for (let i = 1; i <= 2; i++) await take(items, `p ${i}`, i)

  check('a render lands in `renders`', render == `${RENDERS}/p render`,
    `-> ${render}`)
  check('...which exists on its own', items.has(`${RENDERS}/${DIR}`))
  check('...and is not listed', !(await recordings.list())
    .some(r => r.id == render))

  await recordings.prune(0)
  check('...nor pruned', items.has(render))
}

{
  // Nothing but the marker: the limit must not see a folder as a clip
  const items = fakeStore()
  await user.mkdir('recording', FOLDER)

  check('an empty `recent` lists nothing', !(await recordings.list()).length)
  check('...and prunes nothing', !await recordings.prune(0))
  check('...leaving the folder', items.has(`${FOLDER}/${DIR}`))
  check('the limit is unchanged', MAX_RECORDINGS == 10)
}


done('folders')
