// A component's face, where it is DESIGNED instead of declared.
//
// `src/faces/<Class>.json` holds what the face editor wrote for that class: its
// elements, and the size they were laid out in.  The file wins over the `ui` the
// class declares, so a layout is changed by dragging it rather than by editing
// the component -- which is the whole reason these are files and not more code
// (see components/FaceEditor.vue).
//
// A class still declares what it IS: its ports, its state, its `controls`, and
// its strips.  A strip's elements are COMPUTED from the strip index, so they
// stay in the class; a file designs the base face those are laid over (see
// strips.js, applyStrips).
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

import FILES       from './faceFiles.js'
import {autoFace}  from './autoFace.js'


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

export const allFaces = () => ({...FACES})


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


// The base face for `type`, onto `config`.  The size comes with it: a face is
// laid out at a size, and one designed at 4x2 says nothing about the same
// elements in a 3x2 box.  A grown component still decides its own grown axis
// from the strip count, which happens after this (see grow.js, growSize).
export function applyFace(type, config) {
  const face = FACES[type]

  if (face) {
    if (face.width)  config.width  = face.width
    if (face.height) config.height = face.height

    // How far it may be dragged, which belongs with the size it was laid out
    // at.  Written even when there is none -- as null -- so a face that gave
    // its resize range up does not get the class's back (see App.saveClassFace).
    if ('resize' in face) config.resize = copy(face.resize) ?? undefined

    config.ui = copy(face.ui ?? [])

  // A grown component's face IS its strips, and they are laid out from the
  // strip index by the class (see strips.js).  Nothing to make up for it.
  } else if (!config.ui?.length && !config.grow) config.ui = autoFace(config)

  return config.ui ??= []
}
