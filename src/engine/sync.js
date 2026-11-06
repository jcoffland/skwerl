import user       from './AssetStore.js'
import {piecesOf, PIECE} from './blobHash.js'
import {hidden, isDir, versionPath} from './mediaPath.js'

// What changed in this browser's library, sent to the account it is signed in
// to (see docs/Storage.md, Sync).  The store says what has changed -- a record
// whose `dirty` count is up -- and this sends each of its saves the server has
// not had: its versions, then what it holds now, each stamped with when it
// was saved.  The server keeps every one and calls the latest the head.
//
// A save whose bytes the account already holds is one request.  One it does
// not is an upload: a URL a piece, straight to the store, and `done` (see
// api/library.yaml).  Bytes are never sent before the server has been asked.
//
// Pull is the other way: every asset changed in the account past the last
// rev seen here, merged into the store with its saves -- the latest of all of
// them the head (see AssetStore.merge).  What comes is names: bytes come when
// something reads them, through the store's `remote`.
//
// A move, a rename or a deletion is no save, so it goes on its own: where a
// record is after its saves have gone, or that it is gone (a tombstone, see
// AssetStore.remove).  Pulled, a deletion deletes here, unless this device
// has saves the account has not seen.
//
// Bytes the account has are let go from this device when it runs short of
// room, the least recently read first (see evict): the names stay, and a read
// fetches them again.

const API = '/api'

// What stays on this device: a write not finished, the autosaved session and
// anything else dotted, a take nobody kept, what the user chose to keep here
// at a first sign-in, and the versions of a library entry -- a holder, no file
// of its own anywhere else.  A tombstone goes, unless what it was would not.
export function stays(rec) {
  const path = rec.path ?? rec.gone
  return !!rec.local || !!rec.holder ||
    (rec.gone == undefined && !rec.done) ||
    (hidden(path) && !isDir(path)) ||
    (rec.kind == 'recording' && path.startsWith('recent/'))
}


// Every save a record has, oldest first, each where it is read from
const saves = rec => [
  ...(rec.versions ?? []).map(v => ({saved: v.stamp, hash: v.hash,
    meta: v.meta, at: versionPath(rec.path, v.stamp)})),
  ...rec.hash ? [{saved: rec.mtime, hash: rec.hash, meta: rec.meta,
    at: rec.path}] : [],
]


const b64 = hex =>
  btoa(String.fromCharCode(...hex.match(/../g).map(h => parseInt(h, 16))))


// One save to the server.  The bytes are hashed again as they are read: what
// is sent has to be what the store says it is.
async function send(http, store, rec, save) {
  const data = await store.load(rec.kind, save.at)
  const blob = data instanceof Blob ? data : new Blob([data])
  const {hash, pieces} = await piecesOf(blob)
  if (hash != save.hash) throw new Error(`${rec.path} is not what was saved`)

  const got = await http.post(`${API}/assets/${rec.id}/versions`,
    {kind: rec.kind, path: rec.path, hash, size: blob.size,
      pieces: pieces.join(''), saved: save.saved,
      meta: JSON.stringify(save.meta ?? {})})
  if (got?.held) return

  for (let i = 0; i < got.urls.length; i++)
    await http.put(got.urls[i], blob.slice(i * PIECE, (i + 1) * PIECE),
      b64(pieces[i]))

  await http.post(`${API}/uploads/${got.upload}/done`, {})
}


// Everything changed here, sent: each save the account has not had, then
// where the record is now, or that it is gone.  A record is clean once all of
// it is there and it has not changed again meanwhile.  -> how many were sent
export async function push(http, store = user, onProgress = null) {
  const recs = (await store.dirty()).filter(r => !stays(r))

  for (let i = 0; i < recs.length; i++) {
    const rec  = recs[i]
    const gone = rec.gone != undefined
    onProgress?.(i / recs.length, rec.path ?? rec.gone)

    if (!gone)
      for (const save of saves(rec)) {
        if (rec.up?.includes(save.saved)) continue
        await send(http, store, rec, save)
        await store.pushed(rec.id, save.saved)
      }

    await http.set(`${API}/assets/${rec.id}`,
      {path: gone ? rec.gone : rec.path, deleted: gone})
    await store.clean(rec.id, rec.dirty)
  }

  return recs.length
}


