import {http}  from './server.js'
import {blobs, learn} from './Carried.js'

// A project shared by link (see docs/Storage.md, Sharing): a copy of it as it
// is, published, deletable.  Anyone with the link reads that copy, and the
// blobs it lists through it.  A remix is a save of it into the remixer's own
// library, naming the share, so the account holds what it lists from then on
// -- both pay (Joseph, 2026-11-06).

const BASE = import.meta.env?.BASE_URL ?? '/'

// `/p/<code>`
export const SHARE  = /\/p\/([0-9A-Za-z]{8})$/
export const linkOf = code => `${location.origin}${BASE}p/${code}`

export const publish   = async (name, json) =>
  (await http.post('/shares', {name, json})).code
export const sharesOf  = () => http.get('/shares')
export const unpublish = code => http.del(`/shares/${code}`)


// What a link shows: its copy, what it carries learned, and its blobs read
// through the link where neither this browser nor the account has them
export async function openShare(code) {
  const got     = await http.get(`/shares/${code}`)
  const project = JSON.parse(got.json)

  learn(project)
  blobs.shared = async hash =>
    http.bytes((await http.get(`/shares/${code}/blobs/${hash}`)).url)

  return {project, name: got.name, by: got.by}
}
