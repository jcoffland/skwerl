// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Resolution of one face element against its component: what it drives, and
// where what it shows lives.  There is nothing here about compounds: every
// element of every component -- port, control or visualization -- answers to a
// name in `inputs`, `outputs` or `state`, and that name is the whole of what
// the UI addresses it by.  A compound's element carries a `ref` to the endpoint
// inside it as well, but that is the worker's business: it hoists the leaf's
// spec and data onto the name (see CompoundMap.hoistFace) and resolves the name
// back to the leaf when a value or an edit arrives.
//
// Shared by the grid (UIView) and the inspector's generic control list
// (CompControls).

import {faceLeaf, pubState} from '../engine/CompoundMap.js'
import {elDir}             from '../engine/Compound.js'
import {helpRef, specKey}  from '../engine/helpRef.js'
import {narrowSpec}        from '../engine/portConfig.js'


export const isPortEl = ui => ui.ui == 'port'


// The port an element drives, as that element exposes it -- narrowed by any of
// SPEC_KEYS written on it (see engine/portConfig.js, narrowSpec, which is where
// the rules are: the DSP narrows by the same ones, or a depth means one thing
// on screen and another in the sound).
//
// Unlike the rest here this takes the resolved config (see elConfig), and
// returns it unchanged when nothing is overridden: controls write their live
// value back through that object, so its identity matters.
export const elSpec = (config, ui) => narrowSpec(config, ui)


// The values a picker offers.  A stepped range IS a choice list written the
// long way -- a root note is `0..11 step 1` -- so a select over one needs no
// choices of its own, only the labels to show them under (see SelectCtrl).
export function specChoices(spec) {
  if (spec?.choices) return spec.choices
  if (spec?.step == undefined ||
      spec.min == undefined || spec.max == undefined) return []

  const n   = Math.round((spec.max - spec.min) / spec.step)
  const out = []

  for (let i = 0; i <= n; i++) out.push(spec.min + i * spec.step)

  return out
}


// The element's name on its component -- its port, or its state element
export const elPort = ui => ui.state ?? ui.input ?? ui.output


// What to CALL it where the thing itself will not fit -- a panel tab, the help
// box's heading.  What was written on the element, or its own name with a
// capital: `snap` reads Snap.  A face that wants another word says so with
// `label`, the same key a knob's caption uses, and that is the only place the
// word can come from: a view carries no caption of its own, and the heading
// beside it on the face is a separate decoration with nothing tying the two
// together.
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s

export const elLabel = ui =>
  ui?.label ?? ui?.title ?? cap(elPort(ui) ?? ui?.ui ?? '')


// Address the worker by full path, so an element of a component inside a
// compound targets the flattened leaf `cid/inner`
export const elCompID = (id, path = '') => [path, id].filter(Boolean).join('/')


export const elConfig = (comp, ui) => {
  if (ui.state)  return pubState(comp, ui.state)
  if (ui.input)  return comp.inputs?.[ui.input]
  if (ui.output) return comp.outputs?.[ui.output]
}


// What this element does, for the inspector's help box -- as a list of
// CANDIDATES, nearest first, of which the first that has anything to say wins
// (see src/help/index.js, which turns one into Markdown).  Each is either
// `{text}` -- said outright, here -- or `{ref}` -- a place to look it up.
//
// A candidate list rather than an answer because the two halves are worked out
// in different places: what a face element inherits is resolved where the
// compounds are (the worker), and which of those files exists is known only
// where they are (the UI).
//
//  1. the element's own `help`, which is an override and the one thing a
//     user-authored compound has nowhere else to put
//  2. what the hoist worked out for a compound's face: the nearest override on
//     the way down to the leaf, then every level with docs of its own
//     (CompoundMap.helpChain).  Under `pub`, which is everything the hoist
//     derives and nothing a save keeps (see docs/Compound_Config.md)
//  3. this component's own docs, for a class component or a library instance --
//     keyed by the element's name, or by its family's where a port is one of a
//     strip's (see specKey)
//
// No class says any of this in its config: a port declares its range and its
// format there because they are what the port IS, and the text about it lives
// with the rest of the documentation (see src/help/en/).
export function elHelp(comp, ui) {
  if (ui.help != undefined) return [{text: ui.help}]

  const dir  = elDir(ui)
  const name = elPort(ui)

  // A decoration binds nothing and holds nothing, so there is nothing to look
  // up: a panel behind a group of knobs is not a thing to explain (see
  // Compound.DECORATIONS).  One on a compound's face may still say something
  // outright, which is the case above.
  if (name == undefined) return []

  const key = specKey(dir, name, elConfig(comp, ui))

  const chain = comp?.pub?.help?.[key]
  if (chain) return chain

  const ref = helpRef(comp, key)
  return ref ? [{ref}] : []
}


