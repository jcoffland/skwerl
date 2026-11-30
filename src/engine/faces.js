// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A component's face, where it is DESIGNED instead of declared.
//
// `src/faces/<Class>.json` holds what the face editor wrote for that class: its
// elements, and the size they were laid out in.  The file wins over the `ui` the
// class declares, so a layout is changed by dragging it rather than by editing
// the component -- which is the whole reason these are files and not more code
// (see components/FaceEditor.vue).
//
// A class still declares what it IS: its ports, its state, its `controls`, and
// its strips.  That is schema, and both threads build it (see strips.js,
// buildConfig).  A face is LAYOUT, and it is built HERE, on the main thread
// alone: the audio thread allocates from the ports and draws nothing, so
// nothing it echoes back gets to decide how a component looks.
//
// Loaded eagerly, unlike the help.  Help is prose nobody needs until they ask
// for it; a face is needed to DRAW the component, and every class's config is
// built the moment the engine is, for the palette (see AudioEngine).
//
// The face a component ends up with, in order:
//
//  1. this file, where one was designed
//  2. the `ui` the class declares
//  3. what autoFace makes of its ports and state, where there is neither
//
// ...with an element that repeats per STRIP expanded where it stands.  A strip
// component is never designed here -- its layout is a function of the index,
// which a data file has no way to hold -- so those always come from the class
// (see App.canEditFace, and `repeats` below).

import FILES              from './faceFiles.js'
import ComponentRegistry  from './ComponentRegistry.js'
import {autoFace}         from './autoFace.js'
import {layoutFor, sizeTo, guardLayout} from './layout.js'
import {facePorts, isFamily, stripName} from './portConfig.js'
import {expandSpec}       from './enums.js'
import {buildConfig, stripKeys} from './strips.js'
import {growCount, growSize, stripsFor} from './grow.js'


const FACES = {}
for (const path in FILES)
  FACES[path.split('/').pop().replace(/\.json$/, '')] = FILES[path]


export const faceFile = type => FACES[type]

// Every class a file designs, which is what the editor asks to know whether it
// would be writing a new one or replacing one
export const designed = () => Object.keys(FACES)


// What is on disk, changed while the app is running: the editor writes a file
// and takes one away (see server/FaceServer.js), and this is the same change to
// what has already been loaded.  Without it the app goes on showing the face
// from startup until a reload, so Revert would put the file back the way it was
// and leave the wrong layout on screen.
//
// Only what is built AFTER this moves.  A component already on the grid keeps
// the face it was built with -- rebuilding every instance to re-draw a layout
// is not worth it, and a reload does it anyway.
export const setFace = (type, face) => FACES[type] = face
export const dropFace = type => delete FACES[type]


// What is on disk NOW, in dev.  The glob is what the page starts with, and in a
// build that is the whole story -- but in dev the module is transformed once
// and served from that copy, so a file written in an earlier session would come
// back as it was when the tab last loaded.  Asked for once, before anything is
// built from a face (see App.init).
//
// A dev server that does not answer leaves the glob's copy in place: the
// feature is the editor's, and not having it is not a reason to fail to start.
export async function loadFaces() {
  if (!import.meta.env?.DEV) return

  try {
    const res = await fetch('/faces')
    if (!res.ok) return

    const files = await res.json()

    for (const type of Object.keys(FACES))
      if (!files[type]) delete FACES[type]

    Object.assign(FACES, files)

  } catch (e) {
    console.log(`Could not read the designed faces: ${e.message}`)
  }
}


// A face file is a module singleton and a config is written on -- normalizeConfig
// pushes the port elements it is missing straight into it -- so what a component
// gets is always a copy of its own.
//
// A strip element holds FUNCTIONS of the index, which JSON cannot carry, so this
// keeps one rather than dropping it.
const copy = o => o == null || typeof o != 'object' ? o
  : Array.isArray(o) ? o.map(copy)
  : Object.fromEntries(Object.entries(o)
    .map(([k, v]) => [k, typeof v == 'function' ? v : copy(v)]))


// Which of an element's keys NAME something, and so carry the strip index when
// they hold a `#` (see strips.js, which names the ports the same way)
const NAMED = ['input', 'output', 'state']


