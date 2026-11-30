// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry from './MediaRegistry.js'
import {packProject, unpackProject, packLibrary, unpackLibrary}
  from './projectFile.js'
import {hashOf} from './blobHash.js'

// What an export takes with it, so that it opens anywhere: the bytes of every
// blob its table lists, by hash (see projectFile, docs/Storage.md, Sharing).
// Everything else it uses it carries already -- documents are copies.  The
// other end keeps each by its hash, so nothing can collide.


// hash -> bytes, of every blob a document lists
export async function blobsOf(doc) {
  const out = new Map
  for (const hash of Object.keys(doc?.blobs ?? {}))
    out.set(hash, await registry.raw(`blob:${hash}`))
  return out
}


// ...and kept here, each checked against its name.  -> how many.
export async function installBlobs(blobs = new Map) {
  const store = registry.store('user')
  let n = 0

  for (const [hash, data] of blobs) {
    if (await store.hasBlob(hash)) continue
    if (await hashOf(data) != hash) throw new Error(`Not what it says: ${hash}`)
    await store.putBlob(data)
    n++
  }

  return n
}


// A project or a component library as the library holds it, repacked as an
// export with its blobs.  Null for a kind that carries nothing.
export async function carried(kind, raw) {
  if (kind == 'project') {
    const {project} = await unpackProject(raw)
    return packProject(JSON.stringify(project, null, 2),
      await blobsOf(project))
  }

  if (kind == 'library') {
    const {lib} = await unpackLibrary(raw)
    return packLibrary(JSON.stringify(lib, null, 2), await blobsOf(lib))
  }

  return null
}
