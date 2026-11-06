import user               from './AssetStore.js'
import registry, {parse}  from './MediaRegistry.js'
import shared             from './ShareSource.js'
import libraries          from './Libraries.js'
import {unpackProject, unpackLibrary} from './projectFile.js'
import {assetsOf}         from './mediaCarry.js'
import {stays, http, fetchBlob} from './sync.js'

// A project shared by link (see docs/Storage.md, Sharing): the project as the
// account holds it, beside a manifest of every asset of the user's own it
// uses, each at the save it is at -- so what a link shows never changes under
// whoever opens it.  One link a project; publishing again moves it on.

const API = '/api/shares'

export const linkOf = code => `${location.origin}/p/${code}`


// Why a record cannot be shared as it is here, if it cannot
const unsent = rec => !rec?.hash ? 'is not saved'
  : stays(rec) ? 'is kept on this device only'
  : rec.dirty ? 'is not synced yet' : null


// What a stored project's share pins, `[{id, kind, path, hash, size, meta}]`:
// everything it uses, as the account has it.  What the account does not have
// is named.
export async function manifestOf(uri, store = user) {
  const {project} = await unpackProject(await registry.raw(uri))
  const out = []

  for (const {id, kind, path} of await assetsOf(project, false)) {
    const rec = await store.record(kind, path)
    const why = unsent(rec)
    if (why) throw new Error(`${path} ${why}`)
    out.push({id, kind, path, hash: rec.hash, size: rec.size, meta: rec.meta})
  }

  return out
}


// A stored project published, once it and all it uses are synced.  -> code
export async function publish(http, uri, store = user) {
  const at  = parse(uri)
  const rec = await store.record(at.kind, at.path)
  const why = unsent(rec)
  if (why) throw new Error(`${at.path} ${why}`)

  const manifest = JSON.stringify(await manifestOf(uri, store))
  return (await http.post(API, {asset: at.id, hash: rec.hash, manifest})).code
}


// The account's shares, `[{code, asset, published}]`, and one taken down
export const sharesOf  = http => http.get(API)
export const unpublish = (http, code) => http.del(`${API}/${code}`)


// What a link shows, opened: its ids read through it from here on (see
// ShareSource), its libraries loaded beside the user's -- read-only, kept
// nowhere -- and the project.  -> {project, path, by, published}
export async function openShare(code) {
  closeShare()
  const snap      = await http.get(`${API}/${code}`)
  const manifest  = JSON.parse(snap.manifest)
  const published = +snap.published
  shared.open(code, manifest, published)

  for (const a of manifest)
    if (a.kind == 'library')
      a.lib = (await unpackLibrary(await shared.blob(a.hash))).lib
  libsOf(manifest)

  const {project} = await unpackProject(await shared.blob(snap.hash))
  return {project, path: snap.path, by: snap.by, published}
}


// ...and left
export function closeShare() {
  shared.close()
  libraries.unshare()
}


// A library among what is someone else's, loaded as the user's are -- a copy,
// as loading one changes it
const libsOf = list => {
  for (const a of list) if (a.lib) libraries.share(structuredClone(a.lib))
}


// The account's refs, `[{project, id, kind, path, hash, size}]`: what each of
// its remixes reads of others' (see docs/Storage.md, Sharing).  A library's
// own entries come with it, read ahead, so a project opens without waiting
// on the server -- and they are kept in this browser, across a reload.
const REFS = 'skwerl-refs'
let refs   = []
try {refs = JSON.parse(localStorage.getItem(REFS)) ?? []} catch (e) {}


export async function loadRefs() {
  const had = new Map(refs.map(r => [r.hash, r.lib]))
  const got = await http.get('/api/refs') ?? []

  for (const r of got)
    if (r.kind == 'library')
      r.lib = had.get(r.hash) ??
        (await unpackLibrary(await fetchBlob(http, r.hash))).lib

  refs = got
  try {localStorage.setItem(REFS, JSON.stringify(refs))} catch (e) {}
}


export function forgetRefs() {
  refs = []
  try {localStorage.removeItem(REFS)} catch (e) {}
}


// A project of the user's own opened: what it reads of others' through its
// refs, if it is a remix -- and no link's any more
export function openRefs(project) {
  closeShare()
  const mine = refs.filter(r => r.project == project)
  if (!mine.length) return

  shared.open(null, mine, 0)
  libsOf(mine)
}


// A link's project made the account's own, at `path`: a fork, its refs held
// (see ShareRemix).  -> its id
export async function remix(code, path) {
  const {id} = await http.post(`${API}/${code}/remix`, {path})
  await loadRefs()
  return id
}


// What the account holds against its quota, and what each remix costs of it:
// `{quota, used, projects: [{project, path, size, frees}]}`, in bytes
export const usageOf = () => http.get('/api/usage')
