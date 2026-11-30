// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's sync against the server (engine/sync.js, docs/Storage.md, Sync):
// this browser's library pushed, another browser's pulled, moves, deletes,
// holders, a stale hold, the quota.  Needs the services running
// (api/README.md), so it is a .mjs that test/suite.sh does not pick up; the
// server's own test, which knows nothing of the app, is api/test.mjs.  One
// throwaway account, dropped at the end (see api/testlib.mjs).
//
//   node test/sync-server.mjs
import 'fake-indexeddb/auto'
import {randomUUID, randomBytes} from 'crypto'
import {LibraryStore} from '../src/engine/LibraryStore.js'
import {Sync} from '../src/engine/sync.js'
import {check, same, done} from './lib/check.js'
import {sql} from '../api/tools.mjs'
import {account, call, cleanup} from '../api/testlib.mjs'

const holds = (who, hash) => sql(`SELECT COUNT(*) FROM holds
  WHERE uid = ${who.uid} AND hash = '${hash}'`) == '1'

const one = account('test-sync')

try {
  // The browser's own, with this account's cookie instead of the page's
  const as = who => {
    const go = async (method, path, body) => {
      const r = await call(who, method, '/api' + path, body)
      if (r.status != 200) throw Object.assign(new Error(r.text),
        {status: r.status})
      return r.json
    }
    return {get: p => go('GET', p), post: (p, b = {}) => go('POST', p, b),
      set: (p, b = {}) => go('PUT', p, b), del: p => go('DELETE', p),
      bytes: async url => (await fetch(url)).blob(),
      put: async (url, blob, piece) => {
        const r = await fetch(url, {method: 'PUT', body: blob,
          headers: {'x-amz-content-sha256': piece}})
        if (!r.ok) throw new Error(`put ${r.status}`)
      }}
  }

  const mem = new Map
  globalThis.localStorage = {getItem: k => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v))}

  const here  = new LibraryStore('api-test-here')
  const kickB = randomBytes(3000)
  await here.put('sample', 'sync/drums/kick.wav', new Blob([kickB]))
  const kick  = await here.get('sample', 'sync/drums/kick.wav')
  const song  = JSON.stringify({blobs: {[kick.hash]: {kind: 'sample',
    name: 'kick.wav'}}, components: {s: {data: {src: `blob:${kick.hash}`}}}})
  await here.put('project', 'sync/Song.skwerl', song)
  await here.put('project', 'sync/Song.skwerl', song.replace('}}}', '}},"x":1}'))
  await here.putScratch(randomUUID(), song)

  const a = new Sync(here, () => {}, as(one))
  a.store.synced = true
  await a.push()
  same('pushed: the blob, the entries, both saves, the scratch', [
    sql(`SELECT COUNT(*) FROM library WHERE uid = ${one.uid}
      AND path IN ('sync/drums/kick.wav', 'sync/Song.skwerl')`),
    sql(`SELECT COUNT(*) FROM versions v JOIN library l ON l.id = v.entry
      WHERE l.uid = ${one.uid} AND l.path = 'sync/Song.skwerl'`),
    sql(`SELECT COUNT(*) FROM scratch WHERE uid = ${one.uid}`)],
    ['2', '2', '1'])
  same('...and nothing left to send', [(await here.dirty()).length,
    (await here.unsent('versions')).length,
    (await here.unsent('scratch')).length], [0, 0, 0])

  const there = new LibraryStore('api-test-there')
  const b = new Sync(there, () => {}, as(one))
  there.synced = true
  there.remote = hash => b.fetchBlob(hash)
  await b.pull()
  same('another browser pulls the library, by id',
    (await there.get('sample', 'sync/drums/kick.wav'))?.id, kick.id)
  same('...a document`s head and its version', [await there.load('project',
    'sync/Song.skwerl') == song.replace('}}}', '}},"x":1}'),
    (await there.versions('project', 'sync/Song.skwerl')).length], [true, 1])
  check('...and the bytes when read', Buffer.from(await (await there.load(
    'sample', 'sync/drums/kick.wav')).arrayBuffer()).equals(kickB))

  await there.move('sample', 'sync/drums/kick.wav', 'sync/kit/kick.wav')
  await there.remove('project', 'sync/Song.skwerl')
  await b.push()
  await a.pull()
  check('a move and a deletion there reach here', (await here.get('sample',
    'sync/kit/kick.wav'))?.id == kick.id && !await here.get('project',
    'sync/Song.skwerl'))

  // A holder of a library entry's versions: one again where it is pulled,
  // listed nowhere
  await here.addVersion('library', 'sync/Lib/Pad', 100, () => '{"type":1}')
  await a.push()
  await b.pull()
  const held = await there.get('library', 'sync/Lib/Pad')
  check('a holder pulled is a holder, not a file', held?.holder &&
    !held.head && !(await there.list('library')).files.some(f =>
      f.path == 'sync/Lib/Pad'))
  same('...its versions with it', (await there.versions('library',
    'sync/Lib/Pad')).length, 1)

  // A version dropped there: gone on the server, and not pulled back
  await there.put('project', 'sync/Two.skwerl', '{"a":1}')
  await there.put('project', 'sync/Two.skwerl', '{"a":2}')
  await b.push()
  const [old] = await there.versions('project', 'sync/Two.skwerl')
  await there.dropVersion('project', 'sync/Two.skwerl', old.stamp)
  await b.push()
  same('a version dropped goes from the server', sql(`SELECT COUNT(*)
    FROM versions v JOIN library l ON l.id = v.entry
    WHERE l.path = 'sync/Two.skwerl'`), '1')
  await there.put('project', 'sync/Two.skwerl', '{"a":3}')
  await b.push()
  await b.pull()
  same('...and is not pulled back', (await there.versions('project',
    'sync/Two.skwerl')).length, 1)

  // What this browser heard the account holds, and it no longer does: a
  // hold goes with what held it, and the browser is not told
  let refused = ''
  const d = new Sync(here, m => refused = m, as(one))
  const snareB = randomBytes(2000)
  await here.put('sample', 'sync/snare.wav', new Blob([snareB]))
  const snare = await here.get('sample', 'sync/snare.wav')
  await here.up(snare.hash)
  await here.put('project', 'sync/Snare.skwerl', JSON.stringify({blobs:
    {[snare.hash]: {kind: 'sample', name: 'snare.wav'}}, components: {s:
    {data: {src: `blob:${snare.hash}`}}}}))
  await d.push()
  check('a blob thought held and not: sent again, the writes taken',
    !refused && holds(one, snare.hash) && sql(`SELECT COUNT(*) FROM versions
      v JOIN library l ON l.id = v.entry WHERE l.uid = ${one.uid}
      AND l.path = 'sync/Snare.skwerl'`) == '1', refused)

  const q = sql(`SELECT value FROM config WHERE name = 'quota'`)
  sql(`UPDATE config SET value = 1 WHERE name = 'quota'`)
  let told = ''
  const c = new Sync(here, m => told = m, as(one))
  await here.put('sample', 'sync/big.wav', new Blob([randomBytes(2 << 20)]))
  await here.put('curve', 'sync/Small', '{"points":[]}')
  await c.push()
  sql(`UPDATE config SET value = ${q} WHERE name = 'quota'`)
  check('over quota, what fits goes up and the user is told',
    sql(`SELECT COUNT(*) FROM library WHERE uid = ${one.uid}
      AND path = 'sync/Small'`) == '1' && /quota/i.test(told) &&
    (await here.dirty()).some(r => r.path == 'sync/big.wav'), told)
} finally {cleanup()}

done('sync-server')
