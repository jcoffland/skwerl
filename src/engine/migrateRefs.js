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
const PASS = 2      // the second: a library entry's versions, old histories

const done = () => {
  try {return PASS <= +localStorage.getItem(KEY(registry.store('user').name))}
  catch (e) {return false}
}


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


// The first pass: every document but projects -- and the app's own
// libraries, in dev
export async function migrateDocs() {
  if (done()) return 0
  let n = await each(false)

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

  return n
}


// ...and the second: projects, the libraries loaded
export async function migrateProjects() {
  if (done()) return 0
  const n = await each(true)

  try {localStorage.setItem(KEY(registry.store('user').name), PASS)}
  catch (e) {}

  return n
}
