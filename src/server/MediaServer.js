import fs   from 'fs'
import path from 'path'
import {createHash} from 'crypto'
import WaveTable from '../algo/WaveTable.js'
import {wavetableOf} from '../engine/wavetableFile.js'
import {KINDS, resolve, mimeOf, list as scan} from './media.js'
import {assetIds} from './assetIds.js'
import {blobIndex} from './blobIndex.js'

// Vite dev-server plugin exposing the media directory under /media.  The layout
// and the kinds live in media.js; this only serves them.
//
// 3D previews are generated here rather than in the browser: a gallery
// thumbnail costs 16KB instead of a 2MB download, and the result is cached on
// disk.  A build emits the same three routes as static files (BuildMedia.js),
// so the browser side -- src/engine/MediaLibrary.js -- cannot tell them apart.
//
//   PUT /media/file/library/default.skwerl-lib    writes the file
//   GET /media/ids                                every file's id (assetIds.js)
//   GET /media/blobs                              every audio file by hash
//
// A shipped LIBRARY is source, exactly as a class face is, so editing one in
// dev writes the file it shipped in rather than a copy in the browser (see
// server/FaceServer.js, engine/Libraries.store).  Dev only, and `configureServer`
// is the whole of that gate: a build emits static files and has nowhere to PUT.
// Only this kind -- the rest of the media directory is content, and the user's
// own library is where a user's own media belongs.

const CACHE    = path.join(process.cwd(), '.cache', 'media')
const LIST_TTL = 10000   // ms; a rescan of ~1500 files costs ~30ms
const ROWS     = 64      // preview frames
const COLS     = 128     // preview samples per frame

const lists = {}         // kind -> {time, data}
let ids     = null       // {time, data}
let blobs   = null       // {time, data}


// Reduced rows x cols grid for 3D display.  Only wavetables have a preview so
// far; a kind with no entry here answers 404.
export const PREVIEW = {
  // A `.skwerl-wt` has none here.  Its shapes are DESCRIPTIONS and rendering them
  // is the client's own job either way (see engine/mediaPreview.wtPreview), so
  // this answers for the .wav half of the kind and nothing else.
  wavetable(bytes, file = '') {
    if (file.endsWith('.skwerl-wt')) return null

    const [t] = wavetableOf(file, bytes)
    return WaveTable.encodePreview(WaveTable.preview(t.data, t.size, ROWS, COLS))
  },
}


function list(kind) {
  const hit = lists[kind]
  if (hit && Date.now() - hit.time < LIST_TTL) return hit.data

  const data = scan(kind)
  lists[kind] = {time: Date.now(), data}
  return data
}


// Content-addressed so a changed file misses the cache instead of going stale.
// VER covers the reduction itself: changing how a preview is built has to miss
// too, or every table already cached keeps the old picture for ever.
const VER = 2

export function previewKey(kind, full, st) {
  return createHash('sha1')
    .update(`${kind}|${full}|${st.size}|${st.mtimeMs}|${ROWS}x${COLS}|v${VER}`)
    .digest('hex')
}


// Null where the kind holds a format this cannot reduce, which the caller has to
// answer 404 to rather than cache
export function preview(kind, full) {
  const st   = fs.statSync(full)
  const key  = previewKey(kind, full, st)
  const file = path.join(CACHE, `${key}.bin`)

  if (fs.existsSync(file)) return {key, bytes: fs.readFileSync(file)}

  const bytes = PREVIEW[kind](fs.readFileSync(full), full)
  if (!bytes) return null

  fs.mkdirSync(CACHE, {recursive: true})
  fs.writeFileSync(file, bytes)

  return {key, bytes}
}


