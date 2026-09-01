import {expandSpec} from './enums.js'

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


export function normalizeConfig(config) {
  config.cat     = config.cat ?? 'utility'
  config.x       = 0
  config.y       = 0
  config.width   = config.width   || 3
  config.height  = config.height  || 2
  config.inputs  = config.inputs  || {}
  config.outputs = config.outputs || {}
  config.state   = config.state   || {}
  config.ui      = config.ui      || []

  // Find port UIs
  const inputUI  = new Map
  const outputUI = new Map
  for (const ui of config.ui)
    if (ui.input) inputUI.set(ui.input, ui)
    else if (ui.output) outputUI.set(ui.output, ui)

  // Normalize inputs
  let index = 0
  const normPortUI = (name, ui, type, input) => {
    if (!ui || ui.ui == 'port') {
      const defUI = defaultPortUI(type, name, index++, input)
      if (ui) Object.assign(ui, {...defUI, ...ui})
      else config.ui.push(defUI)
    }
  }

  for (const [port, cfg] of Object.entries(config.inputs)) {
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
    // `port: false` is a value-only input: set on the face, never wired
    if (cfg.port ?? true) normPortUI(port, inputUI.get(port), cfg.type, true)
  }

  // Normalize outputs
  index = 0
  for (const [port, cfg] of Object.entries(config.outputs)) {
    if (!cfg.type) cfg.type = 'signal'
    autoType(cfg)
    normPortUI(port, outputUI.get(port), cfg.type, false)
  }

  // A data setting names a set the same way a port does, and is the only other
  // place a component declares what values it takes (see CompControls)
  for (const c of config.controls || []) expandSpec(c)

  return config
}
