// The server end to end, over HTTP: JmpAPI, its procedures, api/sign.js and
// MinIO -- verified uploads, hidden dedup, the library, holds from blob tables,
// scratch, shares and the sweep (see docs/Storage.md, The server).  Needs the
// services running (api/README.md), so it lives here and not in test/, which
// runs anywhere.  Two throwaway accounts are made in the database, with a
// session each, and dropped at the end.
//
//   node api/test.mjs
import 'fake-indexeddb/auto'
import {randomUUID, randomBytes} from 'crypto'
import {spawnSync} from 'child_process'
import {fileURLToPath} from 'url'
import {piecesOf} from '../src/engine/blobHash.js'
import {LibraryStore} from '../src/engine/LibraryStore.js'
import {Sync} from '../src/engine/sync.js'
import {check, same, done} from '../test/lib/check.js'
import {sql, rows, sign} from './tools.mjs'

// What it said of itself, which is only ever trouble
const sweep = (...args) => spawnSync('node',
  [fileURLToPath(new URL('sweep.js', import.meta.url)), ...args, '--only',
    'test-%@skwerl.invalid'], {encoding: 'utf8'}).stderr

// Whether S3 has an object
const stored = async key => (await fetch(sign('get', {key}).response.url))
  .status == 200

const API = 'http://127.0.0.1:7000'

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

// A blob from start to held: begin, a PUT a piece, done.  `lie` puts other
// bytes than the pieces describe, to be refused.
async function upload(who, bytes, {lie = null} = {}) {
  const {hash, pieces} = await piecesOf(new Blob([bytes]))
  const begun = await call(who, 'POST', '/api/blobs',
    {hash, size: bytes.length, pieces: pieces.join('')})

  if (begun.json?.held) return {hash, begun, held: true}
  if (!begun.json?.urls) return {hash, begun}

  const sent = lie ?? bytes
  const puts = await Promise.all(begun.json.urls.map((url, i) =>
    fetch(url, {method: 'PUT', body: sent.subarray(i * (8 << 20),
      (i + 1) * (8 << 20)), headers: {'x-amz-content-sha256': pieces[i]}})
      .then(r => r.status)))

  const fin = await call(who, 'POST', `/api/uploads/${begun.json.upload}/done`)
  return {hash, begun, puts, fin, held: !!fin.json?.held}
}

async function read(who, path) {
  const r = await call(who, 'GET', path)
  if (!r.json?.url) return {status: r.status, text: r.text}
  const got = await fetch(r.json.url)
  return {status: got.status, bytes: Buffer.from(await got.arrayBuffer())}
}

const blob  = (who, hash) => read(who, `/api/blobs/${hash}`)

// A document listing `hashes` in its blob table
const doc = (...hashes) => JSON.stringify({blobs: Object.fromEntries(
  hashes.map(h => [h, {kind: 'sample', name: 'x.wav'}])),
  components: {s: {data: {src: hashes.map(h => `blob:${h}`)}}}})

const entry = (who, id, fields) => call(who, 'PUT', `/api/library/${id}`,
  {path: `test/${id}`, kind: 'project', ...fields})

const save = (who, id, json, fields) => call(who, 'POST',
  `/api/library/${id}/versions`, {version: randomUUID(), saved: Date.now(),
    json, ...fields})

const holds = (who, hash) => sql(`SELECT COUNT(*) FROM holds
  WHERE uid = ${who.uid} AND hash = '${hash}'`) == '1'

function quota(mb, fn) {
  const was = sql(`SELECT value FROM config WHERE name = 'quota'`)
  sql(`UPDATE config SET value = ${mb} WHERE name = 'quota'`)
  return fn().finally(() =>
    sql(`UPDATE config SET value = ${was} WHERE name = 'quota'`))
}


const one = account('test-one'), two = account('test-two'), anyone = {}

