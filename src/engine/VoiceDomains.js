// Which voice pool each component runs in.
//
// Everything defaults to the global (MIDI) pool.  A component reachable from a
// poly source -- a Piano Roll, say -- runs in that source's own pool instead, so
// its voices are independent of the keyboard's.  Two sources whose reachable
// sets overlap have to share one pool, or a component in both would need two.
//
// A collapse node (Voice Sum) reads a poly domain but outputs mono, so the taint
// stops there and downstream reverts to the global pool.

import VoicePool from './VoicePool.js'


// Assigns comp.pool for every component and returns the pools it created
export function analyze(components, connections, resolve, ctx) {
  for (const comp of components.values()) comp.pool = ctx.pool

  const sources = [...components.values()].filter(c => c.config.polySource)
  if (!sources.length) return []

  // Union-find over sources, so overlapping domains fuse into one pool
  const parent = sources.map((_, i) => i)
  const find   = i => parent[i] == i ? i : (parent[i] = find(parent[i]))
  const union  = (a, b) => {parent[find(a)] = find(b)}

  // Downstream adjacency, with compound ports resolved to leaf endpoints
  const out = new Map()
  for (const con of connections) {
    const s = resolve.resolveEndpoint(con.srcID, con.srcPort, true)
    if (!s || !components.has(s.id)) continue

    for (const d of resolve.resolveInputs(con.dstID, con.dstPort)) {
      if (!components.has(d.id)) continue
      if (!out.has(s.id)) out.set(s.id, [])
      out.get(s.id).push(d.id)
    }
  }

  // Forward-taint from each source, merging domains wherever they meet
  const owner = new Map()
  for (let si = 0; si < sources.length; si++) {
    const stack = [sources[si].id]

    while (stack.length) {
      const id   = stack.pop()
      const prev = owner.get(id)

      if (prev != undefined) {
        if (find(prev) != find(si)) union(prev, si)
        continue
      }

      owner.set(id, si)
      if (!components.get(id).config.collapse)
        for (const dst of out.get(id) || []) stack.push(dst)
    }
  }

  // One pool per merged domain
  const byRoot = new Map()
  const pools  = []

  for (const [id, si] of owner) {
    const root = find(si)
    let pool   = byRoot.get(root)

    if (!pool) {
      pool = new VoicePool(ctx, {keep: true})
      byRoot.set(root, pool)
      pools.push(pool)
    }

    components.get(id).pool = pool
  }

  return pools
}
