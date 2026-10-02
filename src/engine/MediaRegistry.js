import disk from './MediaLibrary.js'
import user from './UserMedia.js'
import {baseName, isDir, hidden, versionPath, stampOf} from './mediaPath.js'
import {thin} from './versions.js'
import {KINDS} from './mediaKinds.js'

// One way to reach every kind of data Skwerl holds, whatever is holding it.
// Sources are `disk` (shipped, read-only), `user` (this browser) and, later,
// `cloud` -- see docs/Cloud_Library.md.  Everything above this module works in
// URIs and never talks to a store directly.
//
// What a store has to implement is in docs/File_Access.md.  The optional half
// is called through `?.` here and nowhere else: a source that ships things has
// no writes, no folders and no change to announce.

// What a path means, and what the library holds, are the same wherever it is
// held -- so neither is any one store's (see mediaPath.js, mediaKinds.js).
// Re-exported, so nothing that reads them had to move.
export {baseName, dirOf, joinPath, stemName, hidden, DIR, isDir}
  from './mediaPath.js'
export {KINDS, isReferenced} from './mediaKinds.js'

export const SOURCES = {disk: {label: 'Skwerl'}, user: {label: 'Local'}}

const providers = {disk, user}

const URI = /^(\w+):(\w+)\/(.+)$/


// `disk:wavetable/cymatics/Bass/Growl 01.wav`.  A bare path is a disk wavetable:
// it is how every project written so far stores one.
export function parse(uri) {
  if (!uri) return null

  const m = URI.exec(uri)
  if (m && providers[m[1]] && KINDS[m[2]])
    return {source: m[1], kind: m[2], path: m[3]}

  return {source: 'disk', kind: 'wavetable', path: uri}
}


export const format = (source, kind, path) => `${source}:${kind}/${path}`

// One of a file's earlier versions, where it is read (see MediaRegistry.versions)
export function versionURI(uri, version) {
  const {source, kind} = parse(uri)
  return format(source, kind, version.path)
}

// Which of the two wavetable formats a path is.  The extension and not the kind,
// because both live under `wavetable` -- they are the same thing to go looking
// for, and only a reader cares which it got.
export const WT_EXT = '.skwerl-wt'

// ...and a SAMPLE DOCUMENT, which lives under `sample` beside the audio files.
// It holds no audio at all: it names one and says which stretches of it to
// play and what to do to each (see engine/sampleDoc.js).
export const SAMP_EXT = '.skwerl-samp'

export const isWaveDoc = path => !!path && path.endsWith(WT_EXT)
export const isSampleDoc = path => !!path && path.endsWith(SAMP_EXT)


// `kind:curve growl` -- either half may be missing
export function parseQuery(query) {
  const words = []
  let kind    = null

  for (const word of String(query || '').trim().split(/\s+/)) {
    const m = /^kind:(\w+)$/.exec(word)
    if (m && KINDS[m[1]]) kind = m[1]
    else if (word) words.push(word.toLowerCase())
  }

  return {kind, text: words.join(' ')}
}


// Group a flat listing into {name, path, dirs, files} for a folder view.  A
// folder marker makes the folder it names and nothing else, which is how an
// empty one is reached at all (see UserMedia.mkdir).
export function tree(files) {
  const root = {name: '', path: '', dirs: [], files: []}

  for (const file of files) {
    const parts = file.path.split('/')
    const name  = parts.pop()
    let node    = root

    for (const part of parts) {
      let next = node.dirs.find(d => d.name == part)
      if (!next) node.dirs.push(next =
        {name: part, path: node.path ? `${node.path}/${part}` : part,
          dirs: [], files: []})
      node = next
    }

    if (!file.dir) node.files.push({...file, name})
  }

  return root
}


class MediaRegistry {
  constructor() {
    // Overwriting is asked about in one place: every write the user asks for
    // goes through put(), while one nothing asked for -- the session project, a
    // library's own persistence, a recording -- goes through write().  The UI
    // installs the hook; without one a write just proceeds.
    this.confirm = null

    // Where a write that names no source goes.  `user` today; the signed in
    // account once there is one, and moving it is the whole of what swapping
    // the storage medium means (see docs/File_Access.md).
    this.defaultSource = 'user'
  }


  store(source = this.defaultSource) {
    const s = providers[source]
    if (!s) throw new Error(`Unknown media source: ${source}`)
    return s
  }


  // ...and one that can be written to.  Shipped media is what shipped.
  writeStore(source) {
    const store = this.store(source)
    if (!store.writable) throw new Error('Built-in media is read-only')
    return store
  }


