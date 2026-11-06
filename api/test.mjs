// The library's upload path end to end, over HTTP: JmpAPI, its procedures,
// api/sign.js and MinIO -- what docs/Storage.md calls verified uploads and
// hidden dedup.  Needs the services running (api/README.md), so it lives here
// and not in test/, which runs anywhere.  Two throwaway accounts are made in
// the database, with a session each, and dropped at the end.
//
//   node api/test.mjs
import 'fake-indexeddb/auto'
import {readFileSync} from 'fs'
import {execFileSync} from 'child_process'
import {fileURLToPath} from 'url'
import {randomUUID, randomBytes} from 'crypto'
import {piecesOf} from '../src/engine/blobHash.js'
import {AssetStore} from '../src/engine/AssetStore.js'
import {push, pull, fetchBlob} from '../src/engine/sync.js'
import {check, same, done} from '../test/lib/check.js'

const API  = 'http://127.0.0.1:7000'
const pass = /db-pass: *"?([^"\n]*)"?/.exec(
  readFileSync(new URL('local.yaml', import.meta.url), 'utf8'))[1]

const sql = q => execFileSync('mariadb', ['-h', '127.0.0.1', '-u', 'skwerl',
  `-p${pass}`, 'skwerl', '-N', '-e', q], {encoding: 'utf8'}).trim()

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
    headers: {cookie: `sid=${who.sid}`, 'content-type': 'application/json'},
    body: body && JSON.stringify(body)})
  const text = await rsp.text()
  let json = null
  try {json = JSON.parse(text)} catch (e) {}
  return {status: rsp.status, json, text}
}

const b64 = hex => Buffer.from(hex, 'hex').toString('base64')

// What the store holds, run as JmpAPI runs it, with what api/run.sh gives it
const env = Object.fromEntries(readFileSync(new URL('s3.env', import.meta.url),
  'utf8').split('\n').filter(l => l.includes('=')).map(l => l.split(/=(.*)/)))
const sign = (act, input) => JSON.parse(execFileSync('node',
  [fileURLToPath(new URL('sign.js', import.meta.url)), act],
  {input: JSON.stringify(input), env: {...process.env, ...env}}))

// A version of `bytes` from start to held: begin, a PUT a piece, done.
// `lie` puts other bytes than the pieces describe, to be refused.
async function save(who, bytes, {id = randomUUID(), lie = null} = {}) {
  const {hash, pieces} = await piecesOf(new Blob([bytes]))
  const begun = await call(who, 'POST', `/api/assets/${id}/versions`,
    {kind: 'sample', path: `test/${id}.wav`, hash, size: bytes.length,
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

} finally {
  // The accounts, and every byte they left that nothing else holds -- in the
  // store as well as in the database
  sql(`DELETE FROM users WHERE email LIKE 'test-%@skwerl.invalid'`)

  const keys = sql(`SELECT s3key FROM uploads WHERE uid NOT IN
      (SELECT id FROM users) UNION SELECT s3key FROM blobs
      WHERE hash NOT IN (SELECT hash FROM holds)`)
  for (const key of keys.split('\n').filter(Boolean)) sign('drop', {key})

  sql(`DELETE FROM uploads WHERE uid NOT IN (SELECT id FROM users)`)
  sql(`DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM holds)`)
}

done('api')
