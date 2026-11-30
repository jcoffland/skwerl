// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A waterfall outlives the view that draws it.
//
// A waterfall is history: it is worth something only if it keeps accumulating.
// But the bottom panel holds ONE view at a time, so going to another component
// and coming back unmounts the analyzer -- and a buffer built in `mounted()`
// starts again from black, which is not what "come back to it" means.
//
// So each component keeps a POOL of them and a view borrows one for as long as
// it is mounted.  A pool rather than one shared buffer, because two views of the
// same analyzer both draw: sharing would fold every message in twice and the
// picture would scroll at double speed while a panel was open, then halve when
// it closed.
//
// Bounded: at most `KEEP` buffers per component, which is more than the number
// of its views that can be between mounts at once.  A buffer is a few hundred KB
// and a component that has gone away keeps its pool until the page does -- small
// enough not to bother chasing, big enough not to keep an unbounded number.
const KEEP  = 2
const pools = new Map()


// One that fits, or a new one.  `fits` is asked because a buffer is sized in
// bars and rows, and a view that wants a different shape cannot use another's.
export function borrowFall(key, fits, make) {
  const pool = pools.get(key)
  const at   = pool?.findIndex(fits) ?? -1

  if (at < 0) return make()

  const buf = pool.splice(at, 1)[0]
  if (!pool.length) pools.delete(key)

  return buf
}


export function returnFall(key, buf) {
  if (!buf) return

  const pool = pools.get(key) ?? []
  if (pool.length < KEEP) pool.push(buf)
  pools.set(key, pool)
}
