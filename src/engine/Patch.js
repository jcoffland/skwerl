// Generic config patch ops for the `edit` command.  A patch is an ordered
// list of ops applied to a component config via a key/index path rooted at
// the config, e.g. ['patterns', 0, 'notes', 12].
//   ['set', path, value]  assign value at path
//   ['ins', path, value]  splice value into array at path (last key = index)
//   ['del', path]         remove array element or delete object key at path

const parent = (root, path) => {
  let o = root
  for (let i = 0; i < path.length - 1; i++) o = o[path[i]]
  return o
}


export default {
  apply(root, patch) {
    for (const [type, path, value] of patch) {
      const p   = parent(root, path)
      const key = path[path.length - 1]

      switch (type) {
      case 'set': p[key] = value;          break
      case 'ins': p.splice(key, 0, value); break

      case 'del':
        if (Array.isArray(p)) p.splice(key, 1)
        else delete p[key]
        break

      default: throw `Unknown patch op ${type}`
      }
    }
  }
}
