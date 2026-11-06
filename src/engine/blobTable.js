// THE reader and writer of what a document carries (see docs/Storage.md, The
// blob table): the audio it uses, by hash, and copies of the documents it
// uses, by an id of its own -- each listed once, at its top:
//
//   {blobs: {<hash>: {kind, name, meta}},
//    docs:  {<id>: {kind, name, from, doc}},
//    components: {... src: 'blob:<hash>' | 'doc:<kind>/<id>' ...}}
//
// The copies a document carries have no tables of their own: theirs are the
// ones at the top (Joseph, 2026-11-06), and what they refer to is reached
// through them.  Copied out, one gets tables written for it.
//
// A reference is kept on a `src`, in the places `holders` lists, of every
// component of a graph, of a compound's graph, and of a set's items -- listed,
// not found by walking every string (Joseph, 2026-11-05): a new place a
// reference is kept goes here.

const BLOB = 'blob:'
const DOC  = /^doc:(\w+)\/([^/]+)$/

export const blobRef = hash => BLOB + hash
export const docRef  = (kind, id) => `doc:${kind}/${id}`
export const hashOf  = ref => typeof ref == 'string' && ref.startsWith(BLOB)
  ? ref.slice(BLOB.length) : null
export const docOf   = ref => typeof ref == 'string' && DOC.exec(ref)?.[2]
  || null

// Lists only: what a file older than its upgrades holds may be anything
const each = list => Array.isArray(list) ? list : []


// Where a component keeps what it refers to, each on a `src`:
//
//   config.data                   a Sampler's file
//   config.data.banks[]           each bank of a bank holder
//   config.data.lanes[].clips[]   a Lanes' sample clips
//   config.state[el].data         what an element holds, and its banks
export function* holders(config) {
  const d = config?.data
  if (d) {
    yield d
    yield* each(d.banks)
    for (const lane of each(d.lanes)) yield* each(lane?.clips)
  }

  for (const el of Object.values(config?.state ?? {}))
    if (el?.data) {
      yield el.data
      yield* each(el.data.banks)
    }
}


// Every object of a document that may keep a `src`: the document itself as a
// holder (a sample document, a lanes file), a set's items, its components',
// and theirs within compounds -- or, a component on its own (a library
// entry's saved version), its own.  Not the copies it carries: see reach.
export function* slots(doc) {
  if (!doc || typeof doc != 'object') return

  yield* holders({data: doc})
  yield* each(doc.items)

  if (doc.type) {
    yield* holders(doc)
    yield* slots(doc.data?.graph)
  }

  for (const config of Object.values(doc.components ?? {})) {
    yield* holders(config)
    yield* slots(config.data?.graph)
  }
}


// What a document reaches: the hashes it refers to and the carried documents,
// through those -- `carried(id)` gives one's entry
export function reach(doc, carried) {
  const out = {blobs: new Set, docs: new Set}

  const walk = d => {
    for (const h of slots(d)) {
      const hash = hashOf(h?.src), id = docOf(h?.src)
      if (hash) out.blobs.add(hash)
      if (id && !out.docs.has(id)) {
        out.docs.add(id)
        walk(carried(id)?.doc)
      }
    }
  }

  walk(doc)
  return out
}


const missing = ref => new Error(`Nothing carried for ${ref}`)


// The tables written from what the document reaches, at save: a document's
// copy as it is now (`doc(id)`, edits included) else as the table had it; a
// blob's entry as the table had it, else `blob(hash)`; and the rest dropped.
// A reference to nothing is refused.
export function writeTables(doc, {blob = () => null, doc: carried = () => null}
  = {}) {
  const was  = {blobs: doc.blobs ?? {}, docs: doc.docs ?? {}}
  const find = id => carried(id) ?? was.docs[id]
  const {blobs, docs} = reach(doc, find)

  doc.blobs = {}
  for (const hash of blobs) {
    const entry = was.blobs[hash] ?? blob(hash)
    if (!entry) throw missing(blobRef(hash))
    doc.blobs[hash] = entry
  }

  doc.docs = {}
  for (const id of docs) {
    const entry = find(id)
    if (!entry) throw missing(`doc ${id}`)
    doc.docs[id] = entry
  }

  if (!blobs.size) delete doc.blobs
  if (!docs.size) delete doc.docs
  return doc
}


// The tables checked at load: every reference has its entry
export function readTable(doc) {
  const {blobs, docs} = reach(doc, id => doc?.docs?.[id])

  for (const hash of blobs)
    if (!doc.blobs?.[hash]) throw missing(blobRef(hash))
  for (const id of docs)
    if (!doc.docs?.[id]) throw missing(`doc ${id}`)

  return doc
}


// What `part` -- a graph, `{components}` -- reaches of where it is, copied
// out to go into another container: every carried document under a new id,
// the references to it rewritten, in the part and in the copies.  `blob` and
// `doc` look entries up where it is, as writeTables does.  -> {blobs, docs},
// the entries the part needs where it goes.
export function reid(part, {blob = () => null, doc: find = () => null} = {},
  mint = () => crypto.randomUUID()) {
  const {blobs, docs} = reach(part, find)
  const ids  = new Map([...docs].map(id => [id, mint()]))

  const fix = d => {
    for (const h of slots(d)) {
      const id = docOf(h?.src)
      if (ids.has(id)) h.src = docRef(DOC.exec(h.src)[1], ids.get(id))
    }
  }

  const out = {blobs: {}, docs: {}}
  for (const hash of blobs) {
    const entry = blob(hash)
    if (entry) out.blobs[hash] = entry
  }

  for (const [id, to] of ids) {
    const entry = structuredClone(find(id))
    fix(entry.doc)
    out.docs[to] = entry
  }

  fix(part)
  return out
}


// Audio a set carries inline, as base64, made blobs: a sample set's `audio:
// {ext, data}` and a wavetable set's `wav`.  `put(base64, ext, name, item)`
// stores the bytes and answers `{hash, kind, name, meta}`; each item then
// refers to its blob, and the table has its entry.
export async function carryOut(doc, put) {
  doc.blobs ??= {}

  for (const it of slots(doc)) {
    const b64 = it?.audio?.data ?? (typeof it?.wav == 'string' ? it.wav : null)
    if (b64 == null) continue

    const {hash, ...entry} = await put(b64, it.audio?.ext ?? '.wav', it.name,
      it)
    doc.blobs[hash] ??= entry
    it.src = blobRef(hash)
    delete it.audio
    delete it.wav
  }

  return doc
}
