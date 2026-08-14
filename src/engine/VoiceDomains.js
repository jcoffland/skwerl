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
//
// The other way into a domain is from below.  A handful of components produce a
// DIFFERENT value in every voice -- a random source, a Voice Spread -- and
// those join a domain they can reach downstream, dragging the chain between
// the two along with them (see `promote`).  Nothing else does: a plain LFO
// renders the same value in every voice, so running it N times buys nothing.

import VoicePool, {stackPool} from './VoicePool.js'


// Sounding voices any one domain may hold.  Stacks chain, so without a ceiling
// two of them compound into something that allocates for ever -- a Delay is
// 4 MiB of delay line per voice.
//
// Counted in voices, not slots: a pool carries twice its polyphony in slots so
// a released voice can ring while a new one starts, and counting those made a
// Voice Stack's own maximum of 16 unreachable -- 8 slots x 16 is 128, over a
// 64-slot cap, so the stack was refused and the domain silently did not widen.
// A single stack is bounded by that maximum; this stops a CHAIN of them.
export const STACK_CAP = 64


// Assigns comp.pool for every component and returns the pools it created
export function analyze(components, connections, resolve, ctx) {
  for (const comp of components.values()) {
    comp.pool = ctx.mono
    comp.polyConflict = false
    comp.stackOver    = false
  }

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
      if (midiRoots.has(root)) pool = ctx.pool
      else {
        pool = new VoicePool(ctx, {keep: true})
        // Notes this pool's own source plays have to reach the outside world
        // too -- a MIDI Out fed by a Piano Roll sends nothing otherwise.
        if (ctx.onNote) pool.addNoteListener(ctx.onNote)
      }

      byRoot.set(root, pool)
      pools.push(pool)
    }

    components.get(id).pool = pool
  }

  // Stacks first: they decide how wide each domain finally is, and a
  // voice-divergent component joining one has to join the domain as it ends up,
  // not as it was before a stack widened it.
  transitions(components, out, sources, ctx, pools)
  promote(components, out, ctx)

  return pools
}


// Voice Stack widens a domain; Voice Sum in `stack` mode narrows it by one
// level.  Both are transitions ON a component: what follows runs in a different
// pool from what precedes it.
//
// Applied nearest-the-source first, so a stack inside a stack builds on a
// parent that is already settled.  Depth comes from a breadth-first walk, which
// is well defined even with feedback in the graph.
function transitions(components, out, sources, ctx, pools) {
  const order = []

  for (const comp of components.values())
    if (comp.config.voiceStack || comp.config.collapse) order.push(comp)

  if (!order.length) return

  const depth = depths(out, sources)
  order.sort((a, b) =>
    (depth.get(a.id) ?? Infinity) - (depth.get(b.id) ?? Infinity))

  for (const comp of order) {
    comp.stackOver = false

    if (comp.config.voiceStack) {
      const n = Math.max(1, Math.round(comp.config.inputs.stack?.value ?? 1))
      if (n < 2) continue

      // Refuse the widening rather than clamping it: clamping would quietly
      // change how many voices the patch has, and being visible is the whole
      // point of the limit.  AudioGraph reports it.
      if (STACK_CAP < comp.pool.nVoices * n) {
        comp.stackOver = true
        continue
      }

      const pool = stackPool(ctx, comp.pool, n)
      pools.push(pool)

      // The stack itself joins the wider domain -- its outputs have to be that
      // wide -- and reads its input across the boundary, which is where the
      // replication happens (see VoicePool.voiceMap).
      comp.pool = pool
      retaint(comp.id, pool, components, out)
      continue
    }

    // A collapse keeps its own domain and hands on a narrower one: `all` to
    // mono, as it always has, `stack` to the level above.
    if (comp.config.inputs.mode?.value != 'stack') continue
    retaint(comp.id, comp.pool.parent ?? ctx.mono, components, out)
  }
}


