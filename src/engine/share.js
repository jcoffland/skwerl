// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {http}  from './server.js'
import {learn} from './Carried.js'
import user    from './LibraryStore.js'

// A project shared by link (see docs/Storage.md, Sharing): a copy of it as it
// is, published, deletable.  Anyone with the link reads that copy, and the
// blobs it lists through it.  A remix is a save of it into the remixer's own
// library, naming the share, so the account holds what it lists from then on
// -- both pay (Joseph, 2026-11-06).

const BASE = import.meta.env?.BASE_URL ?? '/'

// `/p/<code>`
export const SHARE  = /\/p\/([0-9A-Za-z]{8})$/
export const linkOf = code => `${location.origin}${BASE}p/${code}`

export const sharesOf  = () => http.get('/shares')
export const unpublish = code => http.del(`/shares/${code}`)


// ...with the blobs it uses, its table's: the account reads none of it
export async function publish(name, json) {
  const blobs = Object.keys(JSON.parse(json).blobs ?? {})
  return (await http.post('/shares', {name, json,
    blobs: JSON.stringify(blobs)})).code
}


// What a link shows: its copy, what it carries learned, and its blobs read
// through the link where neither this browser nor the account has them.  A
// save from then on names the link (see LibraryStore.put), until it is left.
export async function openShare(code) {
  const got     = await http.get(`/shares/${code}`)
  const project = JSON.parse(got.json)

  learn(project)
  enterShare(code)

  return {project, name: got.name, by: got.by}
}


// ...as the project it shows is worked on, a reload included (see
// App.openScratch)
export const enterShare = code => user.sharing = {code, fetch: async hash =>
  http.bytes((await http.get(`/shares/${code}/blobs/${hash}`)).url)}


// ...and left: remixed, or another project opened
export const closeShare = () => user.sharing = null
