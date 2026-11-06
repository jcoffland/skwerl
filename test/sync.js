// Pushing the library to the account (engine/sync.js): what is sent, what is
// not, that a pushed record is clean, and that one changed mid-push is not.
// The store is the real one on fake-indexeddb; the server is a stand-in that
// keeps what the real one keeps -- which hashes the account holds, every save
// by its stamp -- and checks each piece of an upload against its hash.
//
//   node test/sync.js
import 'fake-indexeddb/auto'
import {createHash} from 'node:crypto'
import {AssetStore} from '../src/engine/AssetStore.js'
import {push, pull, stays, fetchBlob, evict} from '../src/engine/sync.js'
import {hashOf} from '../src/engine/blobHash.js'
import {check, same, done} from './lib/check.js'

let n = 0
const fresh = () => new AssetStore(`sync-test-${n++}`)

// What was put comes back as itself; bytes fetched from the account, as a Blob
const text = async data => typeof data == 'string' ? data : data.text()


// The server: the account's held hashes and saves, and what was asked of it --
// and, for a pull, its assets by id with every save, a rev, and the bytes
function server() {
  const srv = {held: new Set, saves: [], uploads: new Map, calls: [], puts: 0,
    hook: null, assets: new Map, rev: 0, kept: new Map, fetches: 0}

  const keep = save => {
    srv.saves.push(save)
    const a = srv.assets.get(save.id) ??
      {id: save.id, kind: save.kind, saves: new Map}
    a.path    = save.path
    a.rev     = ++srv.rev
    a.deleted = false
    a.saves.set(save.saved, save)
    srv.assets.set(save.id, a)
  }

  // A move, a rename or a deletion; deleted, its saves go
  srv.set = async (path, body) => {
    const a = srv.assets.get(/assets\/([^/]+)$/.exec(path)[1])
    if (!a) return
    Object.assign(a, {path: body.path, deleted: body.deleted, rev: ++srv.rev})
    if (body.deleted) a.saves.clear()
  }

  srv.get = async path => {
    const since = /since=(\d+)/.exec(path)
    if (since) {
      const changed = [...srv.assets.values()].filter(a => +since[1] < a.rev)
      return {rev: srv.rev, assets: changed.map(({saves, ...a}) => a),
        versions: changed.flatMap(a => [...a.saves.values()].map(v =>
          ({asset: a.id, saved: v.saved, hash: v.hash, size: v.size,
            meta: v.meta})))}
    }

    return {url: /blobs\/(\w+)/.exec(path)[1]}
  }

  srv.bytes = async hash => {
    srv.fetches++
    return new Blob([srv.lie ?? srv.kept.get(hash)])
  }

  srv.post = async (path, body) => {
    srv.calls.push(path)
    await srv.hook?.(path, body)

    const v = /^\/api\/assets\/([^/]+)\/versions$/.exec(path)
    if (v) {
      const save = {id: v[1], ...body}
      if (srv.held.has(body.hash)) {
        keep(save)
        return {held: true}
      }

      const upload = `up${srv.uploads.size}`
      const pieces = body.pieces.match(/.{64}/g)
      srv.uploads.set(upload, {save, pieces, got: [], data: []})
      return {upload, urls: pieces.map((_, i) => `${upload}/${i}`)}
    }

    const d = /^\/api\/uploads\/([^/]+)\/done$/.exec(path)
    const up = d && srv.uploads.get(d[1])
    if (up.got.length != up.pieces.length) throw new Error('pieces missing')
    srv.held.add(up.save.hash)
    srv.kept.set(up.save.hash, Buffer.concat(up.data))
    keep(up.save)
    return {held: true}
  }

  srv.put = async (url, blob, sum) => {
    const [upload, i] = url.split('/')
    const up    = srv.uploads.get(upload)
    const bytes = Buffer.from(await blob.arrayBuffer())
    const got   = createHash('sha256').update(bytes).digest('base64')
    const want  = Buffer.from(up.pieces[i], 'hex').toString('base64')
    if (got != sum || sum != want) throw new Error('piece is not its hash')
    up.got.push(+i)
    up.data[i] = bytes
    srv.puts++
  }

  return srv
}


console.log('a push')
{
  const s = fresh(), srv = server()
  await s.put('curve', 'Rise', '{"points":[1]}')
  await s.put('sample', 'kick.wav', new Blob(['RIFF kick']))

  same('two changed items, two sent', await push(srv, s), 2)
  check('...uploaded, a piece each', srv.puts == 2 && srv.saves.length == 2)
  check('...under their ids, kinds and paths', srv.saves.every(v =>
    v.id && v.kind && v.path) && srv.saves.some(v => v.path == 'Rise'))
  same('...and now clean', (await s.dirty()).length, 0)

  srv.calls.length = 0
  same('pushed again, nothing to send', await push(srv, s), 0)
  same('...and nothing asked', srv.calls.length, 0)

  await s.put('sample', 'copy.wav', new Blob(['RIFF kick']))
  srv.puts = 0
  await push(srv, s)
  check('bytes the account holds are one request, no upload', srv.puts == 0 &&
    srv.saves.at(-1).path == 'copy.wav')

  await s.put('curve', 'Rise', '{"points":[2]}')
  await s.addVersion('curve', 'Rise', 1000, () => '{"points":[0]}')
  srv.saves.length = 0
  await push(srv, s)
  same('a version and the new head are sent, the old head not again',
    srv.saves.map(v => v.saved).sort((a, b) => a - b)[0], 1000)
  same('...two saves', srv.saves.length, 2)
  const rise = await s.get('curve', 'Rise')
  check('...the head stamped with when it was saved',
    srv.saves.some(v => v.saved == rise.mtime && v.hash == rise.hash))

  await s.put('project', 'Song.skwerl', '{"name":"héllo"}')
  srv.saves.length = 0
  await push(srv, s)
  same('a size is bytes, not characters', srv.saves[0].size,
    Buffer.byteLength('{"name":"héllo"}'))
}


