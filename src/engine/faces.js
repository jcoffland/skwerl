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
// ...and then its strips laid over that, from the file's own template where it
// carries one and from the class where it does not.

import FILES              from './faceFiles.js'
import ComponentRegistry  from './ComponentRegistry.js'
import {autoFace}         from './autoFace.js'
import {facePorts}        from './portConfig.js'
import {buildConfig}      from './strips.js'
import {stripsFor}        from './grow.js'


const FACES = {}
for (const path in FILES)
  FACES[path.split('/').pop().replace(/\.json$/, '')] = FILES[path]


export const faceFile = type => FACES[type]

// Every class a file designs, which is what the editor asks to know whether it
// would be writing a new one or replacing one
export const designed = () => Object.keys(FACES)


// What is on disk, changed while the app is running: the editor writes a file
// and takes one away (see tools/FaceServer.js), and this is the same change to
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
const copy = o => JSON.parse(JSON.stringify(o))


// Which of a strip's names carry its index.  A strip's PORTS are named per
// strip -- lane 3's is `out3` -- but a view repeated down a stack shares one
// name, and which is which the class has already settled by declaring them (see
// docs, The Face).  So a template names the family and this finds what exists,
// rather than saying it twice and letting the two drift.
const SIDES = {input: 'inputs', output: 'outputs', state: 'state'}


// Every geometry key the template steps, moved `i` strips along.  Only a key
// the element actually carries: stepping one it never set would place it at an
// offset from nothing.
const stepped = (el, step, i) => {
  const out = {...el}

  for (const [key, by] of Object.entries(step))
    if (typeof out[key] == 'number') out[key] += i * by

  return out
}


// Strip `i`'s copy of a template element: the geometry stepped, the names
// carrying the index where the schema has one, and `grow` tagging which strip
// it belongs to -- which is what the face, the inspector and strips.js all read
// a strip by.
//
// `spareUI` and `soloUI` step with it: they are the same element in another
// place, so an offset that applies to one applies to them (see grow.js).
function stripEl(config, el, i) {
  const {step = {}, ...base} = el
  const out = stepped(base, step, i)

  out.grow = i

  for (const key of ['spareUI', 'soloUI'])
    if (out[key]) out[key] = stepped(out[key], step, i)

  for (const [side, map] of Object.entries(SIDES))
    if (out[side] != undefined && config[map]?.[out[side] + i] != undefined)
      out[side] = out[side] + i

  // Which entry of its list this one shows, for an element that draws `data`
  if (out.data != undefined) out.index = i

  return out
}


// The face for `type`, onto `config`.  The size comes with it: a face is laid
// out at a size, and one designed at 4x2 says nothing about the same elements
// in a 3x2 box.  A grown component still decides its own grown axis from the
// strip count, which happens after this (see grow.js, growSize).
export function buildFace(type, config) {
  const klass = ComponentRegistry[type]
  const face  = FACES[type]

  if (face) {
    if (face.width)  config.width  = face.width
    if (face.height) config.height = face.height

    // How far it may be dragged, which belongs with the size it was laid out
    // at.  Written even when there is none -- as null -- so a face that gave
    // its resize range up does not get the class's back (see App.saveClassFace).
    if ('resize' in face) config.resize = copy(face.resize) ?? undefined

    config.ui = copy(face.ui ?? [])

  } else {
    config.ui = copy(klass?.config.ui ?? [])

    // A grown component's face IS its strips, laid out below; there is nothing
    // for autoFace to make up
    if (!config.ui.length && !config.grow) config.ui = autoFace(config)
  }

  // ...and the strips over it.  A designed template is DATA, which is all a
  // file can hold; a class may compute a strip's elements from the index
  // instead, which is what the ones that do not repeat linearly need.
  if (config.grow)
    for (let i = 0; i < stripsFor(config); i++)
      for (const el of face?.strip ?? klass?.stripFace?.(i) ?? [])
        config.ui.push(face?.strip ? stripEl(config, el, i) : {...el, grow: i})

  facePorts(config)

  return config.ui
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

  for (const inner of Object.values(config.data?.graph?.components ?? {}))
    buildFaces(inner)
}


// A component's config as the UI wants it: the schema, and a face over it.
// Everything on this thread that builds one from a class comes through here --
// the palette, a media drop, the face editor -- so there is one answer to what
// a component looks like and it is never the worker's.
export function configFor(type, data) {
  const config = buildConfig(type, data)
  buildFace(type, config)

  return config
}
