// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {expandSpec} from './enums.js'
import {portType}   from './portType.js'

// The control sources a port can be driven from, one key each: `midi` holds a
// CC binding, `pad` a gamepad control.  CtrlMap drives the port from whichever
// are set, and knows nothing else about either (see CtrlMap.BIND).
//
// A SOURCE, not a control: both of these are a control to the API that sends
// them -- MIDI calls it a control change, the Gamepad API event is `control` --
// but `Ctrl` in this tree is the widget on screen (BaseCtrl and every *Ctrl.vue
// beside it), so the mapping side is the one that carries the qualifier.
export const SOURCES = ['midi', 'pad']


// Which of a component's inputs carry a mapping from `src`, once per real port.
// `seen` accumulates across a whole walk, so a caller passes one set and gets
// each port once however many components publish it.
//
// A compound's FACE port is walked like anything else.  It is a port: it can be
// mapped, and where a knob is on it it is not the leaf's port at all -- so
// skipping a derived face lost every mapping made on one, since that is exactly
// where the mapping is stored (see knobPort).  Where the face port IS the
// leaf's, which is most of them, the walk reaches one port twice, and `_index`
// is what says so: it is what the UI addresses a port by, so two configs
// carrying one are one port (see AudioEngine).  A port without one has not been
// echoed yet and cannot be a duplicate of anything.
export function mappedPorts(comp, src, seen) {
  const out = []

  for (const [port, cfg] of Object.entries(comp.inputs || {})) {
    if (!cfg[src]) continue

    const key = cfg._index == undefined ? null : `${src}:${cfg._index}`
    if (key) {
      if (seen.has(key)) continue
      seen.add(key)
    }

    out.push([port, cfg])
  }

  return out
}


// A port with a KNOB: it carries a value, and that value is a position along a
// travel rather than a choice.  Which is exactly what makes a compound's face
// port a port of its OWN, with its own position, depth and mapping in front of
// the leaf it stands for (see AudioGraph._faceEdges) -- everything else on a
// face is a wire through it, with no knob, no position and nothing that could
// be modulated.
//
// One predicate, read by both threads and by both halves of the same question:
// which face ports get a port of their own, and which of them the hoist must
// therefore leave alone (see CompoundMap.hoistFace).
// Asked of a BUILT config, where a value is already on it, and of a stored or
// declared one, where it is what `normalizeConfig` below would put there --
// same question, and the two must not drift.
export const knobPort = cfg =>
  cfg != undefined && portType(cfg) != 'enum' &&
  (cfg.value != undefined || cfg.default != undefined ||
    cfg.min != undefined || cfg.max != undefined || cfg.type == 'scalar')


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


// Which mode a port's modulation is in.  One place, because the DSP performs it
// (see BufferEngine) and every control DRAWS it (see ui/modSpan.js): two
// answers is a knob promising one sweep while the sound does another.
//
// `mod` and `modMode` are passed apart rather than read off a config: a control
// part way through a shift-drag holds a depth the config has not been told
// about yet, and that is the one it must draw.
//
// What a port says goes.  Where it says nothing: a depth means offset, and no
// depth at all means RAW -- the wire passes THROUGH, clamped to the port's
// range, in its own units rather than as a position on the port's travel.
//
// Raw cannot stop being the fallback here.  It is what every pass-THROUGH wire
// relies on -- MIDI pitch into an oscillator's `freq`, a gate into an envelope,
// velocity into a level are all wires into ports that carry a value and store
// no mode -- and making offset the fallback silences every one of them: 16 of
// the 88 test files and four golden graphs, one of them to actual silence.
//
// What connecting a signal to a KNOB should mean is a different question, and
// it is answered where the connection is MADE rather than here: the gesture
// writes `modMode` (see App.onConnect), so a new wire is offset at no depth --
// predictable, and nothing already stored changes meaning.
export const modModeOf = (mod, modMode) =>
  modMode ?? (mod == undefined ? 'raw' : 'offset')


// What a face element may say about the port it drives, and how each of them
// NARROWS the port's own -- never widens it.  What values a port takes is part
// of the component's type definition: the worker validates against it, and a
// wire, a control mapping and every other view of the same input all read the
// same contract.  An element decides how much of that contract to expose, which
// is an affordance of the element alone.
//
// So a range is clipped to the port's, a step only coarsened -- coarser is
// fewer values -- and `choices` INTERSECTED rather than replaced, in the
// element's order, so it may also reorder what it keeps.  An override that
// would offer a value the port does not have is brought back inside instead of
// being trusted, since a face may arrive from a library file or a hand edit and
// not only from a class.
//
// `scale` and `format` are how the value READS, and there is no contract to
// narrow, so they replace.  How a value reads is still the port's business by
// default -- a count of unison voices reads the same wherever it is shown --
// which is what lets a compound's face inherit it: the hoist publishes the
// port, and nothing has to copy the element behind it.
//
// Here rather than with the face elements because BOTH sides narrow: a control
// draws the travel its element exposes (see ui/BaseCtrl), and the DSP has to
// modulate over that same travel or a depth means one thing on screen and
// another in the sound (see BufferEngine._fold).
// `label` is here because a face CONTROL is a port of its own (see knobPort
// below): what the author wrote on the element is what that port is CALLED,
// and everything asking what a wire lands on reads the port (see
// ui/portDests.js, nameOf).  An automation lane on a compound could only say
// which box it drove, never which knob.
export const SPEC_KEYS =
  ['min', 'max', 'step', 'scale', 'default', 'choices', 'format', 'labels',
    'long', 'label']