console.log('\nwhat stays')
{
  const s = fresh(), srv = server()
  await s.put('project', '.session', '{}')
  await s.put('recording', 'recent/take', new Blob(['take']))
  await s.put('recording', 'kept/take', new Blob(['kept']))
  await s.create('sample', 'writing.wav')
  await s.mkdir('sample', 'folder')

  await push(srv, s)
  same('the session, a take not kept and an unfinished write stay',
    srv.saves.map(v => v.path).sort(), ['folder/.dir', 'kept/take'])

  const t = fresh(), srv2 = server()
  await t.put('curve', 'Old', '[]')
  await t.keepLocal()
  await t.put('curve', 'New', '[1]')
  await t.put('curve', 'Old', '[2]')
  await push(srv2, t)
  same('kept local, it stays even when changed; what is new goes',
    srv2.saves.map(v => v.path), ['New'])
  check('...and stays() says so', stays({done: true, path: 'Old',
    kind: 'curve', local: 1}))
}


console.log('\nchanged mid-push')
{
  const s = fresh(), srv = server()
  await s.put('curve', 'Moving', '[1]')

  srv.hook = async path => {
    srv.hook = null
    await s.put('curve', 'Moving', '[2]')
  }
  await push(srv, s)
  same('a record changed while it was sent stays dirty', (await s.dirty())
    .map(r => r.path), ['Moving'])

  srv.saves.length = 0
  await push(srv, s)
  same('...and the next push sends what it is now', srv.saves[0].hash,
    await hashOf('[2]'))
}


console.log('\nfailing')
{
  const s = fresh(), srv = server()
  await s.put('curve', 'A', '[1]')
  await s.addVersion('curve', 'A', 1000, () => '[0]')

  // The version's upload is two requests, `versions` and `done`; the head's
  // first one fails
  let calls = 0
  srv.hook = async () => {if (++calls == 3) throw new Error('offline')}

  let err = ''
  try {await push(srv, s)} catch (e) {err = e.message}
  check('a push that fails says so', err == 'offline')
  same('...the record still dirty', (await s.dirty()).length, 1)
  same('...the save that got there remembered', (await s.dirty())[0].up,
    [1000])

  srv.hook = null
  srv.saves.length = 0
  await push(srv, s)
  same('...and only the rest sent next time', srv.saves.length, 1)
}


console.log('\npull')
{
  const srv = server()
  const a = fresh(), b = fresh()
  await a.put('curve', 'Rise', '{"points":[1]}')
  await a.put('sample', 'kits/kick.wav', new Blob(['RIFF kick bytes']))
  await push(srv, a)

  b.remote = hash => fetchBlob(srv, hash)
  const rev = await pull(srv, b, 0)
  same('what one device pushed, another pulls', (await b.list('sample'))
    .files.map(f => f.path), ['kits/kick.wav'])
  check('...under the same ids', (await b.get('curve', 'Rise'))?.id ==
    (await a.get('curve', 'Rise')).id)
  same('...and nothing to send back', (await b.dirty()).length, 0)
  same('...but names only: no bytes fetched yet', srv.fetches, 0)

  same('read, the bytes come', await (await b.load('sample',
    'kits/kick.wav')).text(), 'RIFF kick bytes')
  await b.load('sample', 'kits/kick.wav')
  same('...once', srv.fetches, 1)

  srv.calls.length = 0
  same('pulled again, nothing new', await pull(srv, b, rev), rev)
  same('...and the store is as it was', (await b.dirty()).length, 0)

  const c = fresh()
  c.remote = hash => fetchBlob(srv, hash)
  await pull(srv, c, 0)
  srv.lie = 'other bytes'
  let err = ''
  try {await c.load('curve', 'Rise')} catch (e) {err = e.message}
  srv.lie = null
  check('bytes that are not their name are refused', /not/.test(err), err)

  const d = fresh()
  try {await pull(srv, d, 0); await d.load('curve', 'Rise')}
  catch (e) {err = e.message}
  check('...and signed out, a name is all there is', /sign in/i.test(err),
    err)

  await d.put('curve', 'Copy', '{"points":[1]}')
  same('bytes put here for a name pulled without them are kept',
    await d.load('curve', 'Rise'), '{"points":[1]}')
}


