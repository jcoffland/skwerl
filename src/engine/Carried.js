// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import user from './LibraryStore.js'
import disk from './MediaLibrary.js'

// What documents carry (see docs/Storage.md, The blob table): the audio they
// refer to by hash, `blob:<hash>` -- a source of the registry beside the
// library and what ships, listing nothing, reached only through the
// references.  A document they use they hold a copy of, in place (see
// carry.js), so it is no source of its own.
//
// One index over every document loaded -- the project, the libraries, a
// document opened -- learned from their tables (see learn).  A hash is the
// bytes, so two tables naming one agree on what it is.  What a container
// carries is decided when it is written, by what it reaches (see
// blobTable.writeTables).

// `<id>/<name>`: a path whose last part is the name, so an extension says what
// it is as a path in the library does
const idOf   = path => path.split('/')[0]
const pathOf = (id, name) => name ? `${id}/${name}` : id


// Bytes by their hash: what this browser has, else what ships, else the
// account's (`remote`, set by sync while signed in), else what the open link
// shares (`shared`, see share.js) -- kept here once fetched, checked against
// their name
class Blobs {
  constructor() {
    this.info     = new Map   // hash -> {kind, name, meta}
    this.writable = false
    this.readOnly = 'Audio is never changed in place: save it as a new file'
  }


  carries() {return false}
  learn(hash, entry) {if (!this.info.has(hash)) this.info.set(hash, entry)}

  at(hash) {
    const i = this.info.get(hash)
    return {source: 'blob', kind: i?.kind ?? 'sample',
      path: pathOf(hash, i?.name), hash}
  }

  uriOf(kind, path) {return `blob:${idOf(path)}`}


  async get(kind, path) {
    const hash = idOf(path), i = this.info.get(hash)
    return {path, hash, mtime: 0, meta: i?.meta ?? {}, done: true}
  }


  // ...or fetched, once however many ask (see LibraryStore.fetched)
  async load(kind, path) {
    const hash = idOf(path)
    const here = await user.blob(hash) ?? await disk.blob?.(hash)
    if (here) return here

    await user.fetched(hash)
    return user.blob(hash)
  }


  preview(kind, path) {return user.previewOf(idOf(path))}
  putPreview(kind, path, data) {return user.putPreviewOf(idOf(path), data)}
}


export const blobs = new Blobs


// A container's table learned: what its references mean
export function learn(container) {
  for (const [hash, entry] of Object.entries(container?.blobs ?? {}))
    blobs.learn(hash, entry)
}
