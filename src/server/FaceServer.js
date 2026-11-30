// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import fs   from 'fs'
import path from 'path'

// Vite dev-server plugin: the face editor writing what it laid out back to
// `src/faces/<Class>.json` (see src/engine/faces.js).
//
// Dev only, and that is the whole of the gate -- `configureServer` does not run
// in a build, so a shipped app has nowhere to POST to and the editor is not
// offered there either (see components/Inspector.vue).  Designing a face is
// changing the app's source, so it belongs with the source and not in a user's
// browser storage.
//
//   GET    /faces          {Class: {width, height, ui}}  every one of them
//   PUT    /faces/Filter   {width, height, ui}           writes the file
//   DELETE /faces/Filter                                 removes it
//
// The GET is what makes these files readable again without a page reload.  In a
// BUILD they are bundled by a glob and that is the whole story; in dev the glob
// is only what the page starts with, and this is asked for once at startup so a
// file written in a previous session is picked up (see src/engine/faces.js).
// The watcher ignores them for the same reason -- nothing here is a source
// change the page has to be reloaded for, since the editor that wrote it has
// already moved what is loaded.
//
// The class name is checked against the components that exist rather than
// sanitized: `src/audio/<Class>.js` has to be there, which settles path
// traversal and typos in the same test.

const ROOT   = process.cwd()
const FACES  = path.join(ROOT, 'src', 'faces')
const AUDIO  = path.join(ROOT, 'src', 'audio')

const send = (res, code, body) => {
  res.statusCode = code
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}


// The file a request names, or null where no such component exists
function fileFor(url) {
  const type = decodeURIComponent((url || '').replace(/^\/+|\/+$/g, ''))
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(type)) return null
  if (!fs.existsSync(path.join(AUDIO, type + '.js'))) return null

  return path.join(FACES, type + '.json')
}


const readBody = req => new Promise((resolve, reject) => {
  let body = ''
  req.on('data', chunk => body += chunk)
  req.on('end', () => resolve(body))
  req.on('error', reject)
})


// Written the way a face reads: one element per line, so a diff of a layout
// shows the elements that moved and not one line the length of the face.
//
// Everything but `ui` is written as it arrives -- naming the keys here is how
// `resize` came to be dropped from every file that had one.
function format(face) {
  const {ui, ...rest} = face

  const head = Object.entries(rest)
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)

  const els = (ui ?? []).map(el => '    ' + JSON.stringify(el)).join(',\n')

  return '{\n' + [...head, '  "ui": [\n' + els + '\n  ]'].join(',\n') + '\n}\n'
}


// Every face on disk, by class.  One that will not parse is left out rather
// than failing the lot: a hand-edited file should cost its own component and
// not the whole editor.
function all() {
  const out = {}
  if (!fs.existsSync(FACES)) return out

  for (const name of fs.readdirSync(FACES)) {
    if (!name.endsWith('.json')) continue

    try {out[name.slice(0, -5)] = JSON.parse(
      fs.readFileSync(path.join(FACES, name), 'utf8'))}
    catch (e) {console.error(`faces: ${name}: ${e.message}`)}
  }

  return out
}


async function handle(req, res) {
  const at = (req.url || '').replace(/^\/+|\/+$/g, '')
  if (!at) return send(res, req.method == 'GET' ? 200 : 405,
    req.method == 'GET' ? all() : {error: 'GET'})

  const file = fileFor(req.url)
  if (!file) return send(res, 404, {error: 'No such component'})

  if (req.method == 'DELETE') {
    const had = fs.existsSync(file)
    if (had) fs.unlinkSync(file)

    return send(res, 200, {removed: had})
  }

  if (req.method != 'PUT') return send(res, 405, {error: 'PUT or DELETE'})

  const face = JSON.parse(await readBody(req))
  if (!Array.isArray(face?.ui)) return send(res, 400, {error: 'No elements'})

  fs.mkdirSync(FACES, {recursive: true})
  fs.writeFileSync(file, format(face))

  return send(res, 200, {written: path.relative(ROOT, file)})
}


export default function faceServer() {
  return {
    name: 'skwerl-faces',

    configureServer(server) {
      server.middlewares.use('/faces', (req, res) => {
        handle(req, res).catch(e => {
          console.error('faces:', e.message)
          send(res, 500, {error: e.message})
        })
      })
    },
  }
}
