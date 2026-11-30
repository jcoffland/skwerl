// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import user   from './LibraryStore.js'
import {http} from './server.js'

// Which scratch is this tab's (see docs/Storage.md, Scratch): what is being
// worked on, kept in the library store as it changes (LibraryStore.putScratch).
//
// The tab remembers its own in sessionStorage, so a reload comes back to it,
// and holds a Web Lock on it while it is open -- which is what says, to every
// other tab, that it is taken: a project is open in one tab of a browser
// (Joseph, 2026-11-06), and Open > Recover lists only what no tab holds.

const KEY  = 'skwerl-scratch'
const lock = id => `skwerl-scratch-${id}`

let held = null   // {id, release}


export function current() {
  try {return sessionStorage.getItem(KEY)} catch (e) {return null}
}


// The ids some tab holds now
export async function taken() {
  const q = await navigator.locks?.query()
  return new Set((q?.held ?? []).map(l => l.name)
    .filter(n => n.startsWith(lock(''))).map(n => n.slice(lock('').length)))
}


// This tab's from now on, if no other tab has it.  -> whether it was free.
export async function claim(id) {
  if (held?.id == id) return true

  if (navigator.locks) {
    const got = await new Promise(ok => navigator.locks.request(lock(id),
      {ifAvailable: true}, l => {
        if (!l) return ok(null)
        return new Promise(release => ok(release))
      }))
    if (!got) return false

    held?.release()
    held = {id, release: got}
  }

  try {sessionStorage.setItem(KEY, id)} catch (e) {}
  return true
}


// The account's scratch this browser has not got: another browser's, or this
// one's from before its site data was cleared.  [] signed out or offline.
export async function accountScratch() {
  if (!user.synced) return []

  try {
    const list = await http.get('/scratch')
    const here = await Promise.all(list.map(s => user.getScratch(s.id)))
    return list.filter((s, i) => !here[i]).map(s => ({...s, account: true,
      touched: new Date(s.touched.replace(' ', 'T')).getTime()}))

  } catch (e) {return []}
}


// ...one of them, copied here under an id of its own: the browser it came
// from may still be writing to it.  -> the new id
export async function copyScratch(id) {
  const got  = await http.get(`/scratch/${id}`)
  const data = JSON.parse(got.json)
  const mine = crypto.randomUUID()

  await user.putScratch(mine, got.json, {name: got.name, entry: got.entry,
    modified: data.modified, share: data.share?.code ?? null})
  return mine
}
