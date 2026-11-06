// The library moved from the old store (paths over chunks, `skwerl-media`) into
// assets over blobs (see engine/migrateMedia.js), on fake-indexeddb.
//
//   node test/migrate.js
import 'fake-indexeddb/auto'
import ChunkStore from '../src/engine/ChunkStore.js'
import user       from '../src/engine/AssetStore.js'
import {migrate}  from '../src/engine/migrateMedia.js'
import {check, done} from './lib/check.js'

const text = async data => typeof data == 'string' ? data : data.text()
const names = async () => (await indexedDB.databases()).map(d => d.name)

const old  = new ChunkStore('skwerl-media')
const DAY  = 24 * 3600e3
const then = Date.now() - 30 * DAY

await old.put('project', 'Song.skwerl', '{"song":1}', {name: 'Song'})
await old.put('project', '.Song.skwerl~123', '{"song":0}')
await old.put('project', '.session', '{"song":1}')
await old.put('sample', 'drums/.dir', new Blob([]))
await old.put('sample', 'drums/kick.wav', new Blob(['RIFFkick']))
{
  // update() stamps the time, so the record is backdated directly
  const items = await old.store('items', 'readwrite')
  const req   = items.get(['sample', 'drums/kick.wav'])
  await new Promise(r => req.onsuccess = r)
  await new Promise(r => items.put({...req.result, mtime: then}).onsuccess = r)
}
await old.put('wavecache', 'some-cache', new Blob(['pages']))

// A take a crash cut short: chunks, never finished
await old.create('recording', 'recent/take', {mime: 'audio/webm', sec: 10})
await old.append('recording', 'recent/take', 0, new Blob(['head ']))
await old.append('recording', 'recent/take', 1, new Blob(['tail']))

// As the app has it: nothing else holding the old database open
old.db.close()

let steps = 0
const moved = await migrate(() => steps++)

check('every item but the cache moved', moved == 6 && steps == 6,
  `${moved} moved`)
check('...a file', await user.load('project', 'Song.skwerl') == '{"song":1}')
check('...its version and the session, hidden as they were',
  await user.load('project', '.Song.skwerl~123') == '{"song":0}' &&
  !(await user.list('project')).files.some(f => f.path.startsWith('.')))
check('...a folder', !!await user.get('sample', 'drums/.dir'))
check('...the time it was saved', (await user.get('sample',
  'drums/kick.wav')).mtime == then)
check('...and its meta', (await user.get('project', 'Song.skwerl'))
  .meta.name == 'Song')
check('the same bytes twice are held once',
  (await user.get('project', '.session')).hash ==
    (await user.get('project', 'Song.skwerl')).hash)
check('the cache stays behind', !await user.get('wavecache', 'some-cache'))

const take = await user.get('recording', 'recent/take')
check('an unfinished take is still unfinished', take && !take.done &&
  take.meta.sec == 10)
check('...with what it had', await text(await user.load('recording',
  'recent/take')) == 'head tail')

// The deletion is not awaited, so give it its turn
await new Promise(r => setTimeout(r, 50))
check('the old store is gone', !(await names()).includes('skwerl-media'),
  (await names()).join(' '))
check('...and a second load finds nothing to do', await migrate() == 0)


done('migrate')
