// How many voices each component runs, and which of them are sounding.
//
// Polyphony belongs to the note source.  A MIDI In or a Piano Roll owns a
// VoicePool sized by its own `voices` setting, and that is the only place a
// voice is created.  Everything else has a WIDTH -- the `max` over its voiced
// inputs -- a local property rather than membership in a domain.  Nothing
// merges: a 3-voice part and a 4-voice part meeting at a mixer make it 4 wide,
// and its voice 3 carries only the part that has one (see voiceMap's ABSENT).
//
// It used to be forward taint from the sources with a union-find over the ones
// whose reachable sets overlapped, which meant two sources feeding one mixer
// silently shared a pool -- invisible while there was one global width, and
// wrong the moment polyphony is a number set per source.
//
// Two things widen from below.  A Voice Stack multiplies (see stackPool), and a
// handful of components produce a DIFFERENT value in every voice -- a random
// source, a Voice Spread -- so those take the width of what they FEED rather
// than what feeds them.  Nothing else does: a plain LFO renders the same value
// in every voice, so running it N times buys nothing.  A component reaching two
// widths takes the max, which is why there is no conflict left to report.
//
// A collapse (Voice Sum) ends it: what follows is one voice wide again, or one
// stack level narrower.  A component pinned to one voice -- `shared` per
// instance, `voiceless` per class -- is the same statement made by hand.

import VoicePool, {stackPool, voiceMap} from './VoicePool.js'
import VoiceSet from './VoiceSet.js'
import {portType} from './portType.js'
import {typeOf}   from './portTypes/index.js'


// Sounding voices any one component may hold.  Stacks chain, so without a
// ceiling two of them compound into something that allocates for ever -- a
// Delay is 4 MiB of delay line per voice.
//
// Counted in voices, not slots: a pool carries twice its polyphony in slots so
// a released voice can ring while a new one starts, and counting those made a
// Voice Stack's own maximum unreachable.
export const STACK_CAP = 64


// Does this port carry width?  Every type but `enum` is [voices]-shaped; an
// enum is one value for the block however many voices there are.  The type says
// so itself, so a type added later is not a case to remember here (see
// portTypes/).
const voiced = cfg => !!cfg && !!typeOf(cfg)?.voiced

const widthOf = set => set.voices.length

const isAncestor = (a, b) => {
  for (let p = b.parent; p; p = p.parent) if (p === a) return true
  return false
}


// The deepest of these sets if they all lie on one ancestor chain, else null.
//
// A chain is not a choice: joining the deepest serves the levels above too,
// because each of their voices reads the first of its group, which is what a
// one-voice component would have given them.  It matters more than it sounds --
// wiring a Scope's gate to a MIDI In is enough to put the keyboard's 8 voices
// in reach of a Voice Spread feeding a stack of 32, and a width of its own
// there changed the SOUND: the spread went across 32 voices instead of the
// stack's 4, and a signal from the narrow side fell ABSENT past voice 8.
//
// Genuinely unrelated sets -- separate note sources -- have no such answer, so
// they take the max in voices of their own.
function deepest(sets) {
  let best = sets[0]

  for (const set of sets) {
    if (set === best) continue
    if (isAncestor(best, set)) best = set
    else if (!isAncestor(set, best)) return null
  }

  return best
}


// Assigns comp.pool and comp.measure for every component, and returns the pools
// and derived sets that need a tick each block, in that order.
// `keep` is the previous run's pools, so they can be carried over.  A pool
// holds the notes, and analysis runs on EVERY shape change -- rebuilding one
// because a connection moved somewhere else silences everything being held.
export function analyze(components, connections, resolve, ctx, keep = null) {
  for (const comp of components.values()) {
    comp.pool      = ctx.mono
    comp.stackOver = false
    comp.measure   = []
  }

  const {out, inp} = adjacency(components, connections, resolve)
  const order      = inputOrder(components, inp)
  const sources    = [...components.values()].filter(c => c.config.polySource)

  const pools = new Map()
  for (const src of sources) pools.set(src.id, sourcePool(src, ctx, keep?.pools))

  // A voice-divergent component takes the width of what it feeds, which is only
  // knowable once everything else has one.  Repeated to a fixed point, since
  // widening one can bring a width within reach of another (random -> LFO ->
  // random -> poly).  It terminates because a pull only ever grows.
  const pull  = new Map()
  const cache = new Map()   // stacked pools, carried over the same way
  let result  = assign(components, inp, order, pools, pull, cache, ctx, keep)

  for (let round = 0; round <= components.size; round++) {
    if (!repull(components, out, pull, result.after, ctx)) break
    result = assign(components, inp, order, pools, pull, cache, ctx, keep)
  }

  measurePoints(components, inp)

  // Written fresh each run so a removed component's pool is not kept alive;
  // anything still reachable was copied across on the way through.
  return {pools: [...pools.values()], sets: result.sets,
    keep: {pools, stacks: cache}}
}


