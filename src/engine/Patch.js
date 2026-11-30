// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Generic config patch ops for the `edit` command.  A patch is an ordered
// list of ops applied to a component config via a key/index path rooted at
// the config, e.g. ['patterns', 0, 'notes', 12].
//   ['set', path, value]  assign value at path
//   ['ins', path, value]  splice value into array at path (last key = index)
//   ['del', path]         remove array element or delete object key at path
//
// The caller hands in the inverse along with the patch, from the state its
// gesture STARTED at -- a knob remembers its value on the first move, and a
// drag the shape it grabbed -- since by the commit an audition may have moved
// both the worker and this side's copy.  A whole snapshot of what it touched
// is fine: `lean` is what is recorded, and keeps only what differs.

const parent = (root, path) => {
  let o = root
  for (let i = 0; i < path.length - 1; i++) o = o[path[i]]
  return o
}


const size = v => JSON.stringify(v).length
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
const bag  = v => v != null && typeof v == 'object'


export default {
  // The fewest ops that turn `was` into `now` at `path`: down into what both
  // hold, a list's middle spliced where its ends agree, and a value set only
  // where it differs -- or the value set whole, where that is smaller than
  // saying what changed inside it (a clip replaced by another).  For a view
  // that has the whole of what it edited, before and after -- a curve's
  // points, a sample's regions -- so what it writes is what changed and not
  // the list it is in.
  diff(path, was, now) {
    const ops = this.delta(path, was, now)
    return ops.length < 2 || size(ops) < size(now) ? ops : [['set', path, now]]
  },


  // ...and without the whole-value shortcut anywhere below `path` when
  // `exact`: every op at the place it changes, which is what a history needs
  // to tell what an undo will touch (see CompGraphHistory.net)
  delta(path, was, now, exact = false) {
    const sub = exact ? (p, a, b) => this.delta(p, a, b, true)
      : (p, a, b) => this.diff(p, a, b)

    if (same(was, now)) return []
    if (was === undefined) return [['set', path, now]]
    if (now === undefined) return [['del', path]]
    if (!bag(was) || !bag(now) || Array.isArray(was) != Array.isArray(now))
      return [['set', path, now]]

    if (!Array.isArray(now)) {
      const keys = new Set([...Object.keys(was), ...Object.keys(now)])
      return [...keys].flatMap(k => sub([...path, k], was[k], now[k]))
    }

    // Where the two lists agree at each end; what lies between is spliced,
    // matched up pairwise as far as both reach, the rest deleted or inserted
    let a = 0, z = 0
    while (a < was.length && a < now.length && same(was[a], now[a])) a++
    while (z < was.length - a && z < now.length - a &&
      same(was[was.length - 1 - z], now[now.length - 1 - z])) z++

    const old = was.length - a - z, add = now.length - a - z
    const ops = []
    for (let i = 0; i < Math.min(old, add); i++)
      ops.push(...sub([...path, a + i], was[a + i], now[a + i]))
    for (let i = old - 1; add <= i; i--) ops.push(['del', [...path, a + i]])
    for (let i = old; i < add; i++) ops.push(['ins', [...path, a + i], now[a + i]])

    return ops
  },


  // An edit as the history keeps it.  Where the inverse sets a whole list or
  // bag back -- the start a view remembered -- the end it replaced is worked
  // out from the ops of the patch under that place, and both sides become
  // only what differs between the two: a lane list sent to move one point is
  // recorded as that point.  Nothing is read from the config; what the caller
  // said is all there is to go on, and all that is needed.
  lean(patch, inverse) {
    const under = (p, q) => q.length <= p.length && q.every((k, i) => p[i] == k)
    const fwd = [], inv = [], taken = new Set

    for (const op of inverse) {
      const [type, at, start] = op
      const mine = type == 'set' && bag(start) &&
        patch.filter(f => !taken.has(f) && under(f[1], at))
      if (!mine?.length) {inv.push(op); continue}

      // The end, from the start and what the patch did below it -- copies of
      // both: a patch may lay a list down and then edit inside it, and the
      // caller's objects must come out as they went in
      const box = {v: JSON.parse(JSON.stringify(start))}
      this.apply(box, JSON.parse(JSON.stringify(
        mine.map(([t, p, v]) => [t, ['v', ...p.slice(at.length)], v]))))

      inv.push(...this.diff(at, box.v, start))
      mine.forEach(f => taken.add(f))
      mine.lean = this.diff(at, start, box.v)
      fwd.push(mine)
    }

    // The patch in its own order, each place a lean stands for said once
    const out = []
    for (const f of patch) {
      const group = fwd.find(m => m.includes(f))
      if (!group) out.push(f)
      else if (group[0] == f) out.push(...group.lean)
    }

    return {patch: out, inverse: inv}
  },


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
