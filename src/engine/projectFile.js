import {ZipWriter, ZipReader, BlobSink} from './zip.js'

// What a .skwerl is on disk.
//
// It has always been the project as JSON, and it still is -- until there is
// media that has to travel with it, which is a recording a Sampler holds and
// nothing in the library points at.  Then it becomes a zip carrying that same
// JSON as `project.json` with the media beside it under `parts/`, and the two
// are told apart by the zip's own magic rather than by anything written down.
//
// So a project with nothing extra in it stays text: it still diffs, it still
// opens in an editor, and an older Skwerl still reads it.  A project that needs
// the container only pays for it once something is in there.
//
// Audio goes in stored rather than deflated.  Twenty megabytes of PCM gives up
// a few percent to deflate and costs seconds to pack, and the zip is written
// while the user waits on a save.

const MAGIC   = [0x50, 0x4b, 0x03, 0x04]      // PK\x03\x04
const PROJECT = 'project.json'

export const PARTS = 'parts/'


const isZip = bytes => bytes.length >= 4 && MAGIC.every((b, i) => bytes[i] == b)


// `parts` is name -> Blob.  With none, this is the string it always was; the
// caller writes either without caring which.
export async function packProject(json, parts = new Map) {
  if (!parts.size) return json

  const sink = new BlobSink
  const zip  = new ZipWriter(sink)

  await zip.add(PROJECT, json)
  for (const [name, data] of parts)
    await zip.add(PARTS + name, data, {store: true})

  await zip.finish()

  return sink.blob
}


// Takes whatever the source handed over -- a string from the library, bytes
// from a file -- and gives back the project and any media that came with it
export async function unpackProject(src) {
  if (typeof src == 'string') return {project: JSON.parse(src), parts: new Map}

  const blob  = src instanceof Blob ? src : new Blob([src])
  const head  = new Uint8Array(await blob.slice(0, 4).arrayBuffer())

  if (!isZip(head))
    return {project: JSON.parse(await blob.text()), parts: new Map}

  const zip   = await ZipReader.open(blob)
  const parts = new Map

  for (const name of zip.entries.keys())
    if (name.startsWith(PARTS))
      parts.set(name.slice(PARTS.length), await zip.blobOf(name))

  return {project: await zip.json(PROJECT), parts}
}
