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
export const elPath = ui =>
  ui.data == undefined ? []
    : ui.index == undefined ? [ui.data] : [ui.data, ui.index]


// That subtree.  Views read and patch through this pair, so the same view draws
// a component's own bag and one entry of a growing component's list without
// knowing which it has been given.
export const elValue = (comp, ui) =>
  elPath(ui).reduce((at, key) => at?.[key], elData(comp, ui))
