// Saved versions: a file's earlier saves kept beside it under a hidden name,
// thinned by age, carried by a rename and dropped by a delete, and read back
// to be opened and saved over the file, which keeps what it replaces (see
// docs/Undo_and_Versions.md).
//
// IndexedDB is not in Node, so the store's own reads and writes are stubbed;
// what runs is every line of policy over them.
//
//   node test/versions.js
import user     from '../src/engine/UserMedia.js'
import registry, {versionURI} from '../src/engine/MediaRegistry.js'
import {versionPath, stampOf, isVersion, hidden}
  from '../src/engine/mediaPath.js'
import {thin}   from '../src/engine/versions.js'
import {check, same, done} from './lib/check.js'

const HOUR = 3600e3, DAY = 24 * HOUR

// The item store, in memory, with a clock that can be moved.  From the real
// one: what the registry thins by is Date.now().
let now = Date.now() - 60e3

function fakeStore() {
  const items = new Map()

  user.all    = async () => [...items.values()]
  user.get    = async (kind, path) => items.get(path)
  user.load   = async (kind, path) => items.get(path).data
  user.remove = async (kind, path) => {items.delete(path)}

  user.put = async (kind, path, data, meta = {}) => {
    items.set(path, {kind, path, data, meta, size: data.length, mtime: now,
      done: true})
    return path
  }

  user.move = async (kind, path, dest) => {
    items.set(dest, {...items.get(path), path: dest})
    items.delete(path)
  }

  return items
}


// --- Names -----------------------------------------------------------------
console.log('names')

{
  const v = versionPath('songs/Song.skwerl', 123)
  same('a version sits beside its file, dotted', v, 'songs/.Song.skwerl~123')
  check('...so it is hidden', hidden(v))
  check('...and is a version', isVersion(v) && !isVersion('songs/.session'))
  same('its stamp reads back', stampOf('songs/Song.skwerl', v), 123)
  same('"Song~2" is not a version of "Song"',
    stampOf('Song', versionPath('Song~2', 5)), undefined)
  same('another folder\'s is not either',
    stampOf('a/Song.skwerl', versionPath('b/Song.skwerl', 5)), undefined)
}


// --- Thinning --------------------------------------------------------------
console.log('thinning')

{
  const t0 = new Date(2026, 8, 24, 12, 30).getTime()
  const ago = ms => t0 - ms

  // Every ten minutes for 70 days
  const all = []
  for (let t = 0; t < 70 * DAY; t += 10 * 60e3) all.push(ago(t))

  const kept   = thin(all, t0)
  const within = (a, b) => kept.filter(t => ago(b) < t && t <= ago(a)).length

  same('everything from the last hour', within(0, HOUR - 1), 6)
  check('one per hour for the day', within(HOUR, DAY - 1) <= 24 &&
    22 <= within(HOUR, DAY - 1), `${within(HOUR, DAY - 1)}`)
  check('one per day for the month', 28 <= within(DAY, 30 * DAY - 1) &&
    within(DAY, 30 * DAY - 1) <= 30, `${within(DAY, 30 * DAY - 1)}`)
  check('one per month after', within(30 * DAY, 70 * DAY) <= 3,
    `${within(30 * DAY, 70 * DAY)}`)
  check('newest first', kept.every((t, i) => !i || t < kept[i - 1]))

  // Kept once, kept again: thinning what was already thinned drops nothing
  check('thinning is stable', thin(kept, t0).join() == kept.join())

  // ...and a day later, what survives is still a subset of what was kept
  const later = thin(kept, t0 + DAY)
  check('a day on, only what was kept survives',
    later.every(t => kept.includes(t)))
}


// --- Keep, open, move, remove -----------------------------------------------
console.log('keep and open')

{
  const items = fakeStore()
  const uri   = 'user:project/songs/Song.skwerl'

  await registry.keep('project', 'songs/Song.skwerl')
  same('nothing there, nothing kept', items.size, 0)

  await user.put('project', 'songs/Song.skwerl', 'one')
  now += 10e3
  await registry.keep('project', 'songs/Song.skwerl')
  await user.put('project', 'songs/Song.skwerl', 'two')
  now += 10e3

  let vs = await registry.versions(uri)
  same('the save it replaced is a version', vs.map(v => v.data), ['one'])
  same('...listed nowhere', (await registry.list(
    {source: 'user', kind: 'project'})).map(i => i.path), ['songs/Song.skwerl'])

  // History's Open reads the version, and nothing is written until a Save
  same('a version reads back', await registry.raw(versionURI(uri, vs[0])), 'one')
  same('...and leaves the file be', items.get('songs/Song.skwerl').data, 'two')

  now += 10e3
  await registry.write('project', 'songs/Song.skwerl', 'one')
  vs = await registry.versions(uri)
  same('saved over the file, it keeps what it replaced', vs.map(v => v.data),
    ['two', 'one'])

  await registry.removeVersion(uri, vs[0])
  same('a version deleted is gone', (await registry.versions(uri))
    .map(v => v.data), ['one'])
  same('...and the file with it is not', items.get('songs/Song.skwerl').data, 'one')

  await user.put('project', 'songs/.session', 'session')
  const moved = await registry.move(uri, 'Tune.skwerl')
  same('a rename takes the versions', (await registry.versions(moved))
    .map(v => v.data), ['one'])
  same('...and leaves none behind', (await registry.versions(uri)).length, 0)

  await registry.remove(moved)
  same('a delete takes them too', [...items.keys()], ['songs/.session'])

  // Every write keeps, for a kind with versions -- an import, a Save Library
  // -- and none keeps the autosaved session, or a sample
  await registry.write('project', 'Song.skwerl', 'a')
  now += 10e3
  await registry.write('project', 'Song.skwerl', 'b')
  await registry.write('project', 'songs/.session', 'again')
  await user.put('sample', 'hit.wav', 'x')
  await registry.write('sample', 'hit.wav', 'y')
  same('a write keeps what it replaced',
    (await registry.versions('user:project/Song.skwerl')).map(v => v.data), ['a'])
  check('...but not the session\'s or a sample\'s',
    ![...items.keys()].some(k => k.includes('.session~') || k.includes('.hit')))
}

done('versions')
