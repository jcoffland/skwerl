// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a component sits on the grid and how big it is.
//
// One key on the config -- `comp.layout` -- rather than four fields folded in
// beside the ports.  The front end owns all of it: it is written by a drag, a
// resize and the face a component is built with, and read by nothing that makes
// a sound.  Keeping it apart from the schema is what lets it be taken out of
// what crosses to the audio thread in one move (see faces.schemaOnly), and it
// is what stopped the schema layer from having to answer a question it cannot:
// how big is this, when it has never seen a face (see portConfig.normalizeConfig).
//
// It rides along on the component and not in a table of its own, because the
// front end edits the two together -- a paste, an ungroup and a compound's
// subgraph all move components and their boxes as one thing.
//
// `width`/`height` and not `w`/`h`: those already mean a face ELEMENT's box, in
// cells, and the two are read side by side all over the editor (see
// ui/faceLayout.js).

// The box, always an object.  A config that has never been laid out has none --
// a schema straight from `buildConfig`, or one the audio thread echoed back --
// and every reader would otherwise have to say so itself.
export const layoutOf = comp => comp?.layout ?? EMPTY

const EMPTY = Object.freeze({})


// ...and the box to WRITE to, made where it is missing.  Whoever positions or
// sizes a component goes through here, so there is one place a layout comes
// into being.
export const layoutFor = comp => comp.layout ??= {}


// A copy, for a component being duplicated -- a paste, an undo entry, a library
// instance.  Shallow is the whole of it: four numbers.
export const copyLayout = comp => ({...layoutOf(comp)})


// Pixels per cell.  Face elements may be positioned in px, which UIView does
// NOT scale by the grid size, so every view of a component must render at this
// size and scale the result -- rendering at another gridSize puts the face
// elements and the body at different scales.
export const GRID_SIZE = 85


// Pixels per grid cell inside a component's UI box: its grid footprint less the
// chrome (header and padding).  Face elements in grid units are laid out
// against this, so converting them to px uses the same numbers.
export const CHROME = {w: 28, h: 23}

export const cellW = (width, gridSize = GRID_SIZE) =>
  (width * gridSize - CHROME.w) / width
export const cellH = (height, gridSize = GRID_SIZE) =>
  (height * gridSize - CHROME.h) / height

export const uiCell = (comp, gridSize = GRID_SIZE) => ({
  w: cellW(layoutOf(comp).width,  gridSize),
  h: cellH(layoutOf(comp).height, gridSize),
})


// Move: a delta in cells, applied to wherever it sits now.  An unplaced
// component is at the origin, which is what a fresh one is until it is dropped.
export function moveTo(comp, x, y) {
  const at = layoutFor(comp)
  at.x = x
  at.y = y
  return at
}


export function sizeTo(comp, width, height) {
  const at = layoutFor(comp)
  at.width  = width
  at.height = height
  return at
}


// A component AS IF it had been moved: the preview a drag draws, where nothing
// in the graph has moved yet (see Grid.components, makeRoom).  A copy, because
// that is what a computed hands the renderer -- the graph itself is untouched
// until the drop is taken.
//
// `at` is a POSITION, `{x, y}`, which is what a push answers with.  Merged into
// the box and not onto the component: spread over the top -- which is what this
// was before the box had a key of its own -- it wrote an `x` nothing reads, so
// every pushed component drew where it already was and a drop looked like it
// pushed nothing.
export const movedTo = (comp, at) =>
  ({...comp, layout: {...layoutOf(comp), ...at}})


// ...over a whole map of them, which is what a preview applies at once
export function previewMoves(comps, moves) {
  if (!moves || !Object.keys(moves).length) return comps

  const out = {...comps}
  for (const [id, at] of Object.entries(moves))
    if (out[id]) out[id] = movedTo(out[id], at)

  return out
}


// ---- across the round trip ------------------------------------------------
//
// The UI reads its own graph back out of the audio thread's: a command is sent,
// applied there and echoed, and the echo is what the UI adopts (see
// App.onEngineCommand).  Layout does not cross -- that is the whole point of
// keeping it apart -- so the config that comes back has none, and the side that
// sent it hands it back to itself.
//
// By PATH, because a compound rides up as one enriched add-comp with its
// internals nested inside it, and each of those has a box of its own.

// Every box a config carries, keyed by the path its component answers to
export function layoutTree(config, path = '', out = {}) {
  if (config?.layout) out[path] = config.layout

  for (const [id, c] of Object.entries(config?.data?.graph?.components ?? {}))
    layoutTree(c, path ? `${path}/${id}` : id, out)

  return out
}


// ...and back on, onto whatever came home in its place.  The same objects, so
// what a control already holds a reference to goes on being what it holds.
export function applyLayout(config, tree, path = '') {
  if (!config || !tree) return config

  const at = tree[path]
  if (at) config.layout = at

  for (const [id, c] of Object.entries(config.data?.graph?.components ?? {}))
    applyLayout(c, tree, path ? `${path}/${id}` : id)

  return config
}


// ---- a tripwire for the old API -------------------------------------------
//
// The box moved out of the config's top level and into `layout`, and the
// failure mode of a reader that was missed is SILENT here and loud on screen:
// `comp.width` is undefined, undefined arithmetic is NaN, and `<rect
// width="NaN">` takes the grid with it.  Two of those got through a static
// sweep -- one was a destructure (`const {x, y} = comps[id]`), one merged a
// `{x, y}` over a whole component -- and neither is greppable in general.
//
// So in DEV every component gets a getter for each of the four names that says
// where it was read from.  Non-enumerable, so nothing that copies or
// serializes a config sees it: `JSON.stringify`, `structuredClone` and
// `Object.assign` all take own ENUMERABLE properties, and Vue's reactivity
// leaves an accessor alone.
//
// Delete this function and its two calls to be rid of it.
const warned = new Set()

export function guardLayout(comp) {
  if (!import.meta.env?.DEV || !comp || typeof comp != 'object') return comp

  for (const key of ['x', 'y', 'width', 'height']) {
    // One that still HAS the field has not been through the upgrade, and
    // taking its value away would be the bug rather than the warning
    if (key in comp) continue

    Object.defineProperty(comp, key, {
      configurable: true, enumerable: false,
      get() {
        const at = new Error().stack?.split('\n')[2]?.trim() ?? '?'
        const id = `${key} ${at}`

        if (!warned.has(id)) {
          warned.add(id)
          console.warn(`layout: read of comp.${key} -- the box is ` +
            `comp.layout now (see engine/layout.js)\n  at ${at}`)
        }

        return undefined
      },

      // A write is the same mistake and has to leave the value where it was
      // put, or whatever wrote it goes on to read back nothing
      set(v) {
        console.warn(`layout: write of comp.${key} = ${v} -- use moveTo/sizeTo`)
        Object.defineProperty(comp, key,
          {value: v, writable: true, configurable: true, enumerable: true})
      },
    })
  }

  return comp
}