// Downstream and upstream adjacency, with compound ports resolved to leaves.
// Upstream is per input port, which is what both width and liveness need.
//
// A LIST per port, not one source.  A port takes one connection PER LEVEL: the
// wire its own graph drew, and the knob on a compound's face that is layered
// over it (see AudioComponent.connect).  Both are ordinary connections and both
// resolve to the same leaf input, so one pass over the list is the whole of it
// -- its width is the widest of them.
//
// There was a second pass here, over every component's `bases`, because the
// knob in front of a face port was a component no connection mentioned.  A
// filter whose face knob was modulated per voice ran mono without it, read one
// voice of that modulation and left every other voice at the bottom of its
// range.  There is nothing between the source and the leaf now, so there is
// nothing left to size wrongly.
function adjacency(components, connections, resolve) {
  const out = new Map()
  const inp = new Map()

  const edge = (src, dst, port) => {
    if (!components.has(src) || !components.has(dst)) return

    if (!out.has(src)) out.set(src, new Set())
    out.get(src).add(dst)

    if (!inp.has(dst)) inp.set(dst, new Map())
    const at = inp.get(dst)
    at.set(port, [...(at.get(port) ?? []), src])
  }

  for (const con of connections) {
    const s = resolve.resolveEndpoint(con.srcID, con.srcPort, true)
    if (!s) continue

    for (const d of resolve.resolveInputs(con.dstID, con.dstPort))
      edge(s.id, d.id, d.port)
  }

  return {out, inp}
}


// Inputs before the components that read them, so a width is settled before
// anything depends on it.  Depth-first post-order, so a feedback edge is simply
// skipped rather than looping -- it settles on the next round instead.
function inputOrder(components, inp) {
  const order = []
  const seen  = new Set()

  const visit = id => {
    if (seen.has(id)) return
    seen.add(id)
    for (const srcs of inp.get(id)?.values() ?? [])
      for (const src of srcs) visit(src)
    order.push(id)
  }

  for (const id of components.keys()) visit(id)
  return order
}


// A note source's own pool.  Twice its polyphony in slots, so a released voice
// can ring while a new one starts.
function sourcePool(comp, ctx, prev) {
  const n = Math.max(1, Math.round(
    comp.config.inputs.voices?.value ?? ctx.nVoices))

  // The same source at the same polyphony keeps its pool, and with it every
  // note it is holding.  A different component under that id, or a polyphony
  // change, is a real resize and does start over.
  const had = prev?.get(comp.id)
  if (had && had.source === comp && had.nVoices == n) return had

  const pool = new VoicePool(ctx, {size: n * 2, limit: n, keep: true})
  pool.source = comp
  return pool
}


// The sets feeding this component that can bring a voice to life: its voiced
// inputs, widest first.  One-voice sources are left out -- they broadcast to
// every voice (see voiceMap) so they reach all of them, but they create none,
// and letting an LFO's always-on voice 0 in would light up every voice of
// everything it modulates.
//
// Disabled, only the ports that bypass count: the component is a wire from its
// bypass input to its output, so nothing else it happens to be wired to gets a
// say in how wide that wire is (the same reading visitDeps takes).
function feeds(comp, ports, after, ctx) {
  const seen = new Set()
  const list = []

  for (const [port, srcs] of ports ?? []) {
    const cfg = comp.config.inputs[port]
    if (!voiced(cfg)) continue
    if (comp.disabled && !cfg.bypass) continue

    // Every set feeding this port -- its wire and the knobs layered over it
    // (see adjacency)
    for (const src of srcs) {
      const set = after.get(src) ?? ctx.mono
      if (widthOf(set) < 2 || seen.has(set)) continue

      seen.add(set)
      list.push(set)
    }
  }

  return list.sort((a, b) => widthOf(b) - widthOf(a))
}


