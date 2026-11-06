// The phase-2 library (`skwerl-library`, asset records over blobs) moved into
// the store it is now (engine/migrateLibrary.js): every item by its id, a
// document's earlier saves with it, the old database left as it was.
//
//   node test/migratelib.js
import 'fake-indexeddb/auto'
import user from '../src/engine/LibraryStore.js'
import {migrate} from '../src/engine/migrateLibrary.js'
import {check, same, done} from './lib/check.js'

const store = new Map
globalThis.localStorage = {getItem: k => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)}

const req = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror   = () => reject(r.error)
})


// As phase 2 wrote it
const open = indexedDB.open('skwerl-library', 3)
open.onupgradeneeded = () => {
  const db = open.result
  db.createObjectStore('assets', {keyPath: 'id'})
  db.createObjectStore('blobs', {keyPath: 'hash'})
  db.createObjectStore('data', {keyPath: ['data', 'seq']})
}
const old = await req(open)

const tx = old.transaction(['assets', 'blobs', 'data'], 'readwrite')
const blob = (hash, ...chunks) => {
  chunks.forEach((chunk, seq) =>
    tx.objectStore('data').put({data: `d-${hash}`, seq, chunk}))
  tx.objectStore('blobs').put({hash, data: `d-${hash}`, size: 1})
}
const asset = rec => tx.objectStore('assets').put({meta: {}, done: true,
  mtime: 5000, ...rec})

blob('h-song', '{"v":2}'); blob('h-song1', '{"v":1}')
blob('h-kick', new Blob(['ki']), new Blob(['ck']))
blob('h-pad', '{"pad":1}')
tx.objectStore('blobs').put({hash: 'h-away', data: null, size: 1})

asset({id: 'song', kind: 'project', path: 'Song.skwerl', hash: 'h-song',
  versions: [{stamp: 1000, hash: 'h-song1', meta: {}}]})
asset({id: 'kick', kind: 'sample', path: 'drums/kick.wav', hash: 'h-kick',
  versions: [{stamp: 1000, hash: 'h-song1'}]})
asset({id: 'pad', kind: 'library', path: 'Lib/Pad', hash: null, holder: true,
  versions: [{stamp: 2000, hash: 'h-pad'}]})
asset({id: 'dead', kind: 'curve', gone: 'Rise', deleted: 1})
asset({id: 'half', kind: 'recording', path: 'recent/take', writing: 'w',
  done: false})
asset({id: 'away', kind: 'sample', path: 'away.wav', hash: 'h-away'})
await new Promise(r => tx.oncomplete = r)
old.close()


user.use('skwerl-library-7')
same('every item that can come, does', await migrate(), 3)

const song = await user.get('project', 'Song.skwerl')
check('a document, by the id it had', song?.id == 'song' && !!song.head)
same('...its head', await user.load('project', 'Song.skwerl'), '{"v":2}')
same('...and its earlier save', (await user.versions('project',
  'Song.skwerl')).map(v => v.stamp), [1000])

const kick = await user.get('sample', 'drums/kick.wav')
check('a blob, by its id', kick?.id == 'kick' && !!kick.hash)
same('...its bytes whole', await (await user.load('sample',
  'drums/kick.wav')).text(), 'kick')
same('...and no versions', (await user.versions('sample', 'drums/kick.wav'))
  .length, 0)

same('a holder`s versions', (await user.versions('library', 'Lib/Pad'))
  .map(v => v.stamp), [2000])
check('what was deleted, half-written or not here does not come',
  !user.locate('dead') && !user.locate('half') && !user.locate('away'))

same('...once', await migrate(), 0)
check('the old database is left', (await indexedDB.databases())
  .some(d => d.name == 'skwerl-library'))

done('migratelib')
