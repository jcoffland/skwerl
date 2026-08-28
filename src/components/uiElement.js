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

import {faceLeaf} from '../engine/CompoundMap.js'


export const isPortEl = ui => ui.ui == 'port'


// A face element may narrow the port it drives: its own range, scale, default,
// choices or format win over the port's spec.  This is an affordance of that
// element alone -- the port keeps its own contract, so a wire, a MIDI mapping or
// another view of the same input is unaffected.  Unlike the rest here it takes
// the resolved config (see elConfig), and returns it unchanged when nothing is
// overridden: controls write their live value back through that object, so its
// identity matters.
//
// How a value reads is the port's own business, not the widget's -- a count of
// unison voices reads the same wherever it is shown -- so `format` belongs with
// the range and the scale.  That is what lets a compound's face inherit it: the
// hoist publishes the port, and nothing has to copy the element behind it.
export const SPEC_KEYS =
  ['min', 'max', 'step', 'scale', 'default', 'choices', 'format']

export function elSpec(config, ui) {
  let spec = config

  for (const key of SPEC_KEYS)
    if (ui[key] != undefined) {
      if (spec === config) spec = {...config}
      spec[key] = ui[key]
    }

  return spec
}


// The element's name on its component -- its port, or its state element
export const elPort = ui => ui.state ?? ui.input ?? ui.output


// Address the worker by full path, so an element of a component inside a
// compound targets the flattened leaf `cid/inner`
export const elCompID = (id, path = '') => [path, id].filter(Boolean).join('/')


export const elConfig = (comp, ui) => {
  if (ui.state)  return comp.state?.[ui.state]
  if (ui.input)  return comp.inputs?.[ui.input]
  if (ui.output) return comp.outputs?.[ui.output]
}


// What this element does, as Markdown, for the inspector's help box.  A port
// says it once in its own spec, where it is declared beside the range and the
// format, and every view of that port answers with it -- the face element, a
// compound's face, which inherits the port it hoists.
//
// The element's own `help` wins, which is what a decoration needs (a trace or a
// keyboard drives no port, so it has nowhere else to say it) and what lets one
// of several views of the same port explain its own angle on it.  NOT a
// SPEC_KEY: those fork the spec object, and a control writes its live value
// back through that identity (see elSpec).
export const elHelp = (comp, ui) => ui.help ?? elConfig(comp, ui)?.help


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
export const elData = (comp, ui) => comp.state?.[ui.state]?.data ?? comp.data


// Where in that bag the element's own settings live, as an `edit` path.  A
// class component keeps one bag and each element reads its part of it, so most
// address the bag itself; `data` names a key within it and `index` an entry of
// that key -- one lane of an Automation, one label of a Console.
//
// `data` may be a PATH of keys rather than one, and a '@key' segment in it is
// an index read from the bag itself -- exactly as a component's `controls`
// address one.  That is what reaches a Beat Seq lane, which lives inside
// whichever bank is on show: ['banks', '@bank', 'seqs'].
export const elPath = (ui, data) => {
  if (ui.data == undefined) return []

  const at = [ui.data].flat().map(key =>
    typeof key == 'string' && key[0] == '@' ? data?.[key.slice(1)] ?? 0 : key)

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
