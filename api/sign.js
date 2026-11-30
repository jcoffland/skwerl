#!/usr/bin/env node
// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The S3 half of the library store (see docs/Storage.md, The server): run by
// JmpAPI as an `exec` step, an action on the command line, JSON in on stdin
// and JSON out on stdout (see api/library.yaml).  No dependencies -- SigV4 is a
// handful of HMACs.
//
//   begin   {upload, key, size, pieces}  -> replies {upload, urls}
//   finish  {key, hash, size, pieces}    -> continue, or 400
//   get     {key}                        -> replies {url}, a presigned GET
//   drop    {key}                        bytes nothing holds any more, gone
//   setup   the bucket, made if missing (by hand, see api/README.md)
//
// A blob's bytes go straight from the browser to S3, a part per 8MiB piece,
// each part's URL signed with its piece's SHA-256 as `x-amz-content-sha256`,
// so S3 refuses bytes that do not match it.  A part S3 took is then its
// piece, and the blob's name is the hash of those (see src/engine/blobHash.js)
// -- so the name is verified without the bytes coming anywhere near here.
//
// Every upload goes to a key of its own, never to one named by its hash: a
// URL that said whether the hash was new would tell anyone whether a file is
// in someone's library.  The first upload of a hash is that blob; a later one
// is checked and then dropped (Joseph, 2026-11-05: dedup global, never seen) --
// which the database decides, after `finish` (see UploadDone).
//
// S3_ENDPOINT is where this reaches S3, S3_PUBLIC where a browser does --
// through Vite's /s3 in dev -- and a URL is signed for the host and path S3 is
// handed, whichever way it came.  S3_PAYLOAD is how a store wants that header
// signed: `hash`, the piece's hash as the payload (MinIO), or `unsigned`,
// UNSIGNED-PAYLOAD and the body still checked against the header (R2).  Each
// refuses the other's (tested 2026-11-06, docs/Storage.md Open).
import {createHash, createHmac} from 'crypto'

const env = process.env
const S3  = {
  endpoint: env.S3_ENDPOINT,
  public:   env.S3_PUBLIC || env.S3_ENDPOINT,
  region:   env.S3_REGION || 'us-east-1',
  bucket:   env.S3_BUCKET || 'skwerl',
  key:      env.S3_KEY,
  secret:   env.S3_SECRET,
  unsigned: env.S3_PAYLOAD == 'unsigned',
}

const PIECE   = 8 << 20       // as engine/blobHash.js
const EXPIRES = 3600          // s a signed URL is good for

const sha  = data => createHash('sha256').update(data).digest()
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()

// RFC 3986, which is what SigV4 canonicalizes by
const enc = s => encodeURIComponent(s)
  .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
const encPath = path => path.split('/').map(enc).join('/')
const query   = q => Object.entries(q).map(([k, v]) => [enc(k), enc(v)])
  .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  .map(([k, v]) => `${k}=${v}`).join('&')

const pathOf = key => key == null ? `/${S3.bucket}` : `/${S3.bucket}/${key}`
const piecesOf = pieces => pieces.match(/[0-9a-f]{64}/g) ?? []


function now() {
  const iso = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')
  return {date: iso.slice(0, 8), time: iso}
}


// headers: lower-case name -> value, `host` among them
function sign(method, path, q, headers, payload, t) {
  const names = Object.keys(headers).sort()
  const scope = `${t.date}/${S3.region}/s3/aws4_request`
  const request = [method, encPath(path), query(q),
    names.map(n => `${n}:${String(headers[n]).trim()}\n`).join(''),
    names.join(';'), payload].join('\n')

  let k = hmac('AWS4' + S3.secret, t.date)
  for (const part of [S3.region, 's3', 'aws4_request']) k = hmac(k, part)

  const toSign = ['AWS4-HMAC-SHA256', t.time, scope,
    sha(request).toString('hex')].join('\n')

  return {sig: hmac(k, toSign).toString('hex'), scope, signed: names.join(';')}
}