// Serve bytes, honouring If-None-Match so a redraw costs nothing
function send(req, res, bytes, mime, etag) {
  if (etag) {
    res.setHeader('ETag', `"${etag}"`)
    res.setHeader('Cache-Control', 'max-age=60')

    if (req.headers['if-none-match'] == `"${etag}"`) {
      res.statusCode = 304
      return res.end()
    }
  }

  res.setHeader('Content-Type', mime)
  res.setHeader('Content-Length', bytes.length)
  res.end(bytes)
}


function fail(res, code, msg) {
  res.statusCode = code
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({error: msg}))
}


const readBody = req => new Promise((resolve, reject) => {
  let body = ''
  req.on('data', chunk => body += chunk)
  req.on('end', () => resolve(body))
  req.on('error', reject)
})


// Written back: a LIBRARY, and nothing else under `media`.  The rest of it is
// content -- what a user records or imports belongs in the user's own library,
// which the browser owns (see MediaRegistry.put).  Written the way it is read,
// so a diff of an edited library is the entries that changed.
async function write(req, res, kind, rel, full) {
  if (kind != 'library') return fail(res, 405, `A ${kind} is not writable`)
  if (!rel || rel.includes('/')) return fail(res, 400, 'Bad library name')
  if (!KINDS[kind].exts.some(e => rel.endsWith(e)))
    return fail(res, 400, `A library is ${KINDS[kind].exts.join(' or ')}`)

  const lib = JSON.parse(await readBody(req))
  if (!lib?.library || !lib.components)
    return fail(res, 400, 'Not a component library')

  fs.mkdirSync(path.dirname(full), {recursive: true})
  fs.writeFileSync(full, JSON.stringify(lib, null, 2) + '\n')
  delete lists[kind]      // the listing carries each file's size and mtime

  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({written: path.relative(process.cwd(), full)}))
}


async function handle(req, res) {
  const url  = req.url.split('?')[0]
  const bits = url.split('/').filter(Boolean).map(decodeURIComponent)
  const [action, kind] = bits
  const rel  = bits.slice(2).join('/')

  // Assigned as files are found, so this walks the whole root: cached as the
  // listings are
  if (action == 'ids') {
    if (!ids || LIST_TTL < Date.now() - ids.time)
      ids = {time: Date.now(), data: Buffer.from(JSON.stringify(assetIds()))}
    return send(req, res, ids.data, 'application/json')
  }

  if (action == 'blobs') {
    if (!blobs || LIST_TTL < Date.now() - blobs.time)
      blobs = {time: Date.now(), data: Buffer.from(JSON.stringify(blobIndex()))}
    return send(req, res, blobs.data, 'application/json')
  }

  if (!['list', 'preview', 'file'].includes(action))
    return fail(res, 404, `Unknown media action: ${action}`)
  if (!KINDS[kind]) return fail(res, 400, `Unknown media kind: ${kind}`)

  if (action == 'list')
    return send(req, res, Buffer.from(JSON.stringify(list(kind))),
      'application/json')

  const full = resolve(kind, rel)
  if (!full) return fail(res, 400, 'Bad media path')

  if (req.method == 'PUT') return write(req, res, kind, rel, full)

  if (!fs.existsSync(full) || !fs.statSync(full).isFile())
    return fail(res, 404, `No such media file: ${rel}`)

  if (action == 'preview') {
    if (!PREVIEW[kind]) return fail(res, 404, `No ${kind} previews`)
    const got = preview(kind, full)
    if (!got) return fail(res, 404, `No preview for ${rel}`)
    return send(req, res, got.bytes, 'application/octet-stream', got.key)
  }

  const st = fs.statSync(full)
  send(req, res, fs.readFileSync(full), mimeOf(full),
    `${st.size}-${Math.round(st.mtimeMs)}`)
}


export default function mediaServer() {
  return {
    name: 'skwerl-media',

    configureServer(server) {
      server.middlewares.use('/media', (req, res, next) => {
        handle(req, res).catch(e => {
          console.error('media:', e.message)
          fail(res, 500, e.message)
        })
      })
    },
  }
}
