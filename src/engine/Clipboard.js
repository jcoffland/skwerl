// Copying components, both within a graph and between projects.  The payload
// is plain JSON carried on the system clipboard, so it survives loading another
// project and crosses browser tabs -- and reads as text if pasted anywhere else.

import {layoutOf} from './layout.js'

export const CLIP = 'skwerl-clip'

// Keys prefixed with `_` are engine bookkeeping (port indices, resolved
// samples); they belong to the component they were allocated for, never to a
// copy of it.
const clean = o => JSON.parse(JSON.stringify(o,
  (key, value) => key.startsWith('_') ? undefined : value))


// What a copy holds: the components themselves, and the connections wholly
// inside the set -- a wire with one end outside has nothing to land on.
export function extract(graph, ids) {
  const components = {}

  for (const id of ids)
    if (graph.components?.[id]) components[id] = clean(graph.components[id])

  const connections = (graph.connections ?? [])
    .filter(c => components[c.srcID] && components[c.dstID])
    .map(c => clean(c))

  return {[CLIP]: 1, components, connections}
}


// Whether some parsed JSON is one of ours and has anything in it
export function isClip(o) {
  return !!o?.[CLIP] && !!Object.keys(o.components ?? {}).length
}


// The same set under fresh ids, with its connections remapped.  `allocID(type)`
// hands out an unused id and must not hand out the same one twice.
export function reID(clip, allocID) {
  const idMap      = new Map
  const components = {}

  for (const [id, comp] of Object.entries(clip.components ?? {})) {
    const fresh = allocID(comp.type)
    idMap.set(id, fresh)
    components[fresh] = comp
  }

  const connections = (clip.connections ?? []).map(con =>
    ({...con, srcID: idMap.get(con.srcID), dstID: idMap.get(con.dstID)}))

  return {components, connections}
}


// Top-left corner of a set of components, in grid cells
export function origin(components) {
  let x = Infinity
  let y = Infinity

  for (const comp of Object.values(components)) {
    x = Math.min(x, layoutOf(comp).x)
    y = Math.min(y, layoutOf(comp).y)
  }

  return {x: x == Infinity ? 0 : x, y: y == Infinity ? 0 : y}
}
