import {idRef} from './MediaRegistry.js'

// Where a project keeps the media it refers to, by name -- each `src` of:
//
//   config.data                   a Sampler's file
//   config.data.banks[]           each bank of a bank holder
//   config.data.lanes[].clips[]   a Lanes' sample clips
//   config.state[el].data         what an element holds, and its banks
//
// and of every component of a compound's graph, all the way down.  Listed, not
// found by walking every string (Joseph, 2026-11-05): a new place a reference
// is kept goes here.

// Lists only: what a file older than its upgrades holds may be anything
const each = list => Array.isArray(list) ? list : []

function* holders(config) {
  const d = config?.data
  if (d) {
    yield d
    yield* each(d.banks)
    for (const lane of each(d.lanes)) yield* each(lane?.clips)
  }

  for (const el of Object.values(config?.state ?? {}))
    if (el?.data) {
      yield el.data
      yield* each(el.data.banks)
    }
}


// A config's references by path to the user's own, as ids (see
// MediaRegistry.idRef).  Its own fields only: upgradeGraph walks a compound.
export function fixRefs(config) {
  for (const h of holders(config))
    if (typeof h?.src == 'string') h.src = idRef(h.src)
}


// Every uri a graph refers to, compounds included
export function refsOf(graph, out = new Set) {
  for (const config of Object.values(graph?.components ?? {})) {
    for (const h of holders(config))
      if (typeof h?.src == 'string') out.add(h.src)

    refsOf(config.data?.graph, out)
  }

  return out
}


// Every library entry a graph links to, `{lib, name, id}` (see Libraries)
export function linksOf(graph, out = []) {
  for (const config of Object.values(graph?.components ?? {})) {
    if (config.ref) out.push(config.ref)
    linksOf(config.data?.graph, out)
  }

  return out
}
