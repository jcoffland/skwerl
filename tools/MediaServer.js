import fs   from 'fs'
import path from 'path'
import {createHash} from 'crypto'
import WaveFile  from '../src/algo/WaveFile.js'
import WaveTable from '../src/algo/WaveTable.js'

// Vite dev-server plugin exposing a media directory (wavetables today, other
// kinds later) under /media.  The data is large and unversioned, so it lives
// outside the repo: SKWERL_MEDIA points at its root, defaulting to the project
// directory, and each kind maps to one subdirectory -- nothing else is
// reachable.
//
// 3D previews are generated here rather than in the browser: a gallery
// thumbnail costs 16KB instead of a 2MB download, and the result is cached on
// disk.  The browser side of this is src/engine/MediaLibrary.js, the only
// place that knows these URLs, so moving media to the cloud is a change to
// that file plus whatever serves these three routes.

const KINDS = {
  wavetable: {dir: 'wavetables', exts: ['.wav'], mime: 'audio/wav'},
}

const ROOT     = process.env.SKWERL_MEDIA || process.cwd()
const CACHE    = path.join(process.cwd(), '.cache', 'media')
const LIST_TTL = 10000   // ms; a rescan of ~1500 files costs ~30ms
const ROWS     = 64      // preview frames
const COLS     = 128     // preview samples per frame

const lists = {}         // kind -> {time, data}


// Confine a request to one kind's directory
function resolve(kind, rel) {
  const spec = KINDS[kind]
  if (!spec) return null

  const base = path.resolve(ROOT, spec.dir)
  const full = path.resolve(base, rel)

  return full == base || full.startsWith(base + path.sep) ? full : null
}


function walk(base, rel, spec, out) {
  let entries
  try {entries = fs.readdirSync(path.join(base, rel), {withFileTypes: true})}
  catch (e) {return}

  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const r = rel ? `${rel}/${e.name}` : e.name

    if (e.isDirectory()) walk(base, r, spec, out)
    else if (spec.exts.includes(path.extname(e.name).toLowerCase())) {
      const st = fs.statSync(path.join(base, r))
      out.push({path: r, size: st.size, mtime: Math.round(st.mtimeMs)})
    }
  }
}


function list(kind) {
  const hit = lists[kind]
  if (hit && Date.now() - hit.time < LIST_TTL) return hit.data

  const spec  = KINDS[kind]
  const base  = path.resolve(ROOT, spec.dir)
  const files = []
  walk(base, '', spec, files)
  files.sort((a, b) => a.path.localeCompare(b.path))

  const data = {kind, root: base, files}
  lists[kind] = {time: Date.now(), data}
  return data
}


// Reduced 3D preview, cached on disk under a content-addressed name
function preview(kind, full) {
  const st  = fs.statSync(full)
  const key = createHash('sha1')
    .update(`${kind}|${full}|${st.size}|${st.mtimeMs}|${ROWS}x${COLS}`)
    .digest('hex')
  const file = path.join(CACHE, `${key}.bin`)

  if (fs.existsSync(file)) return {key, bytes: fs.readFileSync(file)}

  const wav   = WaveFile.parse(fs.readFileSync(full))
  const size  = WaveTable.frameSize(wav.channels[0].length, wav.chunks)
  const bytes = WaveTable.encodePreview(
    WaveTable.preview(wav.channels[0], size, ROWS, COLS))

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


function handle(req, res) {
  const url  = req.url.split('?')[0]
  const bits = url.split('/').filter(Boolean).map(decodeURIComponent)
  const [action, kind] = bits
  const rel  = bits.slice(2).join('/')

  if (!['list', 'preview', 'file'].includes(action))
    return fail(res, 404, `Unknown media action: ${action}`)
  if (!KINDS[kind]) return fail(res, 400, `Unknown media kind: ${kind}`)

  if (action == 'list')
    return send(req, res, Buffer.from(JSON.stringify(list(kind))),
      'application/json')

  const full = resolve(kind, rel)
  if (!full) return fail(res, 400, 'Bad media path')
  if (!fs.existsSync(full) || !fs.statSync(full).isFile())
    return fail(res, 404, `No such media file: ${rel}`)

  if (action == 'preview') {
    const {key, bytes} = preview(kind, full)
    return send(req, res, bytes, 'application/octet-stream', key)
  }

  const st = fs.statSync(full)
  send(req, res, fs.readFileSync(full), KINDS[kind].mime,
    `${st.size}-${Math.round(st.mtimeMs)}`)
}


export default function mediaServer() {
  return {
    name: 'skwerl-media',

    configureServer(server) {
      server.middlewares.use('/media', (req, res, next) => {
        try {handle(req, res)}
        catch (e) {
          console.error('media:', e.message)
          fail(res, 500, e.message)
        }
      })
    },
  }
}
