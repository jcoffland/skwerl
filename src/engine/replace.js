// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Swapping one component for another that can stand in its place.
//
// What qualifies is decided by what the component is USING, not by everything
// it has: of the ports with a wire on them -- and the inputs carrying a
// modulation, which is a depth applied to a wired signal -- the replacement
// declares every one, by the same name, and the two share a category.
//
// Nothing is said about the ports it is NOT using.  Those are the whole point
// of the swap: a filter wired only by its audio in and out can become any other
// filter, whatever knobs the two have between them.
//
// Names alone, not types.  A port declared `auto` is whatever it was wired to
// (see docs, Ports That Take Their Type), so there is often no type to compare
// until the graph has resolved; the category is what keeps the list sensible.


// What a component is identified BY: its class, or the library entry it stands
// for -- a palette entry's, or the one a copy came from.  Which is what keeps a
// component out of its own replacement list.
export const compKey = c => c?.ref?.id ?? c?.from?.id ?? c?.type


// The ports `id` is using, as {ins, outs}
export function usedPorts(id, comp, connections) {
  const ins  = new Set()
  const outs = new Set()

  for (const con of connections ?? []) {
    if (con.dstID == id) ins.add(con.dstPort)
    if (con.srcID == id) outs.add(con.srcPort)
  }

  // A depth with nothing wired under it does nothing (see ui/modSpan.js), so a
  // port carrying one names a wire that is already counted -- unless the wire
  // has since been pulled, and then the depth is still the user's and the port
  // it belongs to is still worth keeping.
  for (const [port, cfg] of Object.entries(comp?.inputs ?? {}))
    if (cfg.mod) ins.add(port)

  return {ins, outs}
}


// Can `to` stand in for `comp`?  A port that exists but takes no wire is no
// use: `port: false` is a value set on the face and never patched.
export function canReplace(comp, used, to) {
  if (!to || !comp || to.cat != comp.cat) return false
  if (compKey(to) == compKey(comp)) return false

  for (const port of used.ins) {
    const cfg = to.inputs?.[port]
    if (!cfg || !(cfg.port ?? true)) return false
  }

  for (const port of used.outs) if (!to.outputs?.[port]) return false

  return true
}


// Everything in `types` that can, by the name each of them shows, in the order
// a menu wants them
export function replacementsFor(comp, used, types) {
  return (types ?? [])
    .filter(to => canReplace(comp, used, to))
    .map(to => ({key: compKey(to), label: to.name ?? to.type, config: to}))
    .sort((a, b) => a.label.localeCompare(b.label))
}