// A URL a browser can use without credentials, the headers named in it being
// ones it must send exactly, and its bytes `piece`'s, if given
function presign(method, key, q = {}, piece) {
  const t    = now()
  const base = new URL(S3.public)
  const h    = {host: base.host,
    ...piece && {'x-amz-content-sha256': piece}}
  const all  = {...q, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${S3.key}/${t.date}/${S3.region}/s3/aws4_request`,
    'X-Amz-Date': t.time, 'X-Amz-Expires': String(EXPIRES),
    'X-Amz-SignedHeaders': Object.keys(h).sort().join(';')}

  const {sig} = sign(method, pathOf(key), all, h,
    piece && !S3.unsigned ? piece : 'UNSIGNED-PAYLOAD', t)

  return S3.public.replace(/\/$/, '') + encPath(pathOf(key)) + '?' +
    query(all) + `&X-Amz-Signature=${sig}`
}


// A request of this script's own, with the credentials in its header
async function call(method, key, {q = {}, headers = {}, body = ''} = {}) {
  const t       = now()
  const payload = sha(body).toString('hex')
  const h       = {host: new URL(S3.endpoint).host, 'x-amz-date': t.time,
    'x-amz-content-sha256': payload, ...headers}

  const {sig, scope, signed} = sign(method, pathOf(key), q, h, payload, t)
  const {host, ...send} = h
  const qs = query(q)

  const rsp = await fetch(S3.endpoint.replace(/\/$/, '') +
    encPath(pathOf(key)) + (qs ? '?' + qs : ''), {method,
    headers: {...send, authorization: `AWS4-HMAC-SHA256 ` +
      `Credential=${S3.key}/${scope}, SignedHeaders=${signed}, ` +
      `Signature=${sig}`},
    body: method == 'GET' || method == 'HEAD' ? undefined : body})

  return {status: rsp.status, headers: rsp.headers, text: await rsp.text()}
}


const tag = (xml, name) =>
  [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))]
    .map(m => m[1])


// --- Actions -----------------------------------------------------------------
async function setup() {
  const r = await call('PUT', null)
  if (r.status != 200 && !/BucketAlreadyOwnedByYou/.test(r.text))
    throw new Error(`bucket ${S3.bucket}: ${r.status} ${r.text}`)

  return {response: {bucket: S3.bucket}}
}


// One piece is one PUT; more are a multipart upload, a part a piece.  The key
// and the upload's own id are the database's (see UploadAdd).
async function begin({upload, key, size, pieces}) {
  const list = piecesOf(pieces)
  if (list.length != Math.max(1, Math.ceil(size / PIECE)))
    return {code: 400, error: `${list.length} pieces for ${size} bytes`}

  if (list.length == 1)
    return {response: {upload, urls: [presign('PUT', key, {}, list[0])]}}

  const r = await call('POST', key, {q: {uploads: ''}})
  const s3upload = tag(r.text, 'UploadId')[0]
  if (!s3upload) throw new Error(`multipart: ${r.status} ${r.text}`)

  return {response: {upload, urls: list.map((p, i) =>
    presign('PUT', key, {partNumber: String(i + 1), uploadId: s3upload},
      p))}}
}


// The multipart upload under a key -- one only, the key being the upload's
// own -- so nothing but the key has to be kept for it
async function uploadOf(key) {
  const r = await call('GET', null, {q: {uploads: '', prefix: key}})
  return tag(r.text, 'UploadId')[0] ?? null
}


// Every part as S3 has it: number, ETag, size
async function partsOf(key, s3upload) {
  const out = []

  for (let marker = '0'; ;) {
    const r = await call('GET', key,
      {q: {uploadId: s3upload, 'part-number-marker': marker}})
    if (r.status != 200) throw new Error(`parts: ${r.status} ${r.text}`)

    for (const p of r.text.match(/<Part>[\s\S]*?<\/Part>/g) ?? [])
      out.push({n: +tag(p, 'PartNumber')[0], etag: tag(p, 'ETag')[0],
        size: +tag(p, 'Size')[0]})

    if (tag(r.text, 'IsTruncated')[0] != 'true') return out
    marker = tag(r.text, 'NextPartNumberMarker')[0]
  }
}


async function drop(key, s3upload) {
  if (s3upload) await call('DELETE', key, {q: {uploadId: s3upload}})
  await call('DELETE', key)
}


async function finish({key, hash, size, pieces}) {
  const list     = piecesOf(pieces)
  const s3upload = 1 < list.length && await uploadOf(key)
  const fail     = async error => {
    await drop(key, s3upload)
    return {code: 400, error}
  }

  // The name is the hash of the pieces' hashes
  if (sha(Buffer.concat(list.map(p => Buffer.from(p, 'hex'))))
    .toString('hex') != hash) return fail('pieces are not the hash')

  // ...and what S3 took, each piece, each where and as long as it should be
  const want = i => Math.min(PIECE, size - i * PIECE)

  if (list.length == 1) {
    const r = await call('HEAD', key)
    if (r.status != 200) return fail('nothing was uploaded')
    if (+r.headers.get('content-length') != size)
      return fail('the upload is not the blob')

  } else {
    if (!s3upload) return fail('nothing was uploaded')
    const parts = (await partsOf(key, s3upload)).sort((a, b) => a.n - b.n)
    if (parts.length != list.length ||
      parts.some((p, i) => p.n != i + 1 || p.size != want(i)))
      return fail('the parts are not the blob')

    const body = '<CompleteMultipartUpload>' + parts.map(p =>
      `<Part><PartNumber>${p.n}</PartNumber><ETag>${p.etag}</ETag></Part>`)
      .join('') + '</CompleteMultipartUpload>'

    const r = await call('POST', key, {q: {uploadId: s3upload}, body})
    if (r.status != 200 || /<Error>/.test(r.text))
      return fail(`complete: ${r.status} ${r.text}`)
  }

  return {}
}


// Where to read it, rather than a redirect there: what an exec answers with
// besides 2xx carries no headers (JmpAPI 1.2.0), so a Location would be lost
async function get({key}) {
  return {response: {url: presign('GET', key)}}
}


// An object, or an upload of one left unfinished
async function remove({key}) {
  await drop(key, await uploadOf(key))
  return {}
}


const ACTIONS = {setup, begin, finish, get, drop: remove}

let input = ''
for await (const chunk of process.stdin) input += chunk

try {
  const act = ACTIONS[process.argv[2]]
  if (!act) throw new Error(`no action ${process.argv[2]}`)
  console.log(JSON.stringify(await act(input ? JSON.parse(input) : {})))

} catch (e) {
  console.error(e.message)
  console.log(JSON.stringify({code: 500, error: e.message}))
}