try {
  console.log('an upload')
  const small = randomBytes(1000)
  const a = await upload(one, small)
  check('begun with one URL', a.begun.json?.urls?.length == 1,
    a.begun.text.slice(0, 200))
  check('...put', a.puts?.every(s => s == 200), String(a.puts))
  check('...and done, held', a.held, a.fin?.text)
  check('it reads back', (await blob(one, a.hash)).bytes?.equals(small))
  check('the same bytes again are held at once, nothing uploaded',
    (await upload(one, small)).held)

  const big = randomBytes((20 << 20) + 123)
  const b = await upload(one, big)
  check('a long one is a part a piece', b.begun.json?.urls?.length == 3)
  check('...held', b.held, b.fin?.text)
  check('...and reads back whole', (await blob(one, b.hash)).bytes
    ?.equals(big))


  console.log('\nanother account')
  const c = await upload(two, small)
  check('is told to upload bytes someone else holds', !!c.begun.json?.urls,
    c.begun.text.slice(0, 200))
  check('...and holds them once it has', c.held, c.fin?.text)
  same('...one copy kept, the first', sql(`SELECT COUNT(*) FROM blobs
    WHERE hash = '${a.hash}'`), '1')
  check('...the second dropped from the store',
    !await stored(`u/${c.begun.json?.upload}`))
  same('what it does not hold, it cannot read',
    (await blob(two, b.hash)).status, 404)


  console.log('\nrefused')
  const lie = await upload(two, randomBytes(500), {lie: randomBytes(500)})
  check('bytes that are not the pieces are refused by the store',
    lie.puts?.every(s => s >= 400), String(lie.puts))
  check('...and nothing is held', !lie.held && lie.fin?.status == 400,
    lie.fin?.text)

  const {pieces} = await piecesOf(new Blob([small]))
  const wrong = await call(two, 'POST', '/api/blobs',
    {hash: 'f'.repeat(64), size: 1000, pieces: pieces.join('')})
  const put = await fetch(wrong.json.urls[0], {method: 'PUT', body: small,
    headers: {'x-amz-content-sha256': pieces[0]}})
  const fin = await call(two, 'POST', `/api/uploads/${wrong.json.upload}/done`)
  check('a name that is not the hash of the pieces is refused',
    put.status == 200 && fin.status == 400, fin.text)

  const over = await quota(1, () => upload(two, randomBytes(2 << 20)))
  check('over quota is refused before anything is uploaded',
    over.begun.status == 400 && /quota/i.test(over.begun.text),
    over.begun.text)


  console.log('\nthe library')
  const kick = randomUUID(), song = randomUUID()
  same('a blob entry', (await entry(one, kick, {kind: 'sample',
    path: 'drums/kick.wav', hash: a.hash})).status, 200)
  same('...not of a blob not held', (await entry(two, randomUUID(),
    {kind: 'sample', hash: b.hash})).status, 400)
  same('...nor another account`s entry', (await entry(two, kick,
    {kind: 'sample', hash: a.hash})).status, 400)

  await entry(one, song, {path: 'Song.skwerl'})
  const v1 = await save(one, song, doc(a.hash, b.hash), {saved: 1000})
  same('a document saved', v1.status, 200)
  check('...its blob table held through it', sql(`SELECT COUNT(*) FROM
    version_blobs WHERE uid = ${one.uid}`) == '2')

  same('another account`s document is not saved to',
    (await save(two, song, doc())).status, 404)
  const theirs = randomUUID()
  await entry(two, theirs)
  const unheld = await save(two, theirs, doc(b.hash))
  check('a table listing a blob not held is refused', unheld.status == 400 &&
    /not held/.test(unheld.text), unheld.text)
  const bad = await save(two, theirs, '{"blobs": {"nope": {}}}')
  check('...and one that is not a blob table', bad.status == 400 &&
    /blob table/.test(bad.text), bad.text)
  same('...and what is not JSON', (await save(two, theirs, '{')).status, 400)
  same('a blob entry has no versions', (await save(one, kick, doc()))
    .status, 404)

  const v2 = {version: randomUUID(), saved: 2000, json: doc(a.hash)}
  await call(one, 'POST', `/api/library/${song}/versions`, v2)
  same('the head is the latest saved', sql(`SELECT head FROM library
    WHERE id = '${song}'`), v2.version)
  same('...the same version twice is nothing', (await call(one, 'POST',
    `/api/library/${song}/versions`, v2)).status, 200)

  const pulled = (await call(one, 'GET', '/api/library?since=0')).json
  same('pulled: the entries', pulled?.entries?.map(e => e.path).sort(),
    ['Song.skwerl', 'drums/kick.wav'])
  same('...each document`s version ids', pulled?.versions?.map(v => +v.saved)
    .sort(), [1000, 2000])
  same('...pulled again, nothing more', (await call(one, 'GET',
    `/api/library?since=${pulled.rev}`)).json.entries?.length ?? 0, 0)
  same('a version read when wanted', (await call(one, 'GET',
    `/api/versions/${v2.version}`)).json?.json, v2.json)
  same('...not another account`s', (await call(two, 'GET',
    `/api/versions/${v2.version}`)).status, 404)

  await entry(one, kick, {kind: 'sample', path: 'kit/kick.wav',
    hash: a.hash})
  same('moved', sql(`SELECT path FROM library WHERE id = '${kick}'`),
    'kit/kick.wav')
  await entry(one, song, {path: 'Song.skwerl', deleted: true})
  check('a document deleted: a tombstone, its versions gone',
    sql(`SELECT deleted FROM library WHERE id = '${song}'`) == '1' &&
    sql(`SELECT COUNT(*) FROM versions WHERE entry = '${song}'`) == '0')
  same('...and their holds', sql(`SELECT COUNT(*) FROM version_blobs
    WHERE uid = ${one.uid}`), '0')
  same('...pulled', (await call(one, 'GET', `/api/library?since=${
    pulled.rev}`)).json.entries?.map(e => [e.id, +e.deleted]),
    [[kick, 0], [song, 1]])


  console.log('\nscratch')
  const s = randomUUID()
  same('backed up', (await call(one, 'PUT', `/api/scratch/${s}`,
    {json: doc(b.hash)})).status, 200)
  check('...holding its table', sql(`SELECT COUNT(*) FROM scratch_blobs
    WHERE scratch = '${s}' AND hash = '${b.hash}'`) == '1')
  await call(one, 'PUT', `/api/scratch/${s}`, {json: doc(a.hash)})
  check('...what it no longer lists, let go', sql(`SELECT GROUP_CONCAT(hash)
    FROM scratch_blobs WHERE scratch = '${s}'`) == a.hash)
  same('listed, for Recover', (await call(one, 'GET', '/api/scratch'))
    .json?.map(x => x.id), [s])
  same('...read back', (await call(one, 'GET', `/api/scratch/${s}`))
    .json?.json, doc(a.hash))
  same('...not by another account', (await call(two, 'PUT',
    `/api/scratch/${s}`, {json: doc()})).status, 400)
  await call(one, 'DELETE', `/api/scratch/${s}`)
  same('...dropped, with its holds', sql(`SELECT COUNT(*) FROM scratch_blobs
    WHERE scratch = '${s}'`), '0')


  console.log('\nshares')
  const xBytes = randomBytes((2 << 20) + 7)
  const x = await upload(one, xBytes)
  const shared = doc(x.hash)
  const pub = await call(one, 'POST', '/api/shares',
    {name: 'Song', json: shared})
  const code = pub.json?.code
  check('a project shared has a code', /^[0-9A-Za-z]{8}$/.test(code),
    pub.text)
  check('...a new one each time', (await call(one, 'POST', '/api/shares',
    {name: 'Song', json: shared})).json?.code != code)
  same('...listed as the account`s', (await call(one, 'GET', '/api/shares'))
    .json?.length, 2)
  same('...not listing a blob not held', (await call(two, 'POST',
    '/api/shares', {name: 'x', json: doc(x.hash)})).status, 400)

  const seen = await call(anyone, 'GET', `/api/shares/${code}`)
  check('anyone reads the copy', seen.status == 200 &&
    seen.json.json == shared && seen.json.name == 'Song' &&
    seen.json.by == 'test-one', seen.text)
  const through = hash => read(anyone, `/api/shares/${code}/blobs/${hash}`)
  check('...and the blobs it lists', (await through(x.hash)).bytes
    ?.equals(xBytes))
  same('...and no others', (await through(b.hash)).status, 404)


  console.log('\nremixed')
  const mine = randomUUID()
  await entry(two, mine, {path: 'Mine.skwerl'})
  same('a copy saved listing a share`s blobs needs the share',
    (await save(two, mine, shared)).status, 400)
  const full = await quota(1, () => save(two, mine, shared, {share: code}))
  check('...and room for them', full.status == 400 &&
    /quota/i.test(full.text), full.text)
  same('...with both, saved', (await save(two, mine, shared, {share: code}))
    .status, 200)
  check('...now held by the remixer: both pay', holds(two, x.hash) &&
    holds(one, x.hash))
  check('...and read as its own', (await blob(two, x.hash)).bytes
    ?.equals(xBytes))

  for (const s of (await call(one, 'GET', '/api/shares')).json)
    await call(one, 'DELETE', `/api/shares/${s.code}`)
  same('shares taken down, gone', (await call(anyone, 'GET',
    `/api/shares/${code}`)).status, 404)
  same('...their holds with them', sql(`SELECT COUNT(*) FROM share_blobs
    WHERE uid = ${one.uid}`), '0')
  check('...and the remix whole', (await blob(two, x.hash)).bytes
    ?.equals(xBytes))
  same('a share is not taken down by another account', (await call(two,
    'DELETE', `/api/shares/${code}`)).status, 404)

  const use = (await call(two, 'GET', '/api/usage')).json
  check('usage: what it holds', +use?.used == sql(`SELECT SUM(size)
    FROM blobs WHERE hash IN (SELECT hash FROM holds WHERE uid = ${two.uid})`)
    && +use.used >= xBytes.length, JSON.stringify(use))


  console.log('\nsynced')
  {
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
  }


  console.log('\nswept')
  {
    // A document saved every ten minutes for two days
    const d = randomUUID(), t0 = Date.now()
    await entry(one, d)
    for (let t = 0; t < 2 * 24 * 3600e3; t += 600e3)
      await call(one, 'POST', `/api/library/${d}/versions`,
        {version: randomUUID(), saved: t0 - t, json: doc()})
    const count = () => +sql(`SELECT COUNT(*) FROM versions
      WHERE entry = '${d}'`)
    const before = (await call(one, 'GET', '/api/library?since=0')).json.rev

    sweep()
    check('versions thinned', count() < 60 && 30 < count(), count())
    same('...the head kept', sql(`SELECT saved FROM versions v JOIN library l
      ON l.head = v.id WHERE l.id = '${d}'`), String(t0))
    same('...and the others told', (await call(one, 'GET',
      `/api/library?since=${before}`)).json.versions?.length, count())

    const leftBytes = randomBytes(700)
    const left = await piecesOf(new Blob([leftBytes]))
    const begun = (await call(two, 'POST', '/api/blobs', {hash: left.hash,
      size: 700, pieces: left.pieces.join('')})).json
    await fetch(begun.urls[0], {method: 'PUT', body: leftBytes,
      headers: {'x-amz-content-sha256': left.pieces[0]}})

    const loneBytes = randomBytes(900)
    const lone      = await upload(two, loneBytes)
    const loneKey   = sql(`SELECT s3key FROM blobs WHERE hash = '${lone.hash}'`)
    const unheld = () => sql(`SELECT unheld IS NOT NULL FROM blobs
      WHERE hash = '${lone.hash}'`)

    sweep()
    check('an upload nothing lists is held through the grace',
      holds(two, lone.hash) && unheld() == '0')
    sql(`UPDATE uploaded SET created = NOW() - INTERVAL 2 DAY
      WHERE hash = '${lone.hash}'`)
    sweep()
    check('...then not, and kept through the grace, its clock started',
      !holds(two, lone.hash) && unheld() == '1' && await stored(loneKey))
    check('...and an upload begun just now', await stored(`u/${begun.upload}`))

    const again = await upload(two, loneBytes)
    check('held again, a second upload of them is dropped once checked',
      again.held && !await stored(`u/${again.begun.json?.upload}`) &&
      await stored(loneKey), again.fin?.text)
    sweep()
    same('...and the clock stopped', unheld(), '0')

    sql(`UPDATE uploaded SET created = NOW() - INTERVAL 2 DAY
      WHERE hash = '${lone.hash}'`)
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

    sql(`DELETE FROM version_blobs WHERE uid = ${two.uid}`)
    const lost = !holds(two, x.hash), said = sweep('--check')
    check('--check puts back a hold gone missing', lost &&
      /1 holds were missing/.test(said) && holds(two, x.hash), said.trim())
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
