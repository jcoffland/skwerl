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
