import fs   from 'fs'
import path from 'path'
import {createHash, randomUUID} from 'crypto'
import {KINDS, ROOT, resolve, list, shipped} from './media.js'

// Ids for what is under the media root, so a project refers to a shipped
// table as it does to one of the user's own -- `asset:<kind>/<id>` -- and a
// file renamed in dev keeps every reference to it (see docs/Storage.md).
//
// Two manifests, one shape (Joseph, 2026-11-05): what ships (media/shipped.json)
// in `media/assets.json`, in git, so every checkout and every build agrees on
// it; everything else -- the third-party packs a developer keeps locally -- in
// `.cache/media/assets.json`, whose ids mean something on this machine only,
// as their paths always did.
//
//   {"<id>": ["<kind>", "<path>", "<hash>"], ...}     one entry a line, sorted
//
// A file with no entry is new, or renamed: one whose content matches an entry
// whose file has gone takes that entry's id, which is what the hash is for --
// or, failing that, the one such entry of its kind with its name, since a
// hash is taken when an id is given and a file edited since is not what it
// was (a generated table is rewritten on every run).  The hash is a prefix of
// the file's blob hash -- the chunked SHA-256 of engine/blobHash.js -- long
// enough to tell one file from another here.  An entry whose file is gone
// stays: it may come back, or turn up renamed.

const SHIPPED = path.join(ROOT, 'assets.json')
const LOCAL   = path.join(process.cwd(), '.cache', 'media', 'assets.json')
const PIECE   = 8 << 20
const SHORT   = 16


function read(file) {
  try {return JSON.parse(fs.readFileSync(file, 'utf8'))} catch (e) {return {}}
}


// Sorted by kind and path, a line an entry, so a diff of a rename is one line
function write(file, entries) {
  const rows = Object.entries(entries).sort(([, a], [, b]) =>
    a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))

  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, '{\n' + rows.map(([id, e]) =>
    `  ${JSON.stringify(id)}: ${JSON.stringify(e)}`).join(',\n') + '\n}\n')
}


// As engine/blobHash.js names a blob, read a piece at a time
export function hashFile(full) {
  const fd   = fs.openSync(full, 'r')
  const buf  = Buffer.alloc(PIECE)
  const list = []

  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, PIECE, null)
      if (!n && list.length) break
      list.push(createHash('sha256').update(buf.subarray(0, n)).digest())
      if (n < PIECE) break
    }
  } finally {fs.closeSync(fd)}

  return createHash('sha256').update(Buffer.concat(list)).digest('hex')
}


// Every file under the root with its id, assigning what is new and writing the
// manifests where that changed anything.  -> {"<id>": [kind, path]}
export function assetIds() {
  const ship  = read(SHIPPED)
  const local = read(LOCAL)
  const all   = {...local, ...ship}

  const at = new Map(Object.entries(all).map(([id, e]) =>
    [`${e[0]}/${e[1]}`, id]))
  const shippedSet = new Set(Object.entries(shipped())
    .flatMap(([kind, files]) => files.map(f => `${kind}/${f.path}`)))

  const found = new Set
  const fresh = []

  for (const kind of Object.keys(KINDS))
    for (const f of list(kind).files) {
      const key = `${kind}/${f.path}`
      const id  = at.get(key)

      if (id) found.add(id)
      else fresh.push({kind, path: f.path, key})
    }

  // What has gone, by content and by name, for what is new to take over
  const byHash = new Map, byName = new Map
  for (const [id, e] of Object.entries(all))
    if (!found.has(id)) {
      byHash.set(`${e[0]}/${e[2]}`, id)
      const name = `${e[0]}/${path.basename(e[1])}`
      byName.set(name, byName.has(name) ? null : id)
    }

  for (const f of fresh) {
    const hash = hashFile(resolve(f.kind, f.path)).slice(0, SHORT)
    const id   = byHash.get(`${f.kind}/${hash}`) ??
      byName.get(`${f.kind}/${path.basename(f.path)}`) ?? randomUUID()

    all[id] = [f.kind, f.path, hash]
    found.add(id)
    for (const map of [byHash, byName])
      for (const [k, v] of map) if (v == id) map.delete(k)
  }

  // Each entry in the manifest it belongs in now: a file can start or stop
  // shipping without its id changing
  const nextShip = {}, nextLocal = {}
  for (const [id, e] of Object.entries(all))
    (shippedSet.has(`${e[0]}/${e[1]}`) ? nextShip : nextLocal)[id] = e

  const same = (a, b) => JSON.stringify(Object.keys(a).sort().map(k =>
    [k, a[k]])) == JSON.stringify(Object.keys(b).sort().map(k => [k, b[k]]))

  if (!same(ship, nextShip)) write(SHIPPED, nextShip)
  if (!same(local, nextLocal)) write(LOCAL, nextLocal)

  return Object.fromEntries(Object.entries(all).map(([id, e]) =>
    [id, [e[0], e[1]]]))
}


// What a build carries: the shipped manifest alone, as the client reads it
export function shippedIds() {
  return Object.fromEntries(Object.entries(read(SHIPPED)).map(([id, e]) =>
    [id, [e[0], e[1]]]))
}
