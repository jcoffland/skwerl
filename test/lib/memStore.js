// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// The user's library store, in memory: IndexedDB is not in Node, so a test of
// what is written and read back stubs the store's own reads and writes on
// `user` (engine/LibraryStore.js), and every line of policy over them runs.
// `clock` is what an item's mtime is, for a test that moves time.
//
//   const items = memStore(user)
export function memStore(user, clock = () => Date.now()) {
  const items = new Map(), blobs = new Map()

  user.all    = async () => [...items.values()]
  user.get    = async (kind, path) => items.get(path)
  user.load   = async (kind, path) => items.get(path).data
  user.remove = async (kind, path) => {items.delete(path)}

  // ...where audio is also kept by its hash, as the store keeps it (see
  // engine/LibraryStore.js)
  user.put = async (kind, path, data, meta = {}) => {
    const hash = typeof data != 'string' && !/\.skwerl/.test(path)
      ? await user.putBlob(data) : undefined
    items.set(path, {kind, path, data, meta, size: data.size ?? data.length,
      mtime: clock(), done: true, ...hash ? {hash} : {}})
    return path
  }

  // Bytes by hash, as a `blob:` reference reads them (see engine/Carried.js)
  user.putBlob = async data => {
    const {hashOf} = await import('../../src/engine/blobHash.js')
    const hash = await hashOf(data)
    blobs.set(hash, data)
    return hash
  }
  user.blob    = async hash => blobs.get(hash) ?? null
  user.hasBlob = async hash => blobs.has(hash)

  user.move = async (kind, path, dest) => {
    items.set(dest, {...items.get(path), path: dest})
    items.delete(path)
  }

  return items
}