console.log('\nlast write wins')
{
  const srv = server()
  const a = fresh(), b = fresh()
  await a.put('curve', 'Shape', '"a"', {}, {mtime: 2000})
  await push(srv, a)
  await pull(srv, b, 0)
  const id = (await b.get('curve', 'Shape')).id

  // Both change it offline: b later than a
  await a.put('curve', 'Shape', '"a2"', {}, {mtime: 3000})
  await b.put('curve', 'Shape', '"b2"', {}, {mtime: 4000})
  await push(srv, a)
  await pull(srv, b, 0)

  const got = await b.get('curve', 'Shape')
  check('the later save stays the head', got.id == id &&
    got.hash == await hashOf('"b2"'))
  check('...the other kept as a version',
    (await b.versions('curve', 'Shape')).some(v => v.stamp == 3000))
  same('...and what only it has is still to send', (await b.dirty()).length, 1)

  await push(srv, b)
  await pull(srv, a, 0)
  check('pushed and pulled back, the other device agrees',
    (await a.get('curve', 'Shape')).hash == await hashOf('"b2"') &&
    (await a.versions('curve', 'Shape')).some(v => v.stamp == 3000))
}


console.log('\nwhere it lands')
{
  const srv = server()
  const a = fresh(), b = fresh()
  await a.put('curve', 'Same.curve', '"theirs"')
  await push(srv, a)
  await b.put('curve', 'Same.curve', '"mine"')
  await pull(srv, b, 0)

  same('beside what is already at its path, which is left as it was',
    (await b.list('curve')).files.map(f => f.path),
    ['Same 2.curve', 'Same.curve'])
  same('...mine still mine', await b.load('curve', 'Same.curve'), '"mine"')

  await b.addVersion('library', 'Lib/Pad', 1000, () => '{}')
  srv.saves.length = 0
  await push(srv, b)
  check('a library entry`s versions stay here',
    !srv.saves.some(v => v.path == 'Lib/Pad'))
}


console.log('\nmoved and deleted')
{
  const srv = server()
  const a = fresh(), b = fresh()
  for (const s of [a, b]) s.remote = hash => fetchBlob(srv, hash)

  await a.put('curve', 'Old', '"x"')
  await a.put('curve', 'Doomed', '"y"')
  await a.mkdir('curve', 'Box')
  await push(srv, a)
  let rev = await pull(srv, b, 0)
  const id = (await b.get('curve', 'Old')).id

  await a.move('curve', 'Old', 'New')
  await a.remove('curve', 'Doomed')
  await a.removeDir('curve', 'Box')
  await push(srv, a)
  check('a move goes with no save of its own', [...srv.assets.values()]
    .some(x => x.id == id && x.path == 'New'))

  rev = await pull(srv, b, rev)
  same('pulled, it moves here', (await b.get('curve', 'New'))?.id, id)
  check('...a deletion deletes', !await b.get('curve', 'Doomed') &&
    b.locate([...b.ids.keys()].find(k => b.locate(k)?.gone == 'Doomed'))
      ?.gone == 'Doomed')
  same('...and an emptied folder goes', (await b.list('curve')).files
    .map(f => f.path), ['New'])
  same('...none of it to send back', (await b.dirty()).length, 0)

  // b changes what a deletes, before it hears of it
  await b.put('curve', 'New', '"kept"')
  await a.remove('curve', 'New')
  await push(srv, a)
  await pull(srv, b, rev)
  same('a save the account has not seen outlives a deletion',
    await b.load('curve', 'New'), '"kept"')

  await push(srv, b)
  check('...and pushed, brings it back', [...srv.assets.values()]
    .some(x => x.id == id && !x.deleted))
  await pull(srv, a, 0)
  same('...on the device that deleted it too',
    await text(await a.load('curve', 'New')), '"kept"')
}


console.log('\nlet go')
{
  const srv = server()
  const s = fresh()
  s.remote = hash => fetchBlob(srv, hash)

  await s.put('sample', 'old.wav', new Blob(['old bytes']))
  await s.put('sample', 'new.wav', new Blob(['new bytes']))
  await push(srv, s)
  await s.putPreview('sample', 'old.wav', {peaks: 1})
  await s.put('sample', 'mine.wav', new Blob(['only here']))
  await s.put('project', '.session', '{"session":1}')

  // old.wav read longest ago
  const blobs = await s.byUse()
  same('bytes here, least recently read first', blobs.length, 4)

  const freed = await evict(s, 1)
  same('let go: what the account has, the oldest first, and no more',
    freed, 'old bytes'.length)
  check('...the name and the preview still here',
    !!await s.get('sample', 'old.wav') &&
    (await s.preview('sample', 'old.wav'))?.peaks == 1)

  await evict(s, 1e9)
  srv.fetches = 0
  check('never what only this device has, nor the session',
    await (await s.load('sample', 'mine.wav')).text() == 'only here' &&
    await s.load('project', '.session') == '{"session":1}' &&
    srv.fetches == 0)
  same('read again, fetched', await (await s.load('sample', 'old.wav'))
    .text(), 'old bytes')
  same('...once', srv.fetches, 1)
}


done('sync')
