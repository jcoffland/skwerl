// The library's upload path end to end, over HTTP: JmpAPI, its procedures,
// api/sign.js and MinIO -- what docs/Storage.md calls verified uploads and
// hidden dedup.  Needs the services running (api/README.md), so it lives here
// and not in test/, which runs anywhere.  Two throwaway accounts are made in
// the database, with a session each, and dropped at the end.
//
//   node api/test.mjs
import 'fake-indexeddb/auto'
import {randomUUID, randomBytes} from 'crypto'
import {execFileSync} from 'child_process'
import {fileURLToPath} from 'url'
import {piecesOf} from '../src/engine/blobHash.js'
import {AssetStore} from '../src/engine/AssetStore.js'
import {push, pull, fetchBlob} from '../src/engine/sync.js'
import {check, same, done} from '../test/lib/check.js'
import {sql, rows, sign} from './tools.mjs'

const sweep = () => execFileSync('node',
  [fileURLToPath(new URL('sweep.js', import.meta.url))], {encoding: 'utf8'})

// Whether S3 has an object
const stored = async key => (await fetch(sign('get', {key}).response.url))
  .status == 200

const API  = 'http://127.0.0.1:7000'

function account(name) {
  const email = `${name}@skwerl.invalid`
  sql(`INSERT INTO users (email, name) VALUES ('${email}', '${name}')
    ON DUPLICATE KEY UPDATE name = name`)
  const uid = +sql(`SELECT id FROM users WHERE email = '${email}'`)
  const sid = randomUUID().replace(/-/g, '')
  sql(`INSERT INTO sessions (id, uid) VALUES ('${sid}', ${uid})`)
  return {uid, sid}
}

const call = async (who, method, path, body) => {
  const rsp = await fetch(API + path, {method,
    headers: {...who.sid && {cookie: `sid=${who.sid}`},
      'content-type': 'application/json'},
    body: body && JSON.stringify(body)})
  const text = await rsp.text()
  let json = null
  try {json = JSON.parse(text)} catch (e) {}
  return {status: rsp.status, json, text}
}

const b64 = hex => Buffer.from(hex, 'hex').toString('base64')

// A version of `bytes` from start to held: begin, a PUT a piece, done.
// `lie` puts other bytes than the pieces describe, to be refused.
async function save(who, bytes,
  {id = randomUUID(), lie = null, kind = 'sample'} = {}) {
  const {hash, pieces} = await piecesOf(new Blob([bytes]))
  const begun = await call(who, 'POST', `/api/assets/${id}/versions`,
    {kind, path: `test/${id}`, hash, size: bytes.length,
      pieces: pieces.join(''), saved: Date.now(), meta: '{}'})

  if (begun.json?.held) return {id, hash, begun, held: true}
  if (!begun.json?.urls) return {id, hash, begun}

  const sent = (lie ?? bytes)
  const puts = await Promise.all(begun.json.urls.map((url, i) =>
    fetch(url, {method: 'PUT', body: sent.subarray(i * (8 << 20),
      (i + 1) * (8 << 20)), headers: {'x-amz-checksum-sha256': b64(pieces[i])}})
      .then(r => r.status)))

  const fin = await call(who, 'POST', `/api/uploads/${begun.json.upload}/done`)
  return {id, hash, begun, puts, fin, held: !!fin.json?.held}
}

async function read(who, hash) {
  const r = await call(who, 'GET', `/api/blobs/${hash}`)
  if (!r.json?.url) return {status: r.status, text: r.text}
  const got = await fetch(r.json.url)
  return {status: got.status, bytes: Buffer.from(await got.arrayBuffer())}
}


const one = account('test-one'), two = account('test-two')

