// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {faceStrip} from './CompoundMap.js'
import {OWNED} from './portConfig.js'
import ComponentRegistry from './ComponentRegistry.js'
import {buildConfig} from './strips.js'
import {buildFace}   from './faces.js'

// What of a config is kept wherever one is written down -- a file, the
// scratch and its undo, a library entry and the hash that names its version,
// the clipboard.  `_` keys are caches and indices of the component they were
// allocated for, `pub` is what the hoist derives, and a compound keeps its
// internals, not the face they publish (see faceStrip).
//
// A CLASS component keeps only what is its own: everything else -- its ports'
// ranges and labels, its face, its outputs -- is its class's, and is laid on
// again from the class as it loads, whatever the file says (see
// AudioComponent, faces.buildFace).  Every value is kept, at its default too,
// so a knob stays where it was if the class's default ever moves.
const OWN = ['type', 'name', 'layout', 'data', 'disabled', 'shared']
const ownPorts = port => OWNED.filter(k => port?.[k] !== undefined)

function own(c) {
  const out = {}
  for (const k of OWN) if (c[k] !== undefined) out[k] = c[k]

  for (const [name, port] of Object.entries(c.inputs ?? {})) {
    const kept = ownPorts(port)
    if (kept.length) (out.inputs ??= {})[name] =
      Object.fromEntries(kept.map(k => [k, port[k]]))
  }

  return out
}

const keep = (key, value) => key.startsWith('_') || key == 'pub' ? undefined
  : value?.type == 'compound' ? faceStrip(value)
  : ComponentRegistry[value?.type] ? own(value) : value

export const savedJSON = (o, indent) => JSON.stringify(o, keep, indent)

// ...and as a copy
export const saved = o => o === undefined ? o : JSON.parse(savedJSON(o))


// ...and the other way: a config as saved with its class laid back under it,
// as the worker and its echo do as a project loads.  For what reads a stored
// compound with no worker in between -- a library's entries, drawn and placed
// (see Libraries.entries, expandRefs).  In place for a compound, whose leaves
// are replaced; a class component comes back as a new config.
export function withClass(c) {
  if (c?.type == 'compound') {
    const comps = c.data?.graph?.components ?? {}
    for (const id of Object.keys(comps)) comps[id] = withClass(comps[id])
    return c
  }
  if (!ComponentRegistry[c?.type]) return c

  const full = buildConfig(c.type, c.data)
  for (const k of OWN) if (c[k] !== undefined) full[k] = c[k]

  for (const [name, cfg] of Object.entries(full.inputs ?? {})) {
    const was = c.inputs?.[name]
    for (const k of ownPorts(was)) cfg[k] = was[k]
    if (cfg.value === undefined && cfg.default !== undefined)
      cfg.value = cfg.default
  }

  buildFace(c.type, full)
  return full
}
