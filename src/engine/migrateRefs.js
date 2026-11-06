import registry, {KINDS} from './MediaRegistry.js'
import disk from './MediaLibrary.js'
import {blobs, docs} from './Carried.js'
import {carryIn} from './carry.js'
import {writeTables} from './blobTable.js'
import {expandRefs} from './Libraries.js'

// Every document kept, its references made what they are now (see
// docs/Storage.md, Migration): audio `blob:<hash>`, a document a copy it
// carries, a library component a copy `from` its entry -- each save of it, so
// an old version opens as the head does.  Once a library, in two passes: the
// documents other than projects, then, with the libraries loaded, projects --
// whose library links expand into copies of the entries as they are then.
//
// In dev the app's own libraries are source, and are written back converted
// with the first pass (see Libraries.store).
//
// Joseph is the only user, so this goes once his library has been through it,
// with the `asset:`, `user:` and `disk:` reading of references it needs.

const KEY  = name => `skwerl-refs-moved-${name}`
const PASS = 4      // 2: an entry's versions, old histories; 3, 4: repairs

const done = () => {
  try {return PASS <= +localStorage.getItem(KEY(registry.store('user').name))}
  catch (e) {return false}
}

// The first pass came through this load: only then is the second the last
let first = false


// One document's text, converted -- or as it was, where nothing changed.  An
// old session holds its project under `project`; a project saved before undo
// left files holds a `history` nothing reads, which goes.
async function convert(json, links) {
  let doc
  try {doc = JSON.parse(json)} catch (e) {return json}
  if (!doc || typeof doc != 'object') return json

  const was    = JSON.stringify(doc)
  const target = doc.project?.components ? doc.project : doc
  if (links) {
    delete target.history
    for (const config of Object.values(target.components ?? {}))
      expandRefs(config)
  }

  await carryIn(target)
  writeTables(target, {blob: hash => blobs.info.get(hash),
    doc: id => docs.entry(id)})

  const now = JSON.stringify(doc)
  return now == was ? json : now
}


async function each(projects) {
  const user = registry.store('user')
  let n = 0

  for (const kind of Object.keys(KINDS))
    if ((kind == 'project') == projects)
      for (const rec of await user.all(kind))
        if (rec.head || rec.holder)
          try {n += await user.rewrite(rec.id, json => convert(json, projects))}
          catch (e) {console.log(`Converting ${kind}/${rec.path}: ${e.message}`)}

  return n
}


// The holders of library entries' versions a pull brought back as library
// files (2026-11-07: the account gave them a head), and the empty libraries
// named `undefined` that loading them wrote over them: holders again, and
// those heads gone.  Before the libraries load.
async function repairHolders() {
  const user = registry.store('user')
  let n = 0

  for (const rec of await user.all('library')) {
    if (rec.holder || !rec.head || !rec.path?.includes('/')) continue

    let doc = null
    try {doc = JSON.parse(await user.load('library', rec.path))} catch (e) {}
    const entry = doc?.type == 'compound'
    const bogus = doc && !Object.keys(doc.components ?? {}).length &&
      (doc.library == undefined || /^undefined( \d+)?$/.test(doc.library))

    if (entry || bogus) {
      await user.unhead(rec.id, bogus)
      n++
    }
  }

  return n
}


// Text that is not JSON, kept as a document before only JSON was one: bytes,
// under the id it had.  What the account refused it as ("Not JSON") goes
// with the document.
async function repairText() {
  const user = registry.store('user')
  let n = 0

  for (const row of await user.unsent('versions')) {
    if (row.dropped) continue
    try {JSON.parse(row.json); continue} catch (e) {}

    const at = user.locate(row.entry)
    if (at?.path == undefined) continue
    const rec  = await user.get(at.kind, at.path)
    const text = await user.load(at.kind, at.path)

    await user.remove(at.kind, at.path)
    await user.put(at.kind, at.path, new Blob([text]), rec.meta,
      {id: row.entry, mtime: rec.mtime})
    n++
  }

  return n
}


// The first pass: every document but projects -- and the app's own
// libraries, in dev
export async function migrateDocs() {
  if (done()) return 0
  let n = await repairHolders() + await repairText() + await each(false)

  if (import.meta.env?.DEV)
    for (const item of await registry.list({source: 'disk', kind: 'library'}))
      try {
        const was = await registry.text(item.uri)
        const now = await convert(was, false)
        if (now != was) {
          await disk.save('library', item.path,
            JSON.stringify(JSON.parse(now), null, 2))
          n++
        }
      } catch (e) {console.log(`Converting ${item.path}: ${e.message}`)}

  first = true
  return n
}


// ...and the second: projects, the libraries loaded.  Done once both are.
export async function migrateProjects() {
  if (done()) return 0
  const n = await each(true)

  if (first)
    try {localStorage.setItem(KEY(registry.store('user').name), PASS)}
    catch (e) {}

  return n
}