// Give every component the set of voices it runs.  `after` is what its
// CONSUMERS see, which differs only at a collapse: the collapse reads the wide
// side and hands on the narrow one.
function assign(components, inp, order, pools, pull, cache, ctx, prev) {
  const after   = new Map()
  const sets    = []
  const derived = new Map()

  const take = (comp, own, hands = own) => {
    comp.pool = own
    after.set(comp.id, hands)
  }

  // A derived set has to be updated each block, and told where its voices come
  // from once every set exists.
  const keep = (set, list, map, id) => {
    list.push(set)
    map.set(id, set)
    return set
  }

  // Reused when nothing about it moved, so a set that a backward pull points at
  // survives into the next round of analysis (see repull).
  //
  // `stack` is adopted from the contributor it lines up with, where there is
  // one.  A set as wide as a stacked input indexes exactly as that input does,
  // so the grouping in force is the same -- and a Voice Spread reads
  // `ctx.stack` to decide what to spread ACROSS, so getting it wrong detunes
  // across the whole set rather than across each note's copies.
  const derive = (id, width, from) => {
    const stack = from && widthOf(from) == width ? from.stack : 1
    const had   = cache.get(id)

    if (had && !had.parent && widthOf(had) == width) {
      had.stack = stack
      return had
    }

    const set = new VoiceSet(width)
    set.stack = stack
    cache.set(id, set)
    return set
  }

  for (const id of order) {
    const comp = components.get(id)
    const cfg  = comp.config

    if (pools.has(id)) {take(comp, pools.get(id)); continue}

    // Pinned to one voice: one shared wobble across the chord, not one per note
    if (comp.shared || cfg.voiceless) {take(comp, ctx.mono); continue}

    const ins  = feeds(comp, inp.get(id), after, ctx)
    const one  = ins.length ? deepest(ins) : ctx.mono
    const base = one ?? ins[0]      // the widest, for a stack or a collapse

    // Disabled, neither of the two below applies: a component that does no DSP
    // must not shape the domains either, or a switched-off Voice Sum still
    // narrows everything after it to voice 0 and a switched-off Voice Stack
    // still multiplies.  Falling through hands its input's set straight on,
    // which is what the bypass carries.
    const shapes = !comp.disabled

    if (cfg.voiceStack && shapes) {
      take(comp, stack(comp, base, cache, prev, ctx))
      continue
    }

    // A collapse reads the wide side and hands on the narrow one: `all` goes to
    // one voice, `stack` to the level above.
    if (cfg.collapse && shapes) {
      take(comp, base, cfg.inputs.mode?.value == 'stack'
        ? (base.parent ?? ctx.mono) : ctx.mono)
      continue
    }

    // Nothing voiced feeding it: whatever the backward pull settled on -- a set
    // to join outright, or one to merely match in size (see repull).
    if (!ins.length) {
      const want = pull.get(id)
      if (!want) {take(comp, ctx.mono); continue}
      if (want.join) {take(comp, want.set); continue}

      take(comp, keep(derive(id, widthOf(want.set), want.set),
        sets, derived, id))
      continue
    }

    // Run in the one set that serves every input, which keeps a whole chain
    // together -- and that is what lets an audio input alias its source buffer.
    if (one) {take(comp, one); continue}

    take(comp, keep(derive(id, widthOf(base), base), sets, derived, id))
  }

  // Now every set exists, so a derived one can say where its voices come from.
  // A component pulled backward has no voiced input to derive from -- and its
  // consumers derive from IT -- so it is left with an empty `from`, which means
  // "run every voice", the only answer that is not circular.
  for (const [id, set] of derived)
    set.from = feeds(components.get(id), inp.get(id), after, ctx)
      .map(s => ({set: s, map: voiceMap(s, set)}))

  return {after, sets}
}


