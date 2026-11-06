// The user's library store, in memory: IndexedDB is not in Node, so a test of
// what is written and read back stubs the store's own reads and writes on
// `user` (engine/AssetStore.js), and every line of policy over them runs.
// `clock` is what an item's mtime is, for a test that moves time.
//
//   const items = memStore(user)
export function memStore(user, clock = () => Date.now()) {
  const items = new Map()

  user.all    = async () => [...items.values()]
  user.get    = async (kind, path) => items.get(path)
  user.load   = async (kind, path) => items.get(path).data
  user.remove = async (kind, path) => {items.delete(path)}

  user.put = async (kind, path, data, meta = {}) => {
    items.set(path, {kind, path, data, meta, size: data.size ?? data.length,
      mtime: clock(), done: true})
    return path
  }

  user.move = async (kind, path, dest) => {
    items.set(dest, {...items.get(path), path: dest})
    items.delete(path)
  }

  return items
}
