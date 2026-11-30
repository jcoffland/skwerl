// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {piecesOf, PIECE} from './blobHash.js'
import {http as server} from './server.js'
import disk    from './MediaLibrary.js'

// The library in this browser and the account's on the server made one (see
// docs/Storage.md, Sync).  Offline first: the app writes here and never waits
// on this.  What changed here is pushed -- each blob before what lists it,
// entries before their versions -- and what changed there is pulled.  Bytes
// come when something reads them.
//
// A push never stops at one refusal (Joseph, 2026-11-06): over quota, what
// fits goes up, the rest stays here unsent, and the user is told.

const PULL  = 60e3     // ms between pulls
const QUIET = 2e3      // ms after a change before it is pushed
const REV   = name => `skwerl-rev-${name}`

// A take nobody kept stays in this browser (Joseph, 2026-11-06)
const stays = rec => rec.kind == 'recording' &&
  (rec.path ?? rec.gone ?? '').startsWith('recent/')


export class Sync {
  // `http` is the server's, as engine/server.js reaches it; a test's own
  // stands in for it
  constructor(store, say = () => {}, http = server) {
    this.store = store
    this.say   = say
    this.http  = http
  }


  start() {
    this.store.synced = true
    this.store.remote = hash => this.fetchBlob(hash)

    this.off   = this.store.onChange(() => this.soon())
    this.timer = setInterval(() => this.run(), PULL)
    return this.run()
  }


  stop() {
    this.off?.()
    clearInterval(this.timer)
    clearTimeout(this.wait)
    this.store.synced = false
    this.store.remote = null
  }


  soon() {
    clearTimeout(this.wait)
    this.wait = setTimeout(() => this.run(), QUIET)
  }


  // One at a time: a run asked for during one follows it
  run() {
    if (this.running) return this.again ??= this.running.then(() => {
      this.again = null
      return this.run()
    })

    return this.running = this.push().then(() => this.pull())
      .catch(e => console.log(`Sync: ${e.message}`))
      .finally(() => this.running = null)
  }


  // --- Push ----------------------------------------------------------------
  async push() {
    const refused = []
    const each = async (list, fn) => {
      for (const it of list)
        try {await fn(it)}
        catch (e) {
          if (e.status) refused.push(e.message)
          else throw e      // the network: the next run tries again
        }
    }

    await each(await this.store.dirty(), rec => this.entry(rec))
    await each(await this.store.unsent('versions'), row => this.version(row))
    await each(await this.store.unsent('scratch'), row => this.scratch(row))

    if (refused.length) this.say(`Not synced: ${refused.length} ` +
      `item${refused.length == 1 ? '' : 's'} kept in this browser -- ` +
      refused[0])
  }


  async entry(rec) {
    if (!stays(rec)) {
      if (rec.gone != undefined)
        await this.http.set(`/library/${rec.id}`, {path: rec.gone,
          kind: rec.kind, deleted: true})

      else await this.holding(rec.hash ? [rec.hash] : [], () =>
        this.http.set(`/library/${rec.id}`, {path: rec.path,
          kind: rec.kind, hash: rec.hash ?? '', meta: JSON.stringify(
            rec.holder ? {...rec.meta, holder: true} : rec.meta ?? {})}))
    }

    await this.store.clean(rec.id, rec.dirty)
  }


  // What a version lists that this browser has the bytes of goes up first; a
  // remix's, which it may not, the share lists (see VersionAdd) -- and one
  // dropped here, gone there
  async version(row) {
    if (row.deleted)
      await this.http.del(`/versions/${row.id}`).catch(e => {
        if (e.status != 404) throw e
      })

    else await this.holding(row.blobs, () =>
      this.http.post(`/library/${row.entry}/versions`, {version: row.id,
        saved: row.saved, json: row.json, blobs: JSON.stringify(row.blobs),
        share: row.share ?? ''}))

    await this.store.sent('versions', row.id)
  }


  async scratch(row) {
    if (row.deleted)
      await this.http.del(`/scratch/${row.id}`).catch(e => {
        if (e.status != 404) throw e
      })

    else await this.holding(row.blobs, () =>
      this.http.set(`/scratch/${row.id}`, {entry: row.entry ?? '',
        name: row.name ?? '', json: row.json, blobs: JSON.stringify(row.blobs),
        share: row.share ?? ''}))

    await this.store.sent('scratch', row.id, row.touched)
  }


  // A write naming `hashes`, their bytes sent first.  `up` is only what this
  // browser last heard: a hold goes with whatever held it, a deleted entry or
  // a thinned version, and the bytes after it.  So a write refused for a blob
  // not held sends them again, and is tried once more.
  async holding(hashes = [], write) {
    for (const hash of hashes) await this.upload(hash)

    try {return await write()}
    catch (e) {
      if (!/not held/i.test(e.message)) throw e
      for (const hash of hashes) await this.upload(hash, true)
      return write()
    }
  }


  // Bytes the account may not hold yet: always uploaded where it does not,
  // whoever else does (see api/sign.js) -- a piece at a time, each checked by
  // the store against the hash it was signed for.  What ships goes up the
  // same way: what an account lists, it holds.
  async upload(hash, again = false) {
    if (!again && await this.store.isUp(hash)) return

    const data = await this.store.blob(hash) ?? await disk.blob?.(hash)
    if (!data) return
    const blob = data instanceof Blob ? data : new Blob([data])

    const {pieces} = await piecesOf(blob)
    const got = await this.http.post('/blobs', {hash, size: blob.size,
      pieces: pieces.join('')})

    if (!got.held) {
      for (let i = 0; i < pieces.length; i++)
        await this.http.put(got.urls[i],
          blob.slice(i * PIECE, (i + 1) * PIECE), pieces[i])
      await this.http.post(`/uploads/${got.upload}/done`)
    }

    await this.store.up(hash)
  }


  // --- Pull ----------------------------------------------------------------
  async pull() {
    const key   = REV(this.store.name)
    let since   = 0
    try {since = +localStorage.getItem(key) || 0} catch (e) {}

    const got   = await this.http.get(`/library?since=${since}`)
    const saves = new Map
    for (const v of got.versions ?? [])
      saves.set(v.entry, [...saves.get(v.entry) ?? [], v])

    const read = async id => (await this.http.get(`/versions/${id}`)).json
    for (const e of got.entries ?? [])
      await this.store.merge(e, saves.get(e.id) ?? [], read)

    try {localStorage.setItem(key, got.rev)} catch (e) {}
  }


  async fetchBlob(hash) {
    return this.http.bytes((await this.http.get(`/blobs/${hash}`)).url)
  }
}