// Whether this element is one per strip.  It says so by mentioning the index:
// a `#` in a name it binds, or a value computed from it.
//
// Nothing else is looked at.  A colour is `#4ade80` and a label may say
// anything, so only the keys that name a port can carry the marker.
const repeats = el => NAMED.some(k => isFamily(el[k])) ||
  Object.values(el).some(v => typeof v == 'function')


// Strip at row `i` of `n`, named by `key`: `#` replaced by the key in every
// name that carries one, every computed value called with the row, the count
// and the key, and `grow` tagging which strip it belongs to -- which is what
// the face, the inspector and strips.js all read a strip by.
//
// The row and the key are the same number for every component that names a
// strip by its position, which is all of them but one.  `Lanes` names a lane by
// a slot it keeps for life, so its third row may be called `auto7`: WHERE an
// element is drawn is the row's business and WHAT IT IS WIRED TO is the key's,
// and conflating the two is what a reorder would break (see docs/Lanes.md).
//
// Which is why a computed value is handed the KEY as well.  Given the row
// alone, a Lanes element could place itself but not find its own lane: its
// data path read `lanes[row]` where `lanes` is by slot, and its label asked
// what strip 0 was wired to -- so every unnamed lane on the face was called
// after the first one's destination (Joseph, 2026-09-23).
//
// `n` is the COUNT, not how many exist: it is what tells an element drawn past
// the last strip that it is the spare, and what tells the only strip there is
// that it has a whole row rather than its share of one.
function stripEl(el, i, n, key = i) {
  const out = {}

  for (const [name, v] of Object.entries(el))
    out[name] = typeof v == 'function' ? v(i, n, key)
      : NAMED.includes(name) ? stripName(v, key) : copy(v)

  out.grow = i

  return out
}


// A face with its strips laid out: everything drawn once, then the strips a
// whole one at a time.  Lane 1's elements follow lane 0's, which is the order
// its ports are built in too (see strips.js, applyStrips) and the order they
// are drawn in -- so an element that covers something covers its own strip's.
//
// The strips run past the COUNT where one is revealed by wiring, since the
// spare's port is the reach for the next; which of them is drawn is decided as
// it is rendered, from the wires (see grow.js, growShown).
function expandStrips(ui, config) {
  const fixed = []
  const strip = []

  for (const el of ui)
    (config.grow && repeats(el) ? strip : fixed).push(el)

  const out = fixed.map(copy)
  const n   = growCount(config)

  // Asked for only where there ARE strips: a face with none has no `grow`
  // either, and the count machinery has nothing to count (see grow.stripsFor)
  if (strip.length) {
    // In ROW order, so the row is the position in this list and the entry is
    // what that row's ports are called (see strips.stripKeys)
    const keys = stripKeys(ComponentRegistry[config.type], config)

    // The KEYS are how many, wherever a class hands them over: they are what
    // named the ports (`buildConfig` walks the same list), so counting anything
    // else can draw a row whose port was never built.
    //
    // A Lanes counts `data.order` and keys off the slots in it that `data.lanes`
    // really holds -- the count reads the array's length and the keys filter it,
    // so an order naming a lane that is not there made one more row than there
    // were ports and the face asked for `audio8` on a component with eight
    // lanes (Joseph, 2026-09-21).
    //
    // A class with no keys of its own still gets the SPARE, which is a strip
    // with a port and no data behind it yet -- that one is `stripsFor`'s, and
    // `stripKeys` falls back to exactly that list (see grow.stripsFor).
    const rows = ComponentRegistry[config.type]?.stripKeys
      ? keys.length : stripsFor(config)

    for (let i = 0; i < rows; i++)
      for (const el of strip) out.push(stripEl(el, i, n, keys[i] ?? i))
  }

  return out
}


// Where a class keeps its own layout: under a `face` key, in exactly the shape
// a file holds.  A strip component always keeps its there -- its layout is a
// function of the index, which data cannot hold -- and so does anything not
// designed yet.
const classFace = klass => klass?.config?.face


