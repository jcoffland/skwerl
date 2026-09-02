import disk from './MediaLibrary.js'
import user, {isDir} from './UserMedia.js'

// One way to reach every kind of data Skwerl holds, whatever is holding it.
// Sources are `disk` (shipped, read-only), `user` (this browser) and, later,
// `cloud` -- see docs/Cloud_Library.md.  Everything above this module works in
// URIs and never talks to a provider directly.

// `text` kinds are stored and returned as strings; the rest are bytes.  `exts`
// is what an imported file is recognised by -- .wav belongs to two kinds, which
// is why importing has to look inside one (see mediaImport.js).
export const KINDS = {
  // Two formats in one bucket, because they are the same thing to look for: a
  // `.wav` of raw samples (Serum's, import/export only) and a `.skwerl-wt` frame
  // document, which is what a shape is KEPT as (see engine/frameDoc.js).  A
  // reader tells them apart by the extension, not by the kind.
  wavetable: {label: 'Wavetables', disk: true,  exts: ['.wav', '.skwerl-wt'],
    icon: 'fa-area-chart'},
  sample:    {label: 'Samples',    disk: true,  exts: ['.wav'],
    icon: 'fa-file-audio-o'},
  midi:      {label: 'MIDI',       disk: true,  exts: ['.mid', '.midi'],
    icon: 'fa-music'},
  curve:     {label: 'Curves',     disk: true,  exts: ['.skwerl-curve'],
    icon: 'fa-line-chart', text: true},
  seq:       {label: 'Sequences',  disk: true,  exts: ['.skwerl-seq'],
    icon: 'fa-th', text: true},
  // No shipped side: what would be in one is the EQ's built-in presets, and
  // those are a module rather than files (see ui/eqPresets.js)
  eq:        {label: 'EQ Settings', disk: false, exts: ['.skwerl-eq'],
    icon: 'fa-sliders', text: true},
  project:   {label: 'Projects',   disk: true,  exts: ['.skwerl'],
    icon: 'fa-sitemap', text: true},
  library:   {label: 'Libraries',  disk: true,  exts: ['.skwerl-lib'],
    icon: 'fa-book', text: true},
  recording: {label: 'Recordings', disk: false, exts: [],
    icon: 'fa-microphone'},
}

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

// Which of the two wavetable formats a path is.  The extension and not the kind,
// because both live under `wavetable` -- they are the same thing to go looking
// for, and only a reader cares which it got.
export const WT_EXT = '.skwerl-wt'
export const isWaveDoc = path => !!path && path.endsWith(WT_EXT)

export const baseName = path => path.split('/').pop()

// A name in a folder, where the library's root is the empty folder
export const joinPath = (dir, name) => dir ? `${dir}/${name}` : name

// ...and without its extension: what the item was CALLED when it was saved.
// That is the only name a media file carries -- the contents of a curve or a
// pattern hold none -- so it is what anything naming itself after one uses.
export const stemName = path => baseName(path).replace(/\.[^./]+$/, '')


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
    // goes through put(), while internal autosaves -- the session project, a
    // library's own persistence, a recording -- talk to `user` directly.  The
    // UI installs the hook; without one a write just proceeds.
    this.confirm = null
  }


  provider(source) {
    const p = providers[source]
    if (!p) throw new Error(`Unknown media source: ${source}`)
    return p
  }


  // Which source/kind pairs exist at all
  *slots(filter = {}) {
    for (const source of Object.keys(providers)) {
      if (filter.source && filter.source != source) continue

      for (const [kind, spec] of Object.entries(KINDS)) {
        if (filter.kind && filter.kind != kind) continue
        if (source == 'disk' && !spec.disk) continue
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

      try {files = (await this.provider(source).list(kind)).files}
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
    return this.provider(source).load(kind, path)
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

    try {return await this.provider(source).preview(kind, path)}
    catch (e) {return null}
  }


  // --- Writing -------------------------------------------------------------
  async exists(kind, path) {return !!await user.get(kind, path)}


  // Only the user source is writable; disk is what shipped.  Returns null if
  // an overwrite was declined, so a caller can tell that from a write.
  async put(kind, path, data, meta) {
    if (this.confirm && await this.exists(kind, path) &&
      !await this.confirm(kind, path)) return null

    return user.put(kind, path, data, meta)
  }


  remove(uri) {
    const {source, kind, path} = parse(uri)
    if (source != 'user') throw new Error('Built-in media is read-only')
    return user.remove(kind, path)
  }


  // Somewhere else in the same kind.  What an item IS does not change with the
  // folder it sits in, and a project references it by uri -- so a move breaks
  // that reference exactly as a rename would.
  async move(uri, dest) {
    const {source, kind, path} = parse(uri)
    if (source != 'user') throw new Error('Built-in media is read-only')
    if (dest == path) return uri

    await user.move(kind, path, dest)

    return format(source, kind, dest)
  }


  // Folders exist in the user's library only: disk is what shipped
  mkdir(kind, path)     {return user.mkdir(kind, path)}
  removeDir(kind, path) {return user.removeDir(kind, path)}


  // Anything that adds or drops an item says so here, so a view of the library
  // does not have to be told by whoever happened to write it
  onChange(fn) {return user.onChange(fn)}


  writable(uri) {return parse(uri)?.source == 'user'}
}


export default new MediaRegistry
