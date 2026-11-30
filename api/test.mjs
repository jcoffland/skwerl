// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The server end to end, over HTTP: JmpAPI, its procedures, api/sign.js and
// MinIO -- verified uploads, hidden dedup, the library, holds from what each
// write lists, scratch, shares and the sweep (see docs/Storage.md, The
// server).  Needs the services running (api/README.md), so it lives here and
// not in test/, which runs anywhere.  Two throwaway accounts are made in the
// database, with a session each, and dropped at the end.
//
// Nothing of the app's: a blob is named here as the vectors say (see
// api/hash-vectors.json), and the app's own sync against this server is
// test/sync-server.mjs.
//
//   node api/test.mjs
import {readFileSync} from 'fs'
import {createHash, randomUUID, randomBytes} from 'crypto'
import {check, same, done} from '../test/lib/check.js'
import {sql, sign} from './tools.mjs'
import {account, call, sweep, stored, cleanup} from './testlib.mjs'

// A blob's name by the rule (docs/Storage.md, Hashing), checked against the
// vectors the app checks its own against
const spec  = JSON.parse(readFileSync(new URL('hash-vectors.json',
  import.meta.url), 'utf8'))
const PIECE = spec.piece
const sha   = b => createHash('sha256').update(b).digest()

function piecesOf(bytes) {
  const n    = Math.max(1, Math.ceil(bytes.length / PIECE))
  const list = Array.from({length: n},
    (_, i) => sha(bytes.subarray(i * PIECE, (i + 1) * PIECE)))
  return {hash: sha(Buffer.concat(list)).toString('hex'),
    pieces: list.map(h => h.toString('hex'))}
}


