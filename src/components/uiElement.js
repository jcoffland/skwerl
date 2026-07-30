// Resolution of one face element against its component: what it drives, and
// where that lives.  On a class component an element binds a port or a state
// buffer by name; on a compound it carries a `ref` naming the inner endpoint it
// stands for.  This is the one place that maps outside to inside -- shared by
// the grid (UIView) and the inspector's generic control list (CompControls).

import {elRef} from '../engine/Compound.js'


// Internals are present only for a local compound (and for the palette /
// library previews); a linked instance is a black box whose face carries its
// own port configs, hoisted from the leaves by the worker.
export const hasInner = comp => !!comp.data?.graph


// A proxy control mirrors an inner component's control on a compound face (has
// a `ref` and isn't a port); both views drive the same input.
export const isProxy = (comp, ui) =>
  !!ui.ref && ui.ui != 'port' && hasInner(comp)


export const isPortEl = ui => ui.ui == 'port'


// A face element may narrow the port it drives: its own range, scale, default
// or choices win over the port's spec.  This is an affordance of that element
// alone -- the port keeps its own contract, so a wire, a MIDI mapping or
// another view of the same input is unaffected.  Unlike the rest here it takes
// the resolved config (see elConfig), and returns it unchanged when nothing is
// overridden: controls write their live value back through that object, so its
// identity matters.
export const SPEC_KEYS = ['min', 'max', 'step', 'scale', 'default', 'choices']

export function elSpec(config, ui) {
  let spec = config

  for (const key of SPEC_KEYS)
    if (ui[key] != undefined) {
      if (spec === config) spec = {...config}
      spec[key] = ui[key]
    }

  return spec
}


// Address the worker by full path, so a control inside a compound targets the
// flattened leaf `cid/inner` -- its primary target where it has several, since
// what an element drives fans out in the worker (see resolveInputs).
export const elCompID = (comp, id, ui, path = '') =>
  [path, id, isProxy(comp, ui) ? elRef(ui).id : null].filter(Boolean).join('/')


// The element's own name on its component
export const elPort = (comp, ui) => {
  if (isProxy(comp, ui)) return elRef(ui).port
  return ui.state ?? ui.input ?? ui.output ?? elRef(ui)?.port
}


// The connection endpoint name.  For a proxy, `elPort` is the inner ref port
// (what the control drives), but its wire endpoint is the compound's own
// external port name, which may differ (deduped).
export const elPortName = (comp, ui) =>
  ui.input ?? ui.output ?? elPort(comp, ui)


export const elConfig = (comp, ui) => {
  if (isProxy(comp, ui)) {
    const inner = elComp(comp, ui)
    const p     = elRef(ui).port
    return inner?.inputs?.[p] ?? inner?.outputs?.[p] ?? inner?.state?.[p] ?? {}
  }

  // Linked compound: the hoisted face config, by external name
  if (ui.ref)
    return comp.inputs?.[ui.input] ?? comp.outputs?.[ui.output] ??
      comp.state?.[ui.state] ?? {}

  const port = elPort(comp, ui)
  if (ui.state)  return comp.state?.[port]
  if (ui.input)  return comp.inputs?.[port]
  if (ui.output) return comp.outputs?.[port]
}


// The component an element renders: a proxy renders the inner one, so vis views
// read its inputs/state.  On a linked compound the element itself stands in for
// the component it maps to -- the worker hoists that leaf's spec and data onto
// the face, so a control reading `comp.data` gets the element's own.
export function elComp(comp, ui) {
  if (isProxy(comp, ui))
    return comp.data?.graph?.components?.[elRef(ui).id] ?? comp
  if (ui.ref && ui.state) return elConfig(comp, ui) ?? comp
  return comp
}
