import {expandSpec} from './enums.js'

// The control sources a port can be driven from, one key each: `midi` holds a
// CC binding, `pad` a gamepad control.  CtrlMap drives the port from whichever
// are set, and knows nothing else about either (see CtrlMap.BIND).
//
// A SOURCE, not a control: both of these are a control to the API that sends
// them -- MIDI calls it a control change, the Gamepad API event is `control` --
// but `Ctrl` in this tree is the widget on screen (BaseCtrl and every *Ctrl.vue
// beside it), so the mapping side is the one that carries the qualifier.
export const SOURCES = ['midi', 'pad']


// What an INSTANCE owns of a port, as opposed to what the class declares.
// Whatever moves a port's identity or copies one carries these with it and
// nothing else: a strip spliced out of the middle (see strips.js), a component
// swapped for another (see engine/replace.js, upgrade.retire), a component
// rebuilt by the worker (see AudioComponent), and a linked compound's face
// crossing the library boundary (see Libraries.copyOwned).
//
// Here rather than with any one of them because they all have to agree.  The
// library boundary carried a list of its own that was two keys short, so every
// add of a linked compound -- a paste, an undo, a group, a project load --
// silently dropped the depth off its face ports and the modulation came back
// reading `raw` (see ui/modSpan.js, modModeOf).
export const OWNED = ['value', 'mod', 'modMode', ...SOURCES]


// Port defaults, and the face elements that come with them.
//
// Everything a component config needs before anything can be built from it: a
// type on every port, a value on every port that carries one, and a port
// element on the face for every port that has none of its own.  Whoever builds
// a config runs it through here -- the worker on the component it is about to
// run, and the strip machinery on the ports a lane brings with it -- so a port
// that arrives late is exactly the port it would have been all along (see
// strips.js).

// A port is a dot of a fixed size, wherever it is and whatever units place it:
// see UIView.dims, which is what enforces it.  Grid cells are not square, so a
// port sized in them came out an oval on any component that is not as wide as
// it is tall.
export const PORT_PX = 8


// A name carrying the strip index, and what it means with the index in it or
// taken out.  `audio#` is the FAMILY a class declares; `audio2` is strip 2's
// port, and `audio` is what documents all of them (see helpRef.specKey).
//
// Here rather than with the strips because everything that asks what a port IS
// needs them, and strips.js reaches the component registry -- so a compound
// asking the class about a leaf's port would close a cycle to get at them.
export const isFamily  = name => typeof name == 'string' && name.includes('#')
export const stripName = (name, i) => name.replace('#', i)
export const baseName  = name => name.replace('#', '')


// What a CLASS says a port is, whether it named the port outright or a strip
// family did.  A strip's ports do not exist until its component is built, so
// anything holding a concrete name and only the class to ask -- a compound's
// face element, which names a leaf's port -- has to be shown the family (see
// Compound.innerInputType).
export const portSpec = (klass, side, name) => {
  const from = klass?.config?.[side]
  return from?.[name] ?? from?.[String(name).replace(/\d+$/, '#')] ?? null
}


const defaultPortColor = type => {
  switch (type) {
  case 'audio':   return '#4ade80'
  case 'control': return '#fbbf24'
  case 'phase':   return '#f87171'
  case 'gate':    return '#a78bfa'
  default:        return '#888'
  }
}


// An auto port answers with something concrete from the start: the graph is not
// wired yet at this point, and the first thing built asks for a buffer.  What
// it settles on once it IS wired is resolveTypes' business.
const autoType = cfg => {
  if (cfg.type == 'auto') cfg._type = cfg._type ?? cfg.auto ?? 'signal'
}


// No size: a port is a fixed square wherever it is placed, and whoever needs
// that number takes PORT_PX (see UIView.dims, faceLayout.pxGeometry).  What is
// here is where it goes -- down the edge at a fixed pitch, in px.
const defaultPortUI = (type, name, index, input) => {
  return {
    [input ? 'input' : 'output']: name,
    ui:    'port',
    color: defaultPortColor(type),
    units: 'px',
    t:     index * 16 + 5,
    [input ? 'l' : 'r']: -10,
  }
}


// What a component IS: a type on every port, a value on every port that carries
// one, and the same for the settings it declares.  Schema, so both sides build
// it -- the worker on the component it is about to run, and the strip machinery
// on the ports a lane brings with it.
//
// What it LOOKS LIKE is not here.  A face is laid out, not declared, and it is
// built on the main thread alone (see faces.js, buildFace) -- `facePorts` below
// is this file's half of that, since where a port's dot goes is port knowledge.
export function normalizeConfig(config) {
  config.x       = 0
  config.y       = 0
  config.width   = config.width   || 3
  config.height  = config.height  || 2
  config.inputs  = config.inputs  || {}
  config.outputs = config.outputs || {}
  config.state   = config.state   || {}

  for (const cfg of Object.values(config.inputs)) {
    expandSpec(cfg)

    if (cfg.min != undefined || cfg.max != undefined ||
        cfg.default != undefined || cfg.type == 'scalar') {
      if (!cfg.type) cfg.type = 'scalar'
      cfg.min     = cfg.min ?? 0
      cfg.max     = cfg.max ?? 1
      cfg.default = cfg.default ?? cfg.min
      cfg.value   = cfg.default
    }

    if (!cfg.type) cfg.type = 'signal'
    autoType(cfg)
  }

  for (const cfg of Object.values(config.outputs)) {
    if (!cfg.type) cfg.type = 'signal'
    autoType(cfg)
  }

  return config
}


// A dot for every port that has none of its own, and the default geometry
// filled in under any that is one -- so a face says where a port goes and
// nothing else, and a port the face forgot still has somewhere to be wired.
//
// The last step of building a face (see faces.js).  `port: false` is a
// value-only input: set on the face, never wired, so it gets no dot.
export function facePorts(config) {
  const bound = {input: new Map(), output: new Map()}

  config.ui ??= []

  for (const ui of config.ui)
    if (ui.input) bound.input.set(ui.input, ui)
    else if (ui.output) bound.output.set(ui.output, ui)

  const walk = (ports, side) => {
    let index = 0

    for (const [port, cfg] of Object.entries(ports)) {
      if (side == 'input' && !(cfg.port ?? true)) continue

      // An element that is not a dot -- a knob, a fader -- IS the port's
      // connection point, so it needs nothing added and takes no slot
      const ui = bound[side].get(port)
      if (ui && ui.ui != 'port') continue

      const def = defaultPortUI(cfg.type, port, index++, side == 'input')
      if (ui) Object.assign(ui, {...def, ...ui})
      else config.ui.push(def)
    }
  }

  // A config may reach a face before it has any ports: the UI issues `add-comp`
  // with the type and its data, and the schema comes back on the echo (see
  // AudioGraph.onAddComponent).  There is simply nothing to place yet.
  walk(config.inputs ?? {}, 'input')
  walk(config.outputs ?? {}, 'output')

  return config.ui
}
