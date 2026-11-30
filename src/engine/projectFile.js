// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {ZipWriter, ZipReader, BlobSink} from './zip.js'

// What a .skwerl is on disk.
//
// It has always been the project as JSON, and it still is -- until there is
// media that has to travel with it.  Then it becomes a zip carrying that same
// JSON as `project.json` with the media beside it, and the two are told apart
// by the zip's own magic rather than by anything written down.
//
// What goes with it is an EXPORT's: the bytes of every blob the project lists in its
// table, under `blobs/<hash>` (see mediaCarry, docs/Storage.md, Sharing) -- a
// copy through a file.  A save into the library carries none: it holds them.
//
// So a project with nothing extra in it stays text: it still diffs, it still
// opens in an editor, and an older Skwerl still reads it.  A project that needs
// the container only pays for it once something is in there.
//
// A component library (`.skwerl-lib`) is the same container with
// `library.json` in it, where it is exported carrying blobs of its own.
//
// Audio goes in stored rather than deflated.  Twenty megabytes of PCM gives up
// a few percent to deflate and costs seconds to pack, and the zip is written
// while the user waits on a save.

const MAGIC   = [0x50, 0x4b, 0x03, 0x04]      // PK\x03\x04
const PROJECT = 'project.json'
const LIBRARY = 'library.json'

export const BLOBS = 'blobs/'


const isZip = bytes => bytes.length >= 4 && MAGIC.every((b, i) => bytes[i] == b)


// `main` is what the file is -- its JSON, under that name.  `blobs` is hash ->
// bytes.  With none, this is the string it always was; the caller writes
// either without caring which.
async function pack(main, json, blobs) {
  if (!blobs.size) return json

  const sink = new BlobSink
  const zip  = new ZipWriter(sink)
  const blob = data => data instanceof Blob ? data : new Blob([data])

  await zip.add(main, json)
  for (const [hash, data] of blobs)
    await zip.add(BLOBS + hash, blob(data), {store: true})

  await zip.finish()

  return sink.blob
}


// Takes whatever the source handed over -- a string from the library, bytes
// from a file -- and gives back the document and any media that came with it
async function unpack(main, src) {
  const plain = text => ({doc: JSON.parse(text), blobs: new Map})
  if (typeof src == 'string') return plain(src)

  const blob  = src instanceof Blob ? src : new Blob([src])
  const head  = new Uint8Array(await blob.slice(0, 4).arrayBuffer())

  if (!isZip(head)) return plain(await blob.text())

  const zip   = await ZipReader.open(blob)
  const blobs = new Map

  for (const name of zip.entries.keys())
    if (name.startsWith(BLOBS))
      blobs.set(name.slice(BLOBS.length), await zip.blobOf(name))

  return {doc: await zip.json(main), blobs}
}


export const packProject = (json, blobs = new Map) =>
  pack(PROJECT, json, blobs)

export async function unpackProject(src) {
  const {doc, blobs} = await unpack(PROJECT, src)
  return {project: doc, blobs}
}


export const packLibrary = (json, blobs = new Map) =>
  pack(LIBRARY, json, blobs)

export async function unpackLibrary(src) {
  const {doc, blobs} = await unpack(LIBRARY, src)
  return {lib: doc, blobs}
}