// Breadth-first distance from the note sources, for ordering alone
function depths(out, sources) {
  const depth = new Map()
  let front   = sources.map(c => c.id)
  let d       = 0

  for (const id of front) depth.set(id, 0)

  while (front.length) {
    const next = []
    d++

    for (const id of front)
      for (const dst of out.get(id) || [])
        if (!depth.has(dst)) {depth.set(dst, d); next.push(dst)}

    front = next
  }

  return depth
}


// Move everything downstream of a transition into `pool`, overwriting what the
// forward taint decided.  Stops at the next transition, which sets its own.
function retaint(id, pool, components, out) {
  const seen  = new Set([id])
  const stack = [id]

  while (stack.length)
    for (const dst of out.get(stack.pop()) || []) {
      if (seen.has(dst)) continue
      seen.add(dst)

      const comp = components.get(dst)
      if (!comp) continue

      comp.pool = pool
      if (!comp.config.collapse && !comp.config.voiceStack) stack.push(dst)
    }
}


// Pull the voice-divergent components into a domain they feed.
//
// Repeated to a fixed point: promoting one can bring a domain within reach of
// another that could not see one before (random -> LFO -> random -> poly).  It
// terminates because a component only ever moves mono -> domain, and a conflict
// is recorded once and then skipped.
function promote(components, out, ctx) {
  let changed = true

  while (changed) {
    changed = false

    for (const comp of components.values()) {
      if (!comp.config.perVoice || comp.shared) continue
      if (comp.pool !== ctx.mono || comp.polyConflict) continue

      const pools = reachable(comp.id, components, out, ctx)
      if (!pools.size) continue

      const pool = chooseDomain(pools)

      // Genuinely unrelated domains would need the component to exist in both,
      // each with its own per-voice state -- one instance cannot hold two.  It
      // stays mono instead: audibly shared, rather than quietly attached to
      // whichever domain happened to win.  AudioGraph reports it.
      if (!pool) {comp.polyConflict = true; continue}

      taint(comp.id, pool, components, out, ctx)
      changed = true
    }
  }
}


const isAncestor = (a, b) => {
  for (let p = b.parent; p; p = p.parent) if (p === a) return true
  return false
}


// Which of the reachable domains to join, or null if they cannot be reconciled.
//
// Domains on one ancestor chain are NOT a conflict: joining the deepest serves
// it properly, and the levels above read it back through the narrowing map --
// each of their voices takes the first of its group, which is exactly what a
// mono component would have given them.  So nobody is worse off, and the domain
// that actually needs per-voice values gets them.
//
// This matters more than it sounds.  Wiring a Scope's gate to a MIDI In is
// enough to put a second domain in reach of a Voice Spread feeding a stack, and
// pinning mono over that changed the SOUND -- every stack voice collapsed onto
// one value because a display had been patched.
//
// Two unrelated domains -- separate note sources -- are a real conflict: no one
// set of per-voice values can serve both.
function chooseDomain(pools) {
  let best = null

  for (const pool of pools) {
    if (!best) {best = pool; continue}
    if (isAncestor(best, pool)) best = pool        // deeper: take it
    else if (!isAncestor(pool, best)) return null  // neither contains the other
  }

  return best
}


// The domains this component's output can reach.  Stops at the first component
// already in one -- what lies beyond it belongs to that domain, not this walk.
function reachable(id, components, out, ctx) {
  const pools = new Set()
  const seen  = new Set([id])
  const stack = [id]

  while (stack.length)
    for (const dst of out.get(stack.pop()) || []) {
      if (seen.has(dst)) continue
      seen.add(dst)

      const comp = components.get(dst)
      if (!comp) continue

      if (comp.pool !== ctx.mono) pools.add(comp.pool)
      else stack.push(dst)
    }

  return pools
}


// Forward taint from a promoted component, on a poly source's terms: it stops
// at a collapse, and never moves a component that is already in a domain.
function taint(id, pool, components, out, ctx) {
  const stack = [id]

  while (stack.length) {
    const cur  = stack.pop()
    const comp = components.get(cur)
    if (!comp) continue

    comp.pool = pool
    if (comp.config.collapse) continue

    for (const dst of out.get(cur) || [])
      if (components.get(dst)?.pool === ctx.mono) stack.push(dst)
  }
}
