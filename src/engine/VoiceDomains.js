// Which voice pool each component runs in.
//
// Everything defaults to mono.  Voices exist because a note source asked for
// them, so they reach exactly what that source can reach and no further: a
// component downstream of a poly source -- a Piano Roll, a MIDI In -- runs in
// that source's pool, and everything else runs once.  Two sources whose
// reachable sets overlap have to share one pool, or a component in both would
// need two.
//
// It used to be the other way round, with the MIDI pool as the default, and
// that is what made a keyboard multiply a patch it had nothing to do with:
// pressing a second key allocated a second voice, every component replicated
// into it, and an Audio Out seeing output on that voice marked it live -- for
// good.
//
// A collapse node (Voice Sum) reads a poly domain but outputs mono, so the
// taint stops there and downstream reverts to mono.

import VoicePool from './VoicePool.js'


// Assigns comp.pool for every component and returns the pools it created
export function analyze(components, connections, resolve, ctx) {
  for (const comp of components.values()) comp.pool = ctx.mono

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

  // A domain a MIDI In roots takes the global pool -- that is where live notes
  // are delivered.  Merging is done, so these roots are final.
  const midiRoots = new Set()
  for (let si = 0; si < sources.length; si++)
    if (sources[si].config.polySource == 'midi') midiRoots.add(find(si))

  // One pool per merged domain
  const byRoot = new Map()
  const pools  = []

  for (const [id, si] of owner) {
    const root = find(si)
    let pool   = byRoot.get(root)

    if (!pool) {
      pool = midiRoots.has(root) ? ctx.pool : new VoicePool(ctx, {keep: true})
      byRoot.set(root, pool)
      pools.push(pool)
    }

    components.get(id).pool = pool
  }

  return pools
}