// The same for the component itself, which is what the box says with nothing
// hovered.  A compound of one project's own has no file to look in, so what it
// says is what was written on it.
export const compHelp = comp => {
  if (comp?.help != undefined) return [{text: comp.help}]
  const ref = helpRef(comp)
  return ref ? [{ref}] : []
}


// The component this element shows, for everything BESIDES the thing it draws:
// a keyboard's scale, a scope's time base, a plot's range.  On a class
// component that is the component itself; on a compound face it is the leaf the
// element stands for, which the element has no other way to reach -- so the
// hoist publishes its ports under the element's name (see CompoundMap.faceLeaf).
//
// Without this a view fell back to whatever it defaults to and drew something
// wrong but plausible -- a keyboard showing a custom set on a face whose
// component was in a named scale.
//
// Reads only.  A write still goes to the component the UI addresses -- this
// compound, this element -- and names the sibling port (see the `sib` half of
// ComponentGraph.setValue), so no path is ever stored and nothing strands it.
export const elLeaf = (comp, ui) => faceLeaf(comp, ui?.state)


// The data bag an element's view draws and edits: the one published under the
// element's own name, or the component's own where the element publishes
// none -- a class component keeps one bag, each element reading its part of it.
// Undefined where there is none at all: a view that lays a missing subtree down
// on its first edit tells the two apart (see NoteMask.edit).
export const elData = (comp, ui) =>
  pubState(comp, ui.state)?.data ?? comp.data


// Where in that bag the element's own settings live, as an `edit` path.  A
// class component keeps one bag and each element reads its part of it, so most
// address the bag itself; `data` names a key within it and `index` an entry of
// that key -- one clip on a lane of a Lanes, one label of a Console.
//
// `data` may be a PATH of keys rather than one, and a '@key' segment in it is
// an index read from the bag itself -- exactly as a component's `controls`
// address one.  That is what reaches a Beat Seq's steps, which are whichever
// pattern is on show: ['patterns', '@pattern'].  A segment that is itself a
// path is the same, reached further in: a lane's group is
// ['groups', ['lanes', s, 'group']].
export const elPath = (ui, data) => {
  if (ui.data == undefined) return []

  const at = [ui.data].flat().map(key =>
    typeof key == 'string' && key[0] == '@' ? data?.[key.slice(1)] ?? 0
    : Array.isArray(key) ? key.reduce((at, k) => at?.[k], data) : key)

  return ui.index == undefined ? at : [...at, ui.index]
}


// That subtree.  Views read and patch through this pair, so the same view draws
// a component's own bag and one entry of a growing component's list without
// knowing which it has been given.
export const elValue = (comp, ui) => {
  const data = elData(comp, ui)
  return elPath(ui, data).reduce((at, key) => at?.[key], data)
}


// The same subtree as an `edit` path, which is how a view WRITES what it draws.
//
// An edit is applied from the config root of the component the command
// addresses -- on a compound face that is the leaf behind the element, which
// the port name resolves to (see AudioGraph.onEdit) -- so this is a path into
// that component's own `config.data` and never names `state`.
//
// Every view goes through this rather than naming its key outright: a view that
// hardcodes one is a view that cannot appear twice on a component, since both
// copies would draw and edit the same entry.  Keys the COMPONENT owns rather
// than the element -- which bank is on show, the list of lane names, the strip
// count -- are the other root, `['data', ...]` itself.
export const elDataPath = (comp, ui) =>
  ['data', ...elPath(ui, elData(comp, ui))]


// The list an element addresses one entry OF, without that entry's index: what
// a whole-array write targets, since an entry may not exist yet and a patch on
// a missing index has nothing to invert (see TextCtrl).
export const elListPath = (comp, ui) =>
  elDataPath(comp, {...ui, index: undefined})