// The face a component of `type` is built from: the class's, with whatever was
// DESIGNED laid over it key by key.
//
// Key by key rather than outright, because the two do not carry the same set.
// A file holds what the editor writes -- the elements, the size, the resize
// range -- and a class goes on owning what the editor cannot change: its name,
// its category, its data settings.  A file that says nothing about one of those
// is not giving it up (see App.saveClassFace, which writes them all back).
export const faceOf = type =>
  ({...classFace(ComponentRegistry[type]), ...FACES[type]})


// Whether this face's size is the ONLY size its components get.  A face with no
// resize range cannot be dragged wider (see GridComponent.canResize), so there
// is no instance size to respect and the face is free to say what it is.
// Missing and null both mean no range -- `resize` is only written when the
// editor was given one.
const fixedSize = face => !!face?.width && !!face?.height && face.resize == null


// The face for `type`, onto `config`.  The size comes with it: a face is laid
// out at a size, and one designed at 4x2 says nothing about the same elements
// in a 3x2 box.  A grown component still decides its own grown axis from the
// strip count, which happens after this (see grow.js, growSize).
export function buildFace(type, config) {
  const klass = ComponentRegistry[type]
  const face  = faceOf(type)

  guardLayout(config)     // dev-only, see engine/layout.js

  // A RESIZABLE component with no size of its own is given the one its face was
  // designed at.  Only where it has none: what was dragged is the instance's
  // and a load must not undo it (see faceSize, which overwrites, and is for a
  // component being made rather than one coming back).
  //
  // Here because here is where the face is.  Defaulted in the schema instead
  // -- which is where this was -- the answer came from the one layer with no
  // faces to consult, so an upgraded component, whose old size is dropped with
  // its old class, came back in the generic box.  The generic box survives for
  // a class that designed no face at all, since something has to be said and
  // there is nothing left to ask.
  //
  // Before the elements: `expandStrips` and `autoFace` both lay out INSIDE the
  // box, and `growSize` at the end takes the grown axis from the strip count.
  const at = layoutFor(config)

  at.x ??= 0
  at.y ??= 0

  // ...and a class with no resize grip is given it OUTRIGHT.  Nothing on the
  // grid can have set a size there -- the grip is not offered (see
  // GridComponent.canResize) -- so a stored one is always stale: a face laid
  // out again since the file was written, or a graph built by hand.  Deferring
  // to it made a class's own face unable to correct its instances, which is
  // the one thing a designed face is for.
  if (fixedSize(face)) sizeTo(config, face.width, face.height)
  else {
    at.width  ??= face?.width  ?? 3
    at.height ??= face?.height ?? 2
  }

  // How far it may be dragged, and how it grows: both travel with the face
  // rather than with the component.  `resize` is written even when there is
  // none -- as null -- so a face that gave its range up does not get the
  // class's back (see App.saveClassFace).
  if (face && 'resize' in face) config.resize = copy(face.resize) ?? undefined

  // The geometry half of `grow`: how big a strip is and which wire reveals the
  // next.  The count half is schema and the config already carries it (see
  // grow.js), so this puts the two back together for everything that draws.
  if (face?.grow && config.grow)
    config.grow = {...config.grow, ...copy(face.grow)}

  // What it is filed under, and the data settings the inspector offers.  Both
  // are the CLASS's and no instance overrides either, so they are laid on with
  // the rest of the layout and not only when one is made.  A control names a
  // set the way a port does, so it is expanded here -- the one place it happens
  // now that it is no longer schema (see portConfig.normalizeConfig).
  config.cat = face?.cat ?? 'utility'

  if (face?.controls) {
    config.controls = copy(face.controls)
    for (const c of config.controls) expandSpec(c)
  }

  config.ui = expandStrips(face?.ui ?? [], config)

  // A grown component's face IS its strips, so there is nothing for autoFace to
  // make up; anything else with no elements at all gets its ports laid out
  if (!config.ui.length && !config.grow) config.ui = autoFace(config)

  // ...and a grown component's footprint follows its count on the axis it grows
  // on.  Here because that is where the count has just moved: an edit that adds
  // a strip lays the face out again, and the box has to hold what that added.
  if (config.grow)
    Object.assign(at, growSize(config, growCount(config)))

  facePorts(config)

  return config.ui
}