// A blob from start to held: begin, a PUT a piece, done.  `lie` puts other
// bytes than the pieces describe, to be refused.
async function upload(who, bytes, {lie = null} = {}) {
  const {hash, pieces} = piecesOf(bytes)
  const begun = await call(who, 'POST', '/api/blobs',
    {hash, size: bytes.length, pieces: pieces.join('')})

  if (begun.json?.held) return {hash, begun, held: true}
  if (!begun.json?.urls) return {hash, begun}

  const sent = lie ?? bytes
  const puts = await Promise.all(begun.json.urls.map((url, i) =>
    fetch(url, {method: 'PUT', body: sent.subarray(i * PIECE,
      (i + 1) * PIECE), headers: {'x-amz-content-sha256': pieces[i]}})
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

// ...and what a write of it says it uses, as the app sends it: the server
// reads no document
const uses = json => JSON.stringify(Object.keys(JSON.parse(json).blobs))

const entry = (who, id, fields) => call(who, 'PUT', `/api/library/${id}`,
  {path: `test/${id}`, kind: 'project', ...fields})

const save = (who, id, json, fields) => call(who, 'POST',
  `/api/library/${id}/versions`, {version: randomUUID(), saved: Date.now(),
    json, ...fields, blobs: fields?.blobs ?? uses(json)})

const holds = (who, hash) => sql(`SELECT COUNT(*) FROM holds
  WHERE uid = ${who.uid} AND hash = '${hash}'`) == '1'

function quota(mb, fn) {
  const was = sql(`SELECT value FROM config WHERE name = 'quota'`)
  sql(`UPDATE config SET value = ${mb} WHERE name = 'quota'`)
  return fn().finally(() =>
    sql(`UPDATE config SET value = ${was} WHERE name = 'quota'`))
}


console.log('the name')
for (const v of spec.vectors)
  same(`${v.size} bytes`, piecesOf(Buffer.from(Uint8Array.from({length: v.size},
    (_, i) => (i * 31 + (i >>> 8) * 7 + (i >>> 16) * 13) & 255))),
  {hash: v.hash, pieces: v.pieces})


const one = account('test-one'), two = account('test-two'), anyone = {}

try {
  console.log('\nan upload')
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

  const {pieces} = piecesOf(small)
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
  check('...the blobs it lists held through it', sql(`SELECT COUNT(*) FROM
    version_blobs WHERE uid = ${one.uid}`) == '2')

  same('another account`s document is not saved to',
    (await save(two, song, doc())).status, 404)
  const theirs = randomUUID()
  await entry(two, theirs)
  const unheld = await save(two, theirs, doc(b.hash))
  check('a save listing a blob not held is refused', unheld.status == 400 &&
    /not held/.test(unheld.text), unheld.text)
  const bad = await save(two, theirs, doc(), {blobs: '["nope"]'})
  check('...and a list that is not of blobs', bad.status == 400 &&
    /list of blobs/.test(bad.text), bad.text)
  same('...or not a list', (await save(two, theirs, doc(), {blobs: '['}))
    .status, 400)
  same('the document itself is not read', (await save(two, theirs, '{',
    {blobs: '[]'})).status, 200)
  same('a blob entry has no versions', (await save(one, kick, doc()))
    .status, 404)

  const v2 = {version: randomUUID(), saved: 2000, json: doc(a.hash),
    blobs: uses(doc(a.hash))}
  await call(one, 'POST', `/api/library/${song}/versions`, v2)
  same('the same version twice is nothing', (await call(one, 'POST',
    `/api/library/${song}/versions`, v2)).status, 200)

  const pulled = (await call(one, 'GET', '/api/library?since=0')).json
  same('pulled: the entries', pulled?.entries?.map(e => e.path).sort(),
    ['Song.skwerl', 'drums/kick.wav'])
  check('...no head: which version is current is the app`s',
    pulled?.entries?.every(e => !('head' in e)))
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
  const back = json => ({json, blobs: uses(json), name: 'Song'})
  same('backed up', (await call(one, 'PUT', `/api/scratch/${s}`,
    back(doc(b.hash)))).status, 200)
  check('...holding its table', sql(`SELECT COUNT(*) FROM scratch_blobs
    WHERE scratch = '${s}' AND hash = '${b.hash}'`) == '1')
  await call(one, 'PUT', `/api/scratch/${s}`, back(doc(a.hash)))
  check('...what it no longer lists, let go', sql(`SELECT GROUP_CONCAT(hash)
    FROM scratch_blobs WHERE scratch = '${s}'`) == a.hash)
  same('listed, for Recover, by the name it was sent with',
    (await call(one, 'GET', '/api/scratch')).json?.map(x => [x.id, x.name]),
    [[s, 'Song']])
  same('...read back', (await call(one, 'GET', `/api/scratch/${s}`))
    .json?.json, doc(a.hash))
  same('...not by another account', (await call(two, 'PUT',
    `/api/scratch/${s}`, back(doc()))).status, 400)
  await call(one, 'DELETE', `/api/scratch/${s}`)
  same('...dropped, with its holds', sql(`SELECT COUNT(*) FROM scratch_blobs
    WHERE scratch = '${s}'`), '0')


  console.log('\nshares')
  const xBytes = randomBytes((2 << 20) + 7)
  const x = await upload(one, xBytes)
  const shared = doc(x.hash)
  const pub = await call(one, 'POST', '/api/shares',
    {name: 'Song', json: shared, blobs: uses(shared)})
  const code = pub.json?.code
  check('a project shared has a code', /^[0-9A-Za-z]{8}$/.test(code),
    pub.text)
  check('...a new one each time', (await call(one, 'POST', '/api/shares',
    {name: 'Song', json: shared, blobs: uses(shared)})).json?.code != code)
  same('...listed as the account`s', (await call(one, 'GET', '/api/shares'))
    .json?.length, 2)
  same('...not listing a blob not held', (await call(two, 'POST',
    '/api/shares', {name: 'x', json: doc(x.hash), blobs: uses(doc(x.hash))}))
    .status, 400)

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


  console.log('\nswept')
  {
    const leftBytes = randomBytes(700)
    const left = piecesOf(leftBytes)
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
  }

} finally {cleanup()}

done('api')