// What changed in the account past `since`, merged in.  -> the rev it is at
export async function pull(http, store = user, since = 0) {
  const got = await http.get(`${API}/assets?since=${since}`)
  const by  = new Map

  for (const v of got.versions ?? [])
    by.set(v.asset, [...by.get(v.asset) ?? [], {saved: +v.saved, hash: v.hash,
      size: +v.size, meta: typeof v.meta == 'string' ? JSON.parse(v.meta)
        : v.meta ?? {}}])

  for (const asset of got.assets ?? [])
    await store.merge(asset, by.get(asset.id) ?? [])

  return +got.rev
}


// Bytes the account has, let go from this device until `need` bytes are free:
// the least recently read first, and only those every holder of which is
// sent and clean -- never what only this device has.  -> bytes freed
export async function evict(store, need) {
  let freed = 0

  for (const blob of await store.byUse()) {
    if (need <= freed) break

    const holders = await store.holdersOf(blob.hash)
    if (holders.every(r => !r.dirty && !stays(r)))
      freed += await store.forget(blob.hash)
  }

  return freed
}


// A blob's bytes, from wherever the account keeps them
export async function fetchBlob(http, hash) {
  const {url} = await http.get(`${API}/blobs/${hash}`)
  return http.bytes(url)
}


// The server, as the browser reaches it: the page's own origin and cookie.
// What it refuses is said in its words, without the database's error number.
async function call(method, path, body) {
  const rsp = await fetch(path, {method, credentials: 'same-origin',
    ...body && {headers: {'content-type': 'application/json'},
      body: JSON.stringify(body)}})
  const out = await rsp.json().catch(() => null)
  if (!rsp.ok) throw new Error((out?.error ?? out?.message ?? rsp.statusText)
    .replace(/^DB:\d+: /, ''))
  return out
}


export const http = {
  get:  path         => call('GET', path),
  post: (path, body) => call('POST', path, body),
  set:  (path, body) => call('PUT', path, body),
  del:  path         => call('DELETE', path),

  async bytes(url) {
    const rsp = await fetch(url)
    if (!rsp.ok) throw new Error(`fetch: ${rsp.status} ${rsp.statusText}`)
    return rsp.blob()
  },

  async put(url, blob, sum) {
    const rsp = await fetch(url, {method: 'PUT', body: blob,
      headers: {'x-amz-checksum-sha256': sum}})
    if (!rsp.ok) throw new Error(`upload: ${rsp.status} ${rsp.statusText}`)
  },
}


// Syncing while signed in: at once, a few seconds after the library last
// changed, and every minute -- a pull then a push, one at a time, and one more
// after it if anything changed while it ran.  The rev pulled to is kept per
// account, so the next pull asks only for what came after it.
const SETTLE = 5e3
const EVERY  = 60e3

// The share of the origin's quota past which bytes are let go, and the share
// they are let go down to
const CROWDED = 0.7
const ROOMY   = 0.5

// `onSynced` is what else of the account is to be brought up to date after
// each run (see App.adopt).
export class Sync {
  constructor(store = user, onMessage = () => {}, onSynced = null) {
    this.store     = store
    this.onMessage = onMessage
    this.onSynced  = onSynced
  }


  start(uid, onProgress = null) {
    this.key = `skwerl-rev:${uid}`
    this.store.remote = hash => fetchBlob(http, hash)
    if (this.timer) return this.run(onProgress)

    this.timer = setInterval(() => this.run(), EVERY)
    this.off   = this.store.onChange(() => {
      clearTimeout(this.settle)
      this.settle = setTimeout(() => this.run(), SETTLE)
    })

    return this.run(onProgress)
  }


  stop() {
    this.store.remote = null
    clearInterval(this.timer)
    clearTimeout(this.settle)
    this.off?.()
    this.timer = this.off = null
  }


  // -> when it is done, this one or the one it joined, and anything changed
  // meanwhile with it
  run(onProgress = null) {
    if (this.running) {this.again = true; return this.running}

    return this.running = this.loop(onProgress)
      .finally(() => this.running = null)
  }


  async loop(onProgress) {
    try {
      do {
        this.again = false

        let since = 0
        try {since = +localStorage.getItem(this.key) || 0} catch (e) {}
        const rev = await pull(http, this.store, since)
        try {localStorage.setItem(this.key, rev)} catch (e) {}

        await push(http, this.store, onProgress)
        await this.onSynced?.()

        const {usage, quota} = await this.store.usage()
        if (quota && quota * CROWDED < usage)
          await evict(this.store, usage - quota * ROOMY)
      } while (this.again)

    } catch (e) {this.onMessage(`Library not synced: ${e.message}`)}
  }
}
