import {KINDS}  from './mediaKinds.js'
import {hashOf} from './blobHash.js'
import {http}   from './sync.js'
import {dirOf, joinPath, stemName, baseName} from './mediaPath.js'

// What the open project uses of someone else's (see docs/Storage.md,
// Sharing): a source beside what ships and the user's own, read-only and
// listing nothing.  It is reached only by the ids in the project, each at the
// save it is pinned to -- the manifest of a link being looked at, read
// through the link, or a remix's refs, read as anything the account holds.
// Bytes come once a session, each checked against its name; a sample's pages
// are cached by that name as the user's own are (see idbPages.cacheKey).

// `kick.wav` taken, `kick 2.wav`: two owners' files of one name
const numbered = (path, i) => joinPath(dirOf(path),
  `${stemName(path)} ${i}${baseName(path).slice(stemName(path).length)}`)

class ShareSource {
  constructor() {
    this.writable = false
    this.readOnly = 'Someone else’s media is read-only'
    this.close()
  }


  // `entries`, `[{id, kind, path, hash, size, meta}]` (see share.manifestOf),
  // through the link `code`, or held by the account without one
  open(code, entries, published) {
    this.close()
    this.code      = code
    this.published = published

    for (const a of entries) {
      let path = a.path
      for (let i = 2; this.paths.has(`${a.kind}/${path}`); i++)
        path = numbered(a.path, i)

      this.ids.set(a.id, {...a, path})
      this.paths.set(`${a.kind}/${path}`, a.id)
    }
  }


  close() {
    this.code  = null
    this.ids   = new Map     // id -> its manifest entry
    this.paths = new Map     // kind/path -> id
    this.bytes = new Map     // hash -> its Blob, on its way
  }


  carries()        {return false}
  idOf(kind, path) {return this.paths.get(`${kind}/${path}`)}
  locate(id)       {return this.ids.get(id)}
  preview()        {return null}


  get(kind, path) {
    const a = this.ids.get(this.idOf(kind, path))
    return a ? {path, hash: a.hash, size: a.size, mtime: this.published,
      meta: a.meta ?? {}} : null
  }


  async load(kind, path) {
    const a = this.get(kind, path)
    if (!a) throw new Error(`Not in this share: ${path}`)

    const blob = await this.blob(a.hash)
    return KINDS[kind]?.text ? blob.text() : blob
  }


  // Once however many ask
  blob(hash) {
    let got = this.bytes.get(hash)

    if (!got) {
      got = this.fetch(hash).catch(e => {this.bytes.delete(hash); throw e})
      this.bytes.set(hash, got)
    }

    return got
  }


  async fetch(hash) {
    const {url} = await http.get(this.code
      ? `/api/shares/${this.code}/blobs/${hash}` : `/api/blobs/${hash}`)
    const blob  = await http.bytes(url)
    if (await hashOf(blob) != hash) throw new Error('Not what was shared')
    return blob
  }
}


export default new ShareSource