// What a NEW component of this type is given: the size its face was laid out
// at, and the name it is called by.  A face designed at 4x2 says nothing about
// the same elements in a 3x2 box.
//
// Only a new one.  A component already on the grid keeps what it was dragged to
// and whatever it was renamed to -- laying its face out again must not undo
// either -- so this is not part of buildFace, and every caller that is not
// making a fresh component leaves it alone (see App.relayout).
export function faceSize(type, config) {
  const face = faceOf(type)

  if (face?.name) config.name = face.name

  if (face?.width || face?.height) {
    const at = layoutFor(config)
    if (face.width)  at.width  = face.width
    if (face.height) at.height = face.height
  }

  return config
}


// Every face a config holds: its own where it has a class, and its internals'
// where it is a compound.
//
// A compound's leaves never arrive through addComponent -- they come nested
// inside it, and a sub-editor ADOPTS them where they lie (see App.openCompound)
// -- so this is the only place they are ever laid out.  Without it the editor
// draws blank faces, and with no port elements on them no wire has anywhere to
// land either.  Compounds nest, so this does.
export function buildFaces(config) {
  if (config?.type != 'compound') return void buildFace(config?.type, config)

  // A compound has no class to lay a face out from, so nothing above would
  // give it a box: its own is stored with it (see Compound.newCompound,
  // Libraries.refConfig, which merges the entry's size over the instance's
  // place).  A library reference that cannot be expanded is the one case with
  // neither, and it still has to be drawable -- a box with no width reaches
  // the DOM as `<rect width="NaN">` and takes the grid with it.
  guardLayout(config)     // dev-only, see engine/layout.js

  const at = layoutFor(config)
  at.x      ??= 0
  at.y      ??= 0
  at.width  ??= 3
  at.height ??= 2

  for (const inner of Object.values(config.data?.graph?.components ?? {}))
    buildFaces(inner)
}


// A component's config as the UI wants it: the schema, and a face over it.
// Everything on this thread that builds one from a class comes through here --
// the palette, a media drop, the face editor -- so there is one answer to what
// a component looks like and it is never the worker's.
export function configFor(type, data) {
  const config = buildConfig(type, data)
  faceSize(type, config)
  buildFace(type, config)

  return config
}


// What a CLASS component looks like never crosses to the audio thread.  It
// draws nothing and measures nothing, so its face is dead weight there -- and
// worse than dead, since a copy on that side is a second answer to a question
// the main thread has already settled (see engine/faces.js).
//
// Exactly the keys buildFace puts back, and no more.  The worker ECHOES what it
// was sent and the UI adopts that echo, so anything dropped here has to be laid
// on again as the echo lands -- which is what CompGraphHistory.onAddComponent
// does for the class's half (see faces.buildFaces).
//
// `layout` is the INSTANCE's half and goes with them: where a component sits
// and how big it was dragged are decided here, drawn here and saved here, and
// the audio thread neither sets nor reads either (see engine/layout.js).  It
// cannot be rebuilt from a face, so the UI hands it back to itself across the
// round trip (see App.command, keepLayout).
const CLASS_LAYOUT =
  ['ui', 'face', 'resize', 'cat', 'controls', 'layout', 'pub']


// A component's config as the audio thread wants it.  A COMPOUND keeps its own
// face -- that face is the project's, stored rather than declared, and there is
// no class to lay it out again from -- but its leaves are stripped like any
// other class component.
export function schemaOnly(config) {
  if (!config || typeof config != 'object') return config

  // A COMPOUND keeps its own face -- there is no class to lay one out from --
  // but not its box, which is the instance's like anyone else's
  const {layout, pub, ...rest} = config

  const out = config.type == 'compound' ? rest
    : Object.fromEntries(Object.entries(config)
      .filter(([key]) => !CLASS_LAYOUT.includes(key)))

  const graph = out.data?.graph
  if (graph?.components)
    out.data = {...out.data, graph: {...graph,
      components: Object.fromEntries(Object.entries(graph.components)
        .map(([id, c]) => [id, schemaOnly(c)]))}}

  return out
}