  // Whether a source has a kind at all, which is the source's own answer --
  // the shipped set holds no EQ settings and no recordings, and a third source
  // will have a list of its own.  The one place that question is asked.
  carries(source, kind) {
    return !!KINDS[kind] && !!this.store(source).carries(kind)
  }


  // Which source/kind pairs exist at all
  *slots(filter = {}) {
    for (const source of Object.keys(providers)) {
      if (filter.source && filter.source != source) continue

      for (const kind of Object.keys(KINDS)) {
        if (filter.kind && filter.kind != kind) continue
        if (!this.carries(source, kind)) continue
        yield {source, kind}
      }
    }
  }


  // Every item a filter allows, flat.  A source that cannot be reached is
  // reported as empty rather than failing the whole listing: no media server
  // in a bare checkout must not empty the user's own library.
  //
  // `dirs` asks for folder markers along with the files -- what a tree wants
  // and a listing of media does not.
  async list(filter = {}) {
    const jobs = [...this.slots(filter)].map(async ({source, kind}) => {
      let files = []

      try {files = (await this.store(source).list(kind)).files}
      catch (e) {
        console.log(`No ${source} ${kind} media: ${e.message}`)
        return []
      }

      return files.map(f => ({...f, source, kind, dir: isDir(f.path),
        name: baseName(f.path), uri: format(source, kind, f.path)}))
    })

    const items = (await Promise.all(jobs)).flat()
      .filter(i => filter.dirs || !i.dir)
    const want  = filter.text?.toLowerCase()

    return want
      ? items.filter(i => `${i.kind} ${i.path}`.toLowerCase().includes(want))
      : items
  }


  // --- One item ------------------------------------------------------------
  raw(uri) {
    const {source, kind, path} = parse(uri)
    return this.store(source).load(kind, path)
  }


  // The record -- size, mtime, meta -- without reading what is in it.  A file
  // on disk has only what its listing said.
  item(uri) {
    const {source, kind, path} = parse(uri)
    return this.store(source).get(kind, path)
  }


  async bytes(uri) {
    const data = await this.raw(uri)
    if (data instanceof ArrayBuffer) return data
    if (typeof data == 'string') return new TextEncoder().encode(data).buffer
    return data.arrayBuffer()
  }


  async text(uri) {
    const data = await this.raw(uri)
    if (typeof data == 'string') return data
    if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
    return data.text()
  }


  async json(uri) {return JSON.parse(await this.text(uri))}


  // Whatever the source has ready; null means the caller should render the
  // item itself.  Disk previews are generated server-side, user previews are
  // generated in the browser and cached on write.
  async preview(uri) {
    const {source, kind, path} = parse(uri)

    try {return await this.store(source).preview(kind, path)}
    catch (e) {return null}
  }


  // One built here, offered back to the store holding the item.  A source that
  // caches nothing drops it, and it is made again next session.
  putPreview(uri, data) {
    const {source, kind, path} = parse(uri)
    return this.store(source).putPreview?.(kind, path, data)
  }


  // --- Writing -------------------------------------------------------------
  async exists(kind, path, source) {
    return !!await this.store(source).get(kind, path)
  }


  // A write the user asked for, so the overwrite question is asked here and
  // nowhere else.  Returns null if it was declined, so a caller can tell that
  // from a write.
  async put(kind, path, data, meta, source) {
    if (this.confirm && await this.exists(kind, path, source) &&
      !await this.confirm(kind, path)) return null

    return this.write(kind, path, data, meta, source)
  }


  // ...and one nothing asked for: an autosave, a library persisting itself, a
  // project installing its own media.  There is no slot to defend.
  //
  // Both keep what they replace, for a kind that has versions: a save, a Save
  // Library, an import over a project of the same name.  Never a hidden slot
  // -- the autosaved session is the app's, not a file of anyone's.
  async write(kind, path, data, meta, source) {
    if (KINDS[kind]?.versions && !hidden(path))
      await this.keep(kind, path, source)

    return this.writeStore(source).put(kind, path, data, meta)
  }


  // A file's versions go with it (see keep)
  async remove(uri) {
    const {source, kind, path} = parse(uri)
    const store = this.writeStore(source)

    for (const v of await this.versions(uri)) await store.remove(kind, v.path)
    return store.remove(kind, path)
  }


  // --- Versions ------------------------------------------------------------
  // What a file was each time it was saved, newest first.  Hidden records of
  // the same kind beside it (see mediaPath.versionPath), so one file is all a
  // listing shows, and a folder moved or a workspace exported takes them along
  // without being told.
  async versions(uri) {
    const {source, kind, path} = parse(uri)
    const all = await this.store(source).all?.(kind) ?? []

    return all.map(i => ({...i, stamp: stampOf(path, i.path)}))
      .filter(i => i.done && i.stamp != undefined)
      .sort((a, b) => b.stamp - a.stamp)
  }