// How each narrows against the port's own.  A key with no entry replaces
// outright, and so does one the port says nothing about -- there is no contract
// to narrow against.
const NARROW = {
  min:     (port, el) => Math.max(port, el),
  max:     (port, el) => Math.min(port, el),
  step:    (port, el) => Math.max(port, el),
  choices: (port, el) => el.filter(c => port.includes(c)),
}


export const clampTo = (spec, v) =>
  Math.min(spec.max == undefined ? v : spec.max,
    Math.max(spec.min == undefined ? v : spec.min, v))


// A port's spec as `over` exposes it.  Returns the spec unchanged when nothing
// is overridden: controls write their live value back through that object, so
// its identity matters (see ui/BaseCtrl).
export function narrowSpec(spec, over) {
  let out = spec

  for (const key of SPEC_KEYS)
    if (over?.[key] != undefined) {
      if (out === spec) out = {...spec}

      const port = spec?.[key]
      out[key] = port == undefined || !NARROW[key]
        ? over[key] : NARROW[key](port, over[key])
    }

  // Whoever set it, the default has to be reachable: an element that narrows
  // the range it shows narrows what resetting the control can land on with it
  if (out !== spec && out.default != undefined)
    out.default = clampTo(out, out.default)

  return out
}


// What a face port MIRRORS of the leaf it stands for: what the port IS, never
// what it currently holds.  A value, a depth, a mode and a mapping belong to
// the instance (see OWNED) and stay with whichever port owns them.
//
// Not `type`.  What a face port CARRIES is the element's business -- a dot on a
// scalar leaf is a scalar -- and the layering reads a value per sample whatever
// it says (see BufferEngine._fold).
export const MIRROR =
  ['min', 'max', 'step', 'scale', 'default', 'format', 'label', 'unit']


// That mirror, as the face element exposes it.  Written INTO a target, keys the
// leaf no longer declares removed rather than left behind: an element re-pointed
// at another port would otherwise keep the old one's units.
export function mirrorInto(target, cfg, over) {
  const spec = narrowSpec(
    Object.fromEntries(MIRROR.filter(k => cfg[k] != undefined)
      .map(k => [k, cfg[k]])), over)

  for (const k of MIRROR)
    if (spec[k] == undefined) delete target[k]

  return Object.assign(target, spec)
}


// A face port's own config: what the leaf says the port IS, as the element
// exposes it, plus where its knob stands and what a wire into it does.
//
// Seeded only where the port says nothing already -- those are the instance's
// to set, and a project that stored them is what a reload has to come back to.
// The value falls back to the LEAF's, which is where every project made before
// face ports had a value of their own held a face knob.
//
// Not brought inside a narrowed travel: a value means what it means, and the
// position it maps to at the far end is the leaf's (see BufferEngine._fold).
// Clamping it silenced an authored `vibrato: 0` on the Delay Lama, whose face
// starts at one cycle a minute.
//
// A modulation is NOT seeded here.  A port with no depth reads as raw -- the
// wire passes through, clamped to the port's range (see modModeOf) -- and that
// is load-bearing: velocity into a gain port and an
// envelope into a level are wires that take the port over, and a face port that
// started in offset with no depth silenced them (a drum kit's loudness spread
// went from 4 dB to 11).
//
// The leaf's own depth is not seeded either.  That number is the compound's
// internal modulation, and keeping it off the face is what this port exists
// for, however convenient a default it would make -- which is what a face port
// used to inherit by BEING the leaf's port, and why an external wire onto one
// arrived in offset mode with the inside's depth.
export function facePort(port, at, over) {
  mirrorInto(port, at, over)
  port.value ??= at.value
  return port
}


// What of a spec an element may narrow, as an object -- the overrides alone,
// or null where there are none.  Whoever holds an element and not a port asks
// this: it is what the face carries down to the worker (see CompoundMap).
export function specOver(el) {
  let out = null

  for (const key of SPEC_KEYS)
    if (el?.[key] != undefined) (out ??= {})[key] = el[key]

  return out
}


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

// ...and a column of them: the first 4px down, each one 12px under the last,
// and 10px out past the edge it is on
export const PORT_TOP   = 4
export const PORT_PITCH = 12
export const PORT_EDGE  = -10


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
  case 'note':    return '#f0abfc'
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
    t:     PORT_TOP + index * PORT_PITCH,
    [input ? 'l' : 'r']: PORT_EDGE,
  }
}


// What a component IS: a type on every port, a value on every port that carries
// one, and the same for the settings it declares.  Schema, so both sides build
// it -- the worker on the component it is about to run, and the strip machinery
// on the ports a lane brings with it.
//
// What it LOOKS LIKE is not here -- WHERE it sits and how big it is included.
// A face is laid out, not declared, and it is built on the main thread alone
// (see faces.js, buildFace, which is where a component with no size of its own
// is given one); `facePorts` below is this file's half of that, since where a
// port's dot goes is port knowledge.
//
// This used to default the box to 3x2, which is a layout answer given by the
// one layer that cannot see a layout: the worker has no faces at all.  An
// upgraded component arrives with no size -- `retire` drops the old class's --
// and came back 3 wide whatever its face said, since an invented size is
// indistinguishable from an authored one to the side that could have done
// better.
export function normalizeConfig(config) {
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
