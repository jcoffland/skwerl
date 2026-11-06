import registry, {parse, baseName} from './MediaRegistry.js'
import disk from './MediaLibrary.js'
import {blobs, docs, learn} from './Carried.js'
import {slots, blobRef, docRef, hashOf, docOf, reid, carryOut}
  from './blobTable.js'
import {hashOf as hashBytes} from './blobHash.js'
import {base64ToBytes} from '../algo/util.js'

// An item of the library, or one that ships, as a document holds it (see
// docs/Storage.md, The model): audio by its hash, `blob:<hash>`; a document as
// a copy of its own, `doc:<kind>/<id>` -- what it refers to carried the same
// way, and its copies under new ids.  Learned into Carried.js, so the
// reference reads at once and the next save writes it into the tables.
//
// What every place a reference enters a component goes through: a drop, a
// pick in a bank, a file opened on a Sampler, a take kept -- and the one pass
// that made every stored document this way (see migrateRefs.js).

const isDocPath = path => /\.skwerl(-[\w-]+)?$/.test(path)


// `memo`, uri -> reference, is one copy for one item within one carrying
export async function carry(uri, memo = new Map) {
  if (typeof uri != 'string' || hashOf(uri) || docOf(uri)) return uri
  if (memo.has(uri)) return memo.get(uri)

  const at = parse(uri)
  if (!at || at.missing) return uri    // left to say what is missing

  const name = baseName(at.path)
  const rec  = at.source == 'user' ? await registry.item(uri) : null

  if (rec?.head || isDocPath(at.path)) {
    let doc = null
    try {doc = JSON.parse(await registry.text(uri))} catch (e) {}

    if (doc && typeof doc == 'object') {
      const ref = docRef(at.kind, crypto.randomUUID())
      memo.set(uri, ref)

      await carryIn(doc, memo)
      const {blobs: b, docs: d, ...body} = doc
      learn(reid(body, {blob: hash => b?.[hash] ?? blobs.info.get(hash),
        doc: id => d?.[id] ?? docs.entry(id)}))

      docs.learn(docOf(ref), {kind: at.kind, name, doc: body,
        ...(rec ? {from: {id: at.id ?? rec.id, version: rec.head}} : {})})
      return ref
    }
  }

  // Audio -- or a file in a format only imported, which is kept as it is.
  // One that cannot be read is left as it is, to say so where it is used.
  let hash = rec?.hash || at.source == 'disk' &&
    await disk.hashOf(at.kind, at.path)
  try {hash ||= await hashBytes(await registry.raw(uri))}
  catch (e) {return uri}
  const meta = rec?.meta && Object.keys(rec.meta).length ? {meta: rec.meta}
    : {}

  blobs.learn(hash, {kind: at.kind, name, ...meta})
  memo.set(uri, blobRef(hash))
  return blobRef(hash)
}


// Every reference a document holds, carried, and the audio it holds inline
// (base64, in a set) made blobs of the library's
export async function carryIn(doc, memo = new Map) {
  for (const h of [...slots(doc)])
    if (typeof h?.src == 'string') h.src = await carry(h.src, memo)

  const user = registry.store('user')
  await carryOut(doc, async (b64, ext, name, it) => ({
    hash: await user.putBlob(new Blob([base64ToBytes(b64)])),
    kind: it.wav != null ? 'wavetable' : 'sample',
    name: `${name ?? 'audio'}${ext}`}))

  learn(doc)
  return doc
}