try {
  console.log('an upload')
  const small = randomBytes(1000)
  const a = await save(one, small)
  check('begun with one URL', a.begun.json?.urls?.length == 1,
    a.begun.text.slice(0, 200))
  check('...put', a.puts?.every(s => s == 200), String(a.puts))
  check('...and done, held', a.held, a.fin?.text)

  const back = await read(one, a.hash)
  check('it reads back', back.status == 200 && back.bytes.equals(small),
    `${back.status} ${back.text ?? ''}`)

  const again = await save(one, small, {id: a.id})
  check('the same bytes again are held at once, nothing uploaded',
    again.held && !again.begun.json?.urls)

  const big = randomBytes((20 << 20) + 123)
  const b = await save(one, big)
  check('a long one is a part a piece', b.begun.json?.urls?.length == 3)
  check('...held', b.held, b.fin?.text)
  check('...and reads back whole', (await read(one, b.hash)).bytes
    ?.equals(big))


  console.log('\nanother account')
  const c = await save(two, small)
  check('is told to upload bytes someone else holds', !!c.begun.json?.urls,
    c.begun.text.slice(0, 200))
  check('...and holds them once it has', c.held, c.fin?.text)
  same('...one copy kept, the first', sql(`SELECT COUNT(*) FROM blobs
    WHERE hash = '${a.hash}'`), '1')
  const dup = sign('get', {key: `u/${c.begun.json?.upload}`}).response?.url
  same('...the second dropped from the store', dup &&
    (await fetch(dup)).status, 404)
  check('...which it reads', (await read(two, a.hash)).bytes?.equals(small))

  same('what it does not hold, it cannot read',
    (await read(two, b.hash)).status, 404)


  console.log('\nrefused')
  const lie = await save(two, randomBytes(500), {lie: randomBytes(500)})
  check('bytes that are not the pieces are refused by the store',
    lie.puts?.every(s => s >= 400), String(lie.puts))
  check('...and the version is not added', !lie.held &&
    lie.fin?.status == 400, lie.fin?.text)

  const {pieces} = await piecesOf(new Blob([small]))
  const wrong = await call(two, 'POST', `/api/assets/${randomUUID()}/versions`,
    {kind: 'sample', path: 'test/wrong.wav', hash: 'f'.repeat(64),
      size: 1000, pieces: pieces.join(''), saved: Date.now(), meta: '{}'})
  const put = await fetch(wrong.json.urls[0], {method: 'PUT', body: small,
    headers: {'x-amz-checksum-sha256': b64(pieces[0])}})
  const fin = await call(two, 'POST', `/api/uploads/${wrong.json.upload}/done`)
  check('a name that is not the hash of the pieces is refused',
    put.status == 200 && fin.status == 400, fin.text)

  same('an asset of another account is not written',
    (await save(two, randomBytes(10), {id: a.id})).begun.status, 400)

  const quota = sql(`SELECT value FROM config WHERE name = 'quota'`)
  sql(`UPDATE config SET value = 1 WHERE name = 'quota'`)
  const over = await save(two, randomBytes(2 << 20))
  sql(`UPDATE config SET value = ${quota} WHERE name = 'quota'`)
  check('over quota is refused before anything is uploaded',
    over.begun.status == 400 && /quota/i.test(over.begun.text),
    over.begun.text)



  console.log('\na push')
  const store = new AssetStore('api-test-push')
  const kickBytes = randomBytes(3000)
  await store.put('sample', 'drums/kick.wav', new Blob([kickBytes]))
  await store.addVersion('sample', 'drums/kick.wav', 1000,
    () => new Blob([randomBytes(2000)]))
  await store.put('curve', 'Rise', '{"points":[]}')

  // The browser's own, with this account's cookie instead of the page's
  const http = {
    get: async path => {
      const r = await call(one, 'GET', path)
      if (r.status != 200) throw new Error(r.text)
      return r.json
    },
    bytes: async url => (await fetch(url)).blob(),
    post: async (path, body) => {
      const r = await call(one, 'POST', path, body)
      if (r.status != 200) throw new Error(r.text)
      return r.json
    },
    set: async (path, body) => {
      const r = await call(one, 'PUT', path, body)
      if (r.status != 200) throw new Error(r.text)
    },
    put: async (url, blob, sum) => {
      const r = await fetch(url, {method: 'PUT', body: blob,
        headers: {'x-amz-checksum-sha256': sum}})
      if (!r.ok) throw new Error(`put ${r.status}`)
    },
  }

  same('a library pushed', await push(http, store), 2)
  const kick = await store.get('sample', 'drums/kick.wav')
  same('...its versions on the server, the head the latest',
    sql(`SELECT COUNT(*), MAX(saved) = ${kick.mtime},
      (SELECT head FROM assets WHERE id = '${kick.id}') = '${kick.hash}'
      FROM versions WHERE asset = '${kick.id}'`), '2\t1\t1')
  same('...and clean', (await store.dirty()).length, 0)


  console.log('\nanother device')
  const other = new AssetStore('api-test-pull')
  other.remote = hash => fetchBlob(http, hash)
  const rev = await pull(http, other, 0)
  check('pulls what was pushed, by id', (await other.get('sample',
    'drums/kick.wav'))?.id == kick.id && 0 < rev)
  check('...with its version', (await other.versions('sample',
    'drums/kick.wav')).some(v => v.stamp == 1000))
  check('...and reads its bytes from the store', Buffer.from(await (await
    other.load('sample', 'drums/kick.wav')).arrayBuffer()).equals(kickBytes))
  same('...pulled again, nothing more', (await http.get(
    `/api/assets?since=${rev}`)).assets?.length ?? 0, 0)


  console.log('\nmoved and deleted')
  await store.move('sample', 'drums/kick.wav', 'kit/kick.wav')
  await store.remove('curve', 'Rise')
  const rise = await http.get('/api/assets?since=0')
  const riseId = rise.assets.find(x => x.path == 'Rise').id
  await push(http, store)

  same('the server has the move and the deletion', sql(`SELECT path, deleted
    FROM assets WHERE id IN ('${kick.id}', '${riseId}') ORDER BY deleted`),
    'kit/kick.wav\t0\nRise\t1')
  same('...the deleted one`s saves gone', sql(`SELECT COUNT(*) FROM versions
    WHERE asset = '${riseId}'`), '0')
  same('...and its bytes no longer held', sql(`SELECT COUNT(*) FROM holds h
    JOIN blobs b ON b.hash = h.hash WHERE h.uid = ${one.uid}
    AND b.size = ${Buffer.byteLength('{"points":[]}')}`), '0')

  await pull(http, other, rev)
  check('the other device moves it', (await other.get('sample',
    'kit/kick.wav'))?.id == kick.id)
  check('...and deletes it', !await other.get('curve', 'Rise'))


  console.log('\nshares')
  const anyone = {}
  await store.put('project', 'Song.skwerl', '{"components":{}}')
  await push(http, store)
  const song   = await store.get('project', 'Song.skwerl')
  const kicked = await store.get('sample', 'kit/kick.wav')
  const manifest = JSON.stringify([{id: kicked.id, kind: 'sample',
    path: kicked.path, hash: kicked.hash}])
  const publish = (who, body) => call(who, 'POST', '/api/shares',
    {asset: song.id, hash: song.hash, manifest, ...body})

  const pub = await publish(one)
  const code = pub.json?.code
  check('a project published has a code', /^[0-9A-Za-z]{8}$/.test(code),
    pub.text)
  same('...the same one published again', (await publish(one)).json?.code,
    code)
  same('...each publish a snapshot', sql(`SELECT COUNT(*) FROM snapshots
    WHERE share = '${code}'`), '2')
  same('...listed as the account`s', (await call(one, 'GET', '/api/shares'))
    .json?.map(s => s.code), [code])

  const seen = await call(anyone, 'GET', `/api/shares/${code}`)
  check('anyone reads what it shows', seen.status == 200 &&
    seen.json.hash == song.hash && seen.json.path == 'Song.skwerl' &&
    seen.json.by == 'test-one', seen.text)
  same('...its manifest', JSON.parse(seen.json.manifest ?? 'null'),
    JSON.parse(manifest))

  const shared = async hash => {
    const r = await call(anyone, 'GET', `/api/shares/${code}/blobs/${hash}`)
    if (!r.json?.url) return {status: r.status}
    return {bytes: Buffer.from(await (await fetch(r.json.url)).arrayBuffer())}
  }
  check('...and the bytes it needs', (await shared(kicked.hash)).bytes
    ?.equals(kickBytes))
  check('...the project`s too', (await shared(song.hash)).bytes?.toString()
    == '{"components":{}}')
  same('...and no others', (await shared(b.hash)).status, 404)

  same('another account`s project is not published',
    (await publish(two)).status, 400)
  const unheld = await publish(one, {manifest: JSON.stringify([{id: a.id,
    kind: 'sample', path: 'x', hash: 'e'.repeat(64)}])})
  check('bytes the account does not hold are refused',
    unheld.status == 400 && /synced/.test(unheld.text), unheld.text)

  await store.remove('sample', 'kit/kick.wav')
  await push(http, store)
  same('an asset deleted, its bytes are held while shared', sql(`SELECT
    COUNT(*) FROM holds WHERE uid = ${one.uid} AND hash = '${kicked.hash}'`),
    '1')
  check('...and read', (await shared(kicked.hash)).bytes?.equals(kickBytes))

  same('a share is not taken down by another account',
    (await call(two, 'DELETE', `/api/shares/${code}`)).status, 404)
  same('...but by its own', (await call(one, 'DELETE',
    `/api/shares/${code}`)).status, 200)
  same('...gone', (await call(anyone, 'GET', `/api/shares/${code}`)).status,
    404)
  same('...its bytes with it', (await shared(kicked.hash)).status, 404)
  same('...and the hold on what only it needed', sql(`SELECT COUNT(*) FROM
    holds WHERE uid = ${one.uid} AND hash = '${kicked.hash}'`), '0')


  console.log('\nremixed')
  {
    // One's: a sample, in a project, published
    const xBytes = randomBytes((2 << 20) + 7)
    const x = await save(one, xBytes)
    const p = await save(one, Buffer.from(JSON.stringify({components:
      {s: {type: 'Sampler', data: {src: `asset:sample/${x.id}`}}}})),
      {kind: 'project'})
    const code = (await call(one, 'POST', '/api/shares', {asset: p.id,
      hash: p.hash, manifest: JSON.stringify([{id: x.id, kind: 'sample',
        path: `test/${x.id}`, hash: x.hash}])})).json?.code
    const remix = () => call(two, 'POST', `/api/shares/${code}/remix`,
      {path: 'Mine.skwerl'})
    const projects = () => sql(`SELECT COUNT(*) FROM assets
      WHERE uid = ${two.uid} AND kind = 'project'`)

    const before = projects()
    const quota  = sql(`SELECT value FROM config WHERE name = 'quota'`)
    sql(`UPDATE config SET value = 1 WHERE name = 'quota'`)
    const over = await remix()
    sql(`UPDATE config SET value = ${quota} WHERE name = 'quota'`)
    check('a remix needs room for all it uses', over.status == 400 &&
      /quota/i.test(over.text), over.text)
    check('...or nothing of it is made', projects() == before &&
      sql(`SELECT COUNT(*) FROM refs WHERE uid = ${two.uid}`) == '0')

    const q = (await remix()).json?.id
    check('remixed, a project of its own', /^[0-9a-f-]{36}$/.test(q) &&
      q != p.id, q)
    same('...the very bytes it was shared as, nothing uploaded',
      sql(`SELECT head FROM assets WHERE id = '${q}'
        AND uid = ${two.uid}`), p.hash)
    same('...from the share', sql(`SELECT JSON_VALUE(meta, '$.from')
      FROM versions WHERE asset = '${q}'`), code)
    check('...pulled as the account`s', (await call(two, 'GET',
      '/api/assets?since=0')).json.assets.some(a => a.id == q))
    same('a ref on what it uses, through it',
      (await call(two, 'GET', '/api/refs')).json?.map(r =>
        [r.project, r.id, r.hash]), [[q, x.id, x.hash]])
    check('...read as its own', (await read(two, x.hash)).bytes
      ?.equals(xBytes))

    const use = (await call(two, 'GET', '/api/usage')).json
    check('both pay', +use?.used >= xBytes.length && sql(`SELECT COUNT(*)
      FROM holds WHERE hash = '${x.hash}'`) == '2', JSON.stringify(use))
    same('...the remix`s cost shown, and what deleting it frees',
      use?.projects?.map(r => [r.project, +r.size, +r.frees]),
      [[q, xBytes.length, xBytes.length]])

    await call(one, 'DELETE', `/api/shares/${code}`)
    await call(one, 'PUT', `/api/assets/${p.id}`, {path: 'p', deleted: true})
    await call(one, 'PUT', `/api/assets/${x.id}`, {path: 'x', deleted: true})
    check('its owner deleting it, the project and the share, it lives on ' +
      'through the ref', (await read(two, x.hash)).bytes?.equals(xBytes) &&
      sql(`SELECT COUNT(*) FROM holds WHERE uid = ${one.uid}
        AND hash = '${x.hash}'`) == '0')

    await call(two, 'PUT', `/api/assets/${q}`, {path: 'q', deleted: true})
    check('the remix deleted, its refs go and the bytes they held',
      sql(`SELECT COUNT(*) FROM refs WHERE project = '${q}'`) == '0' &&
      sql(`SELECT COUNT(*) FROM holds WHERE hash = '${x.hash}'`) == '0')
    same('...and its cost', (await call(two, 'GET', '/api/usage')).json
      ?.projects ?? [], [])
  }


  console.log('\nswept')
  {
    const leftBytes = randomBytes(700)
    const left = await piecesOf(new Blob([leftBytes]))
    const begun = (await call(two, 'POST',
      `/api/assets/${randomUUID()}/versions`, {kind: 'sample',
        path: 'test/left.wav', hash: left.hash, size: 700,
        pieces: left.pieces.join(''), saved: Date.now(), meta: '{}'})).json
    await fetch(begun.urls[0], {method: 'PUT', body: leftBytes,
      headers: {'x-amz-checksum-sha256': b64(left.pieces[0])}})

    const loneBytes = randomBytes(900)
    const lone      = await save(two, loneBytes)
    const loneKey   = sql(`SELECT s3key FROM blobs WHERE hash = '${lone.hash}'`)
    await call(two, 'PUT', `/api/assets/${lone.id}`, {path: 'x', deleted: true})
    const unheld = () => sql(`SELECT unheld IS NOT NULL FROM blobs
      WHERE hash = '${lone.hash}'`)

    sweep()
    check('bytes no one holds are kept through the grace, its clock started',
      unheld() == '1' && await stored(loneKey))
    check('...and an upload begun just now', await stored(`u/${begun.upload}`))

    const again = await save(two, loneBytes)
    check('held again, a second upload of them is dropped once checked',
      again.held && !await stored(`u/${again.begun.json?.upload}`) &&
      await stored(loneKey), again.fin?.text)
    sweep()
    same('...and the clock stopped', unheld(), '0')

    await call(two, 'PUT', `/api/assets/${again.id}`,
      {path: 'x', deleted: true})
    sweep()
    sql(`UPDATE blobs SET unheld = NOW() - INTERVAL 2 DAY
      WHERE hash = '${lone.hash}'`)
    sql(`UPDATE uploads SET created = NOW() - INTERVAL 2 DAY
      WHERE id = '${begun.upload}'`)
    sweep()
    check('past the grace, the bytes are gone', sql(`SELECT COUNT(*) FROM blobs
      WHERE hash = '${lone.hash}'`) == '0' && !await stored(loneKey))
    check('...and so is the upload', sql(`SELECT COUNT(*) FROM uploads
      WHERE id = '${begun.upload}'`) == '0' &&
      !await stored(`u/${begun.upload}`))
  }

} finally {
  // The accounts, and every byte they left that nothing else holds -- in the
  // store as well as in the database.  Their uploads first: the rows go with
  // the accounts, and the objects would be left with nothing naming them.
  for (const [key] of rows(`SELECT u.s3key FROM uploads u JOIN users s
      ON s.id = u.uid WHERE s.email LIKE 'test-%@skwerl.invalid'`))
    sign('drop', {key})
  sql(`DELETE FROM users WHERE email LIKE 'test-%@skwerl.invalid'`)

  sql(`UPDATE blobs SET unheld = NOW() - INTERVAL 2 DAY
    WHERE hash NOT IN (SELECT hash FROM holds)`)
  sweep()
}

done('api')
