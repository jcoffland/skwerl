// Saved versions: a file's earlier saves kept beside it under a hidden name,
// thinned by age, carried by a rename and dropped by a delete, and read back
// to be opened and saved over the file, which keeps what it replaces (see
// docs/Undo_and_Versions.md).
//
// On the real store (engine/AssetStore.js), over fake-indexeddb.
//
//   node test/versions.js
import 'fake-indexeddb/auto'
import user     from '../src/engine/AssetStore.js'
import registry, {versionURI, format, parse}
  from '../src/engine/MediaRegistry.js'
import {versionPath, stampOf, isVersion, hidden}
  from '../src/engine/mediaPath.js'
import {thin}   from '../src/engine/versions.js'
import {check, same, done} from './lib/check.js'

const HOUR = 3600e3, DAY = 24 * HOUR

// The store's clock, which is what a version is stamped with, moved by hand.
// What the registry thins by is Date.now() too.
let now = Date.now() - 60e3
Date.now = () => now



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
  const uri   = 'user:project/songs/Song.skwerl'
  const datas = async uri => Promise.all((await registry.versions(uri))
    .map(v => registry.raw(versionURI(uri, v))))
  const paths = async () => (await user.all('project')).map(i => i.path)

  await registry.keep('project', 'songs/Song.skwerl')
  same('nothing there, nothing kept', (await paths()).length, 0)

  await user.put('project', 'songs/Song.skwerl', 'one')
  now += 10e3
  await registry.keep('project', 'songs/Song.skwerl')
  await user.put('project', 'songs/Song.skwerl', 'two')
  now += 10e3

  let vs = await registry.versions(uri)
  same('the save it replaced is a version', await datas(uri), ['one'])
  same('...listed nowhere', (await registry.list(
    {source: 'user', kind: 'project'})).map(i => i.path), ['songs/Song.skwerl'])

  // History's Open reads the version, and nothing is written until a Save
  same('a version reads back', await registry.raw(versionURI(uri, vs[0])), 'one')
  same('...and leaves the file be', await registry.raw(uri), 'two')

  now += 10e3
  await registry.write('project', 'songs/Song.skwerl', 'one')
  vs = await registry.versions(uri)
  same('saved over the file, it keeps what it replaced', await datas(uri),
    ['two', 'one'])

  await registry.removeVersion(uri, vs[0])
  same('a version deleted is gone', await datas(uri), ['one'])
  same('...and the file with it is not', await registry.raw(uri), 'one')

  await user.put('project', 'songs/.session', 'session')
  const id    = format('user', 'project', 'songs/Song.skwerl')
  const moved = await registry.move(uri, 'Tune.skwerl')
  same('a rename takes the versions', await datas(moved), ['one'])
  same('...and leaves none behind', (await registry.versions(uri)).length, 0)
  same('...and what it is called by is the same', moved, id)
  same('...read back as where it is now', parse(id).path, 'Tune.skwerl')

  await registry.remove(moved)
  same('a delete takes them too', await paths(), ['songs/.session'])
  check('...and its uri reads back missing', parse(moved).missing)

  // Every write keeps, for a kind with versions -- an import, a Save Library
  // -- and none keeps the autosaved session, or a sample
  await registry.write('project', 'Song.skwerl', 'a')
  now += 10e3
  await registry.write('project', 'Song.skwerl', 'b')
  await registry.write('project', 'songs/.session', 'again')
  await user.put('sample', 'hit.wav', 'x')
  await registry.write('sample', 'hit.wav', 'y')
  same('a write keeps what it replaced',
    await datas('user:project/Song.skwerl'), ['a'])
  check('...but not the session\'s or a sample\'s',
    !(await registry.versions('user:project/songs/.session')).length &&
    !(await registry.versions('user:sample/hit.wav')).length)
}

done('versions')
