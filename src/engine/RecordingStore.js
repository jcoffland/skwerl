// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry from './MediaRegistry.js'
import {isDir}  from './mediaPath.js'

// Automatic recordings are user media like anything else -- kind `recording` in
// the library's own store, which is where the chunked writes this needs come
// from: a clip is stored as it arrives, so memory stays flat however long the
// engine runs and a take survives the tab dying mid-recording.
//
// What lives here is the policy the store knows nothing about: a recording's
// identity is its name, only a finalized clip counts, and there is a limit on
// how many are kept.  A recording is `done` only once it is finalized; anything
// else is an orphan for recover() to close out on the next load.
//
// A take is written into `recent`, and that folder is the whole of what the
// limit and the quota act on.  Moving a clip out of it -- into a folder of the
// user's own -- is what keeping one means: nothing here can then reach it.
// A song render is kept from the start: it goes into `renders`, which nothing
// prunes.

const KIND = 'recording'

export const FOLDER  = 'recent'
export const RENDERS = 'renders'
export const MAX_RECORDINGS = 10
export const MIN_SECONDS    = 2      // shorter than this isn't worth keeping

const PREFIX = `${FOLDER}/`
const recent = path => path.startsWith(PREFIX) && !isDir(path)


// The dialog wants one flat record, and `id` is the store's path
const record = item =>
  item && {id: item.path, ...item.meta, size: item.size, done: item.done}


class RecordingStore {
  // Wherever the app is writing now (see MediaRegistry.defaultSource).  Read
  // per call rather than held: a clip is written over minutes and the store
  // under it is not this module's to pin.
  get store() {return registry.store()}


  persist() {return this.store.persist()}
  usage()   {return this.store.usage()}


  // The name is the path, so it cannot carry a separator or hide itself.  A
  // repeat within the same second gets a suffix rather than overwriting the
  // take in progress.
  async path(name, folder) {
    name = `${folder}/` + name.replace(/\//g, '-').replace(/^\.+/, '')

    const taken = new Set((await this.store.all(KIND)).map(i => i.path))
    if (!taken.has(name)) return name

    for (let i = 2; ; i++)
      if (!taken.has(`${name} ${i}`)) return `${name} ${i}`
  }


  // meta: {name, project, mime, ext, slice}
  async create(meta, folder = FOLDER) {
    const path = await this.path(meta.name, folder)

    // So the folder is there to move clips out of before there is anything in
    // it to move, and stays once the last take has been pruned
    await this.store.mkdir(KIND, folder)

    return this.store.create(KIND, path,
      {...meta, date: Date.now(), sec: 0, chunks: 0})
  }


  append(id, seq, blob) {return this.store.append(KIND, id, seq, blob)}


  // `size` and `done` belong to the item; everything else is the clip's own
  async update(id, fields) {
    const {size, done, ...meta} = fields
    const item = {}

    if (size != undefined) item.size = size
    if (done != undefined) item.done = done
    if (Object.keys(meta).length) item.meta = meta

    return record(await this.store.update(KIND, id, item))
  }


  finish(id, sec, size) {return this.update(id, {sec, size, done: true})}


  async get(id) {return record(await this.store.get(KIND, id))}


  // Newest first, which is the order the dialog lists them in.  Only what is
  // in `recent`: a clip moved elsewhere is one the user asked to keep, and
  // this is what prune() and the quota guard act on.
  async list() {
    return (await this.store.all(KIND)).filter(i => i.done && recent(i.path))
      .map(record).sort((a, b) => b.date - a.date)
  }


  // The clip itself, reassembled from its chunks
  async blob(id) {
    const data = await this.store.load(KIND, id)
    if (data instanceof Blob) return data

    const rec = await this.get(id)
    return new Blob([data], {type: rec?.mime || 'audio/webm'})
  }


  remove(id) {return this.store.remove(KIND, id)}
  clear()    {return this.store.clear(KIND)}


  // Drop the oldest past the limit.  Called after each recording finalizes, so
  // it only ever has one or two to remove.
  async prune(max = MAX_RECORDINGS) {
    const recs = await this.list()

    for (const rec of recs.slice(max)) await this.remove(rec.id)

    return Math.max(0, recs.length - max)
  }


  // Close out anything a crash left open: its chunks are already stored, so
  // the clip is intact up to the last one written.
  async recover() {
    for (const item of await this.store.all(KIND)) {
      if (item.done) continue

      const rec  = record(item)
      const blob = await this.blob(rec.id)

      // What the recorder measured, which is exact.  The chunk count is only a
      // fallback for a clip that died before its first metadata update -- and
      // it rounds a five-second take down to nothing.
      const sec = rec.sec || rec.chunks * (rec.slice || 5)

      if (blob.size && MIN_SECONDS <= sec)
        await this.finish(rec.id, sec, blob.size)
      else await this.remove(rec.id)
    }
  }
}


export default new RecordingStore
