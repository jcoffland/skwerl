// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {groupSize} from '../algo/spread.js'

// What each component costs, for the inspector: how many voices it runs, where
// that width came from, and how much memory it holds.
//
// Reported per component after analysis, never per block.  The UI sums a
// selection itself, which is why the buffers go out by id: two Samplers on one
// sample must not count it twice, and one Sampler must not count its own
// per-voice views separately from the recording behind them.  Both of those are
// how it came out at 64 MiB when it held 32.

// Bytes one voice of a port takes.  `enum` is a value, not a buffer.
const PORT_BYTES = {
  audio:  _CHS_ * _BLOCK_ * 4,
  signal: _BLOCK_ * 4,
  scalar: 4,
}

// Deep enough for a node's own state without wandering off into the graph
const MAX_DEPTH = 6

// Never followed: a node holds none of these today, and following one would
// report the whole graph's arena as this component's own.
const SKIP = new Set(['ctx', 'arena', 'config', 'owner', '_owner', 'pool'])


// Every distinct ArrayBuffer this node holds, by id, deduped by the buffer
// behind the view rather than by the view.
function walk(node, ids, out, seen, depth) {
  if (!node || typeof node != 'object' || MAX_DEPTH < depth) return
  if (seen.has(node)) return
  seen.add(node)

  if (ArrayBuffer.isView(node)) {
    const buf = node.buffer
    let id    = ids.get(buf)

    if (id == undefined) ids.set(buf, id = ids.size + 1)
    out.set(id, buf.byteLength)
    return
  }

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++)
      walk(node[i], ids, out, seen, depth + 1)
    return
  }

  for (const key in node)
    if (!SKIP.has(key)) walk(node[key], ids, out, seen, depth + 1)
}


// Port buffers come from the arena, so they are computed from the spec and the
// width rather than walked -- the arena hands out views into one shared block,
// and walking would report the block.
function portBytes(config, voices) {
  let n = 0

  for (const side of [config.inputs, config.outputs])
    for (const cfg of Object.values(side ?? {}))
      // An auto port is allocated at the audio shape whatever it resolved to
      n += (PORT_BYTES[cfg.type == 'auto' ? 'audio' : cfg.type] ?? 0) * voices

  return n
}


// Where a component's width comes from: how many notes can sound at once, and
// how many copies of each.  A stack declares its width against the notes rather
// than multiplying its input, so there is one level between here and whatever
// owns them -- the walk stays because the chain is what says which pool that is.
//
// `group` is the other question the same pool answers: how many voices a
// per-voice difference is spread across -- the stack alone -- which is what a
// Voice Spread's face has to draw a bar for.
export function shape(pool) {
  let root  = pool
  let stack = pool.parent ? 1 : pool.stack

  while (root.parent) {
    stack *= root.stack
    root   = root.parent
  }

  return {poly: root.nVoices, stack, slots: pool.voices.length,
    group: groupSize(pool)}
}


// One row per component.  `bufs` is [[id, bytes], ...]; the UI unions the ids
// of whatever is selected, so nothing is counted twice however it is shared.
export function voiceStats(components) {
  const ids  = new Map()
  const rows = {}

  for (const [id, comp] of components) {
    const bufs = new Map()
    walk(comp.comp, ids, bufs, new Set(), 0)

    rows[id] = {...shape(comp.pool), bufs: [...bufs],
      ports: portBytes(comp.config, comp.pool.voices.length)}
  }

  return rows
}