// A stack DECLARES a width -- the notes it can hold, times `stack` -- rather
// than multiplying whatever happens to reach it.  So it is resolved against the
// domain that owns the notes and never against its own input, and two of them
// in series do not fan out: each says how wide its own domain is, and the wider
// one wins the way any join does (see deepest).
//
// That is also what makes `assign` converge.  A free-running component wired
// into a stack is pulled forward into the domain the stack creates -- which is
// how a second Random LFO gets the right width without a stack of its own (see
// repull) -- and its width then arrives back here as this stack's input.
// Multiplying that squared the patch: one Voice Stack at 8 ran 8x8 = 64 voices,
// while the SAME patch at 16 ran 16, the second widening having been refused
// for passing the cap.  Resolving from the root is idempotent, so the round
// settles at the width the stack asked for however many times it is visited.
function stack(comp, base, cache, prev, ctx) {
  const n = Math.max(1, Math.round(comp.config.inputs.stack?.value ?? 1))
  if (n < 2) return base

  let root = base
  while (root.parent) root = root.parent

  // Refused rather than clamped: clamping would quietly change how many voices
  // a patch has, and being visible is the whole point of the limit.
  if (STACK_CAP < root.nVoices * n) {
    comp.stackOver = true
    return base
  }

  // Already at least this wide -- this stack's own domain coming back around,
  // or a wider one from somewhere else.  Either way there is nothing to widen,
  // and narrowing is a collapse's job and not a stack's.
  if (root.nVoices * n <= base.nVoices) return base

  // Its voices are proxies onto the parent's, so it survives exactly as long
  // as the parent object does -- which the `parent === root` test is already
  // checking.  `cache` is this run, `keep` the last one.
  const had = cache.get(comp.id) ?? prev?.stacks?.get(comp.id)
  if (had?.parent === root && had.stack == n) {
    cache.set(comp.id, had)
    return had
  }

  const pool = stackPool(ctx, root, n)
  cache.set(comp.id, pool)
  return pool
}


// Widen the voice-divergent components: each takes the widest set its output
// can reach.  Returns whether anything moved, so `analyze` can settle.
function repull(components, out, pull, after, ctx) {
  let changed = false

  for (const [id, comp] of components) {
    if (!comp.config.perVoice || comp.shared) continue
    if (1 < widthOf(comp.pool)) continue      // already voiced from its inputs

    const sets = reach(id, components, out, after, ctx)
    if (!sets.length) continue

    // A set to join outright wherever one serves them all: that is exact --
    // same indices, same lifecycle -- and it is what a Voice Spread inside a
    // stack needs, since `ctx.stack` is a property of the set it runs in.
    // Otherwise voices of its own, as wide as the widest it reached.
    const one  = deepest(sets)
    const want = one ? {set: one, join: true} : {join: false,
      set: sets.reduce((a, b) => widthOf(b) > widthOf(a) ? b : a)}

    const had = pull.get(id)
    if (had && had.set === want.set && had.join === want.join) continue

    pull.set(id, want)
    changed = true
  }

  return changed
}


// The sets this component's output can reach, walking forward through what is
// still one voice wide.  Stops at the first that is wider -- what lies past it
// belongs to that set, not to this walk.
function reach(id, components, out, after, ctx) {
  const seen  = new Set([id])
  const front = [id]
  const found = new Set()

  while (front.length)
    for (const dst of out.get(front.pop()) ?? []) {
      if (seen.has(dst) || !components.has(dst)) continue
      seen.add(dst)

      const set = after.get(dst) ?? ctx.mono
      if (1 < widthOf(set)) found.add(set)
      else front.push(dst)
    }

  return [...found]
}


// Where a voice's own contribution to the audio is still separable, and where
// it stops being so.  Three kinds of place:
//
//  - a mixer's inputs, where two contributions become one;
//  - a collapse's input, which is the same thing along the voice axis and the
//    only place one voice of a sum can still be told from the others;
//  - whatever sends audio out of the engine, which says so with `hold`.
//
// Nothing between them needs measuring: every attenuator sits upstream of one
// of these, so it is already inside that reading (see BufferEngine.measure).
function measurePoints(components, inp) {
  for (const [id, comp] of components) {
    const cfg   = comp.config
    const ports = inp.get(id)
    if (!ports) continue

    const audio = [...ports.keys()]
      .filter(p => cfg.inputs[p] && portType(cfg.inputs[p]) == 'audio')

    if (cfg.hold || cfg.collapse || 1 < audio.length) comp.measure = audio
  }
}