  // ...and one of them gone for good
  removeVersion(uri, version) {
    const {source, kind} = parse(uri)
    return this.writeStore(source).remove(kind, version.path)
  }


  // Before a save overwrites: what stands there becomes a version, stamped
  // with when it was saved, and the versions are thinned (see versions.thin).
  async keep(kind, path, source) {
    const store = this.writeStore(source)
    const item  = await store.get(kind, path)
    if (!item?.done) return

    await this.addVersion(kind, path, item.mtime,
      () => store.load(kind, path), item.meta, source)
  }


  // A version of `path` as it was at `stamp`, and the versions thinned.  `read`
  // gives the data, and is only asked when there is no version at that stamp
  // yet.  Also for a document that is not a stored file of its own: a library
  // entry lives in its library's (see Libraries.keepEntry).
  async addVersion(kind, path, stamp, read, meta, source) {
    const store = this.writeStore(source)

    // One save, one version: a stamp already kept is this very save
    const at = versionPath(path, stamp)
    if (!await store.get(kind, at))
      await store.put(kind, at, await read(), meta)

    const all  = await this.versions(format(source ?? this.defaultSource,
      kind, path))
    const kept = new Set(thin(all.map(v => v.stamp)))

    for (const v of all)
      if (!kept.has(v.stamp)) await store.remove(kind, v.path)
  }


  // Somewhere else in the same kind.  What an item IS does not change with the
  // folder it sits in, and a project references it by uri -- so a move breaks
  // that reference exactly as a rename would.
  // A move can land on something, so it asks the same question a save does and
  // in the same place (see put).  Null means it was declined, so a caller can
  // tell that from a move that happened.
  //
  // The store refuses to move onto an occupied path rather than deciding for
  // itself what an overwrite means, so what stood there is dropped here first
  // -- after the answer, never before it.
  async move(uri, dest) {
    const {source, kind, path} = parse(uri)
    if (dest == path) return uri

    const store = this.writeStore(source)
    const to    = format(source, kind, dest)

    if (await this.exists(kind, dest, source)) {
      if (this.confirm && !await this.confirm(kind, dest)) return null
      await this.remove(to)
    }

    for (const v of await this.versions(uri))
      await store.move(kind, v.path, versionPath(dest, v.stamp))
    await store.move(kind, path, dest)

    return to
  }


  // Everything under a folder, re-keyed -- which is what renaming one is.  A
  // folder is a prefix rather than a thing, so there is nothing to rename: the
  // marker that makes an empty one exist is an item like any other and travels
  // with the rest (see mediaPath.DIR).
  //
  // `onClash` is asked ONCE, with every path already taken at the destination,
  // and answers whether to replace them -- a folder-full of separate dialogs is
  // not a question, it is an obstacle.  Without one a collision refuses the
  // whole rename rather than quietly writing over anything.
  //
  // Returns how many items moved, or null if it was declined.
  async moveDir(kind, path, dest, source, onClash = null) {
    const store = this.writeStore(source)
    const from  = `${path}/`

    const jobs = (await store.all(kind))
      .filter(i => i.path.startsWith(from))
      .map(i => ({from: i.path, to: `${dest}/${i.path.slice(from.length)}`}))
      .filter(j => j.to != j.from)

    if (!jobs.length) return 0

    const taken = new Set()
    for (const job of jobs)
      if (await store.get(kind, job.to)) taken.add(job.to)

    if (taken.size && !await onClash?.([...taken])) return null

    // All of what is replaced first, and its versions with it (see remove):
    // left behind, they would read as the history of what took its place
    for (const path of taken)
      await this.remove(format(source ?? this.defaultSource, kind, path))
    for (const job of jobs) await store.move(kind, job.from, job.to)

    return jobs.length
  }


  mkdir(kind, path, source) {return this.writeStore(source).mkdir(kind, path)}


  removeDir(kind, path, source) {
    return this.writeStore(source).removeDir(kind, path)
  }


  // Anything that adds or drops an item says so here, so a view of the library
  // does not have to be told by whoever happened to write it.  The SOURCE comes
  // with it: a listener holding something derived from an item needs the uri,
  // and the source is half of one.
  onChange(fn) {
    const offs = Object.entries(providers).map(([source, store]) =>
      store.onChange?.((kind, path) => fn(source, kind, path))).filter(Boolean)

    return () => offs.forEach(off => off())
  }


  writable(uri) {return !!providers[parse(uri)?.source]?.writable}
}


export default new MediaRegistry
