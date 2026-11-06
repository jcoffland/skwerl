import {ZipWriter, ZipReader, BlobSink} from './zip.js'

// What a .skwerl is on disk.
//
// It has always been the project as JSON, and it still is -- until there is
// media that has to travel with it.  Then it becomes a zip carrying that same
// JSON as `project.json` with the media beside it, and the two are told apart
// by the zip's own magic rather than by anything written down.  A file from
// before a take had to be saved by name carries its recordings under `parts/`
// (see projectParts); nothing writes those now.
//
// An EXPORT carries more: the user's own media the project refers to, under
// `assets/<id>` with what each is in `assets.json`, since an id means nothing
// in another library (see mediaCarry).  A save into the library carries none --
// it is the library those ids are in.
//
// So a project with nothing extra in it stays text: it still diffs, it still
// opens in an editor, and an older Skwerl still reads it.  A project that needs
// the container only pays for it once something is in there.
//
// A component library (`.skwerl-lib`) is the same container with
// `library.json` in it, where it is exported carrying assets of its own -- it
// has no parts.
//
// Audio goes in stored rather than deflated.  Twenty megabytes of PCM gives up
// a few percent to deflate and costs seconds to pack, and the zip is written
// while the user waits on a save.

const MAGIC   = [0x50, 0x4b, 0x03, 0x04]      // PK\x03\x04
const PROJECT = 'project.json'
const LIBRARY = 'library.json'

export const PARTS  = 'parts/'
export const ASSETS = 'assets/'
const MANIFEST      = 'assets.json'


const isZip = bytes => bytes.length >= 4 && MAGIC.every((b, i) => bytes[i] == b)


// `main` is what the file is -- its JSON, under that name.  `parts` is name ->
// Blob, `assets` a list of {id, kind, path, meta, data}.  With neither, this
// is the string it always was; the caller writes either without caring which.
async function pack(main, json, parts, assets) {
  if (!parts.size && !assets.length) return json

  const sink = new BlobSink
  const zip  = new ZipWriter(sink)

  await zip.add(main, json)
  for (const [name, data] of parts)
    await zip.add(PARTS + name, data, {store: true})

  if (assets.length) {
    await zip.add(MANIFEST, JSON.stringify(assets.map(({data, ...a}) => a)))
    for (const a of assets)
      await zip.add(ASSETS + a.id, a.data instanceof Blob ||
        typeof a.data == 'string' ? a.data : new Blob([a.data]), {store: true})
  }

  await zip.finish()

  return sink.blob
}


// Takes whatever the source handed over -- a string from the library, bytes
// from a file -- and gives back the document and any media that came with it
async function unpack(main, src) {
  const plain = text => ({doc: JSON.parse(text), parts: new Map, assets: []})
  if (typeof src == 'string') return plain(src)

  const blob  = src instanceof Blob ? src : new Blob([src])
  const head  = new Uint8Array(await blob.slice(0, 4).arrayBuffer())

  if (!isZip(head)) return plain(await blob.text())

  const zip   = await ZipReader.open(blob)
  const parts = new Map

  for (const name of zip.entries.keys())
    if (name.startsWith(PARTS))
      parts.set(name.slice(PARTS.length), await zip.blobOf(name))

  const assets = zip.entries.has(MANIFEST) ? await Promise.all(
    (await zip.json(MANIFEST)).map(async a =>
      ({...a, data: await zip.blobOf(ASSETS + a.id)}))) : []

  return {doc: await zip.json(main), parts, assets}
}


export const packProject = (json, parts = new Map, assets = []) =>
  pack(PROJECT, json, parts, assets)

export async function unpackProject(src) {
  const {doc, ...rest} = await unpack(PROJECT, src)
  return {project: doc, ...rest}
}


export const packLibrary = (json, assets = []) =>
  pack(LIBRARY, json, new Map, assets)

export async function unpackLibrary(src) {
  const {doc, assets} = await unpack(LIBRARY, src)
  return {lib: doc, assets}
}
