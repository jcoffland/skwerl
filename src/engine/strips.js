import ComponentRegistry from './ComponentRegistry.js'
import {normalizeConfig}  from './portConfig.js'
import Patch              from './Patch.js'
import {applyFace}        from './faces.js'
import {growCount, stripsFor} from './grow.js'

// Strips that are CREATED on demand.
//
// `grow` (see grow.js) decides how much of a face shows; this decides how much
// of it exists.  The ports, the face elements and the config.data entries a
// strip owns are added when it is and removed with it -- so a component with
// one lane costs one lane: one set of buffers in the worker, one set of
// elements in the UI, and one lane's worth of a saved project.  A component
// that declares every strip up front costs all of them, for ever, however few
// are used.
//
// A class opts in with two statics:
//
//   static strip(i)        the ports and face elements strip i owns
//   static get stripLists  the config.data arrays holding one entry per strip
//
// Which way it GROWS is a separate question (see grow.js).  A component that
// reveals strips as they are wired holds one more than it counts, so the spare
// has a port to be reached by; one that declares `explicit` holds exactly what
// it counts, and is grown by asking -- `Grid.insStrip`, `delStrip`, `setStrips`
// -- since a port that does not exist cannot be reached for.  `stripsFor` is
// that difference and the only place it lives.
//
// The COUNT is the truth, and both sides build the same port set from it: the
// worker from the `data` a project arrives with (buildConfig, below), the UI
// from the patch that changes it (stripEdit, below).  Which is what lets a
// strip added or deleted be an ordinary `edit` -- one undo step, applied on
// either side by Patch alone, with the connections it disturbs moved in the
// same block.

// Every array a path names, as {path, at, key} -- `at[key]` is the array.  A
// '*' segment stands for each entry of the array before it: one lane's seq
// lives in every bank, so a lane's entry is one per bank rather than one.
function lists(data, path, out = [], base = ['data']) {
  const walk = (at, i, prefix) => {
    if (!at) return
    const key = path[i]

    if (i == path.length - 1)
      return out.push({path: [...prefix, key], at, key})

    if (path[i + 1] == '*')
      return (at[key] ?? []).forEach((item, n) =>
        walk(item, i + 2, [...prefix, key, n]))

    walk(at[key], i + 1, [...prefix, key])
  }

  walk(data, 0, base)

  return out
}


const copy = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))


// The ports and elements strips 0..n-1 own, onto `config` itself.  The base --
// what the class declares without any strips -- comes from the class rather
// than from the config being worked on, so applying this twice is applying it
// once.
export function applyStrips(klass, config, n) {
  const base = klass.config

  config.inputs  = {...base.inputs}
  config.outputs = {...base.outputs}
  config.state   = {...base.state}
  config.ui      = [...(base.ui ?? [])]

  // ...and then the file that designs it, if there is one: the base comes from
  // the class, which would otherwise put the class's own face back over the
  // file's every time a strip is added (see faces.js)
  applyFace(config.type, config)

  for (let i = 0; i < n; i++) {
    const strip = klass.strip(i)

    Object.assign(config.inputs,  strip.inputs)
    Object.assign(config.outputs, strip.outputs)
    Object.assign(config.state,   strip.state)

    // Tagged with the strip it belongs to, as a revealed one's elements are:
    // that is what the face, the inspector and this file all read a strip by
    for (const el of strip.ui ?? []) config.ui.push({...el, grow: i})
  }
}


// A component's config as it is built from a project: the class's own, the
// strips its `data` asks for, and every port normalized (see portConfig.js).
// One builder for both sides -- the worker runs it on the component it is about
// to run, and stripEdit on the one an added lane would make -- so a lane added
// now and the same lane loaded tomorrow are the same lane.
export function buildConfig(type, data) {
  const klass  = ComponentRegistry[type]
  const config = klass.config
  config.type  = type

  if (data != undefined) config.data = data

  if (klass.strip) applyStrips(klass, config, stripsFor(config))
  else applyFace(type, config)

  return normalizeConfig(config)
}


// The `data` ops for a splice of the strips: `remove` of them at `at` replaced
// by `insert` new ones.  The count, and one whole-array `set` per list the
// class declares -- whole arrays rather than splices because an array may be
// SHORTER than the count (a lane nobody has named has no label) and splicing
// into a short array lands the entry at the wrong index.  Padding to the count
// first is what makes the position mean what it says.
//
// The lists are only touched when something ABOVE the splice has to move.  A
// strip appended, or trimmed off the end, leaves them exactly as they are --
// which is what makes unwiring the top strip of an Automation and wiring it
// again non-destructive: its curve was never taken out of the list, only the
// count came down past it.
//
// Null when the count cannot move: a component at its maximum, or the last
// strip there is.
export function stripData(klass, config, at, remove = 0, insert = 0) {
  const g    = config.grow
  const have = growCount(config)

  remove = Math.max(0, Math.min(remove, have - 1))
  insert = Math.max(0, Math.min(insert, g.max - have + remove))

  const n = have - remove + insert
  if (n == have) return null

  const path    = ['data', g.count]
  const patch   = [['set', path, n]]
  const inverse = [['set', path, config.data?.[g.count]]]
  const shift   = at < have - remove

  if (shift)
    for (const list of klass.stripLists ?? [])
      for (const found of lists(config.data, list.at)) {
        const was  = found.at[found.key] ?? []
        const next = copy(was)

        while (next.length < have) next.push(list.blank())
        next.splice(at, remove, ...Array.from({length: insert}, list.blank))

        patch.push(['set', found.path, next])
        inverse.push(['set', found.path, copy(was)])
      }

  return {n, at, remove, insert, shift, patch, inverse}
}


// What an instance owns of a port, as opposed to what the class declares
const OWNED = ['value', 'mod', 'modMode', 'midi']

const inputsOf = (klass, i) => Object.keys(klass.strip(i).inputs ?? {})


// Where new strip j takes what it holds from, or -1 for one that is new
const sourceOf = ({at, remove, insert}) => j =>
  j < at ? j : j < at + insert ? -1 : j - insert + remove


// Where a wire on this component ends up when `remove` strips at `at` are
// deleted: nowhere for one on a strip that is going, `remove` strips down for
// one above them, and exactly where it was for a port that is not a strip's at
// all.
//
// The other half of the delete.  A strip is named by its position, so what the
// patch takes off the top the connections have to be given back that many
// strips down, or every wire above the hole ends up on the strip that took its
// name (see Grid.delStrip).
export function stripWire(klass, config, at, remove = 1) {
  const moved = new Map()
  const gone  = new Set()

  for (let i = at; i < at + remove; i++)
    for (const side of ['inputs', 'outputs'])
      for (const name of Object.keys(klass.strip(i)[side] ?? {})) gone.add(name)

  for (let i = at + remove; i < growCount(config); i++)
    for (const side of ['inputs', 'outputs']) {
      const names = Object.keys(klass.strip(i - remove)[side] ?? {})
      Object.keys(klass.strip(i)[side] ?? {})
        .forEach((name, k) => moved.set(name, names[k]))
    }

  return port => gone.has(port) ? null : moved.get(port) ?? port
}


// The edit that takes the count to `n`, adding at the end or trimming from it.
// What the wiring asks for on a component that reveals its strips (see
// Grid.resize), and what a media drop past the last one asks for on any of
// them: nothing above the change, so nothing in `data` moves.
export const stripsTo = (comp, n) => {
  const have = growCount(comp)

  return n < have ? stripEdit(comp, n, have - n)
    : stripEdit(comp, have, 0, n - have)
}


// The edit that splices the strips: `remove` of them at `at` replaced by
// `insert` new ones.  One patch -- the data, the ports and the face -- however
// the component grows.
//
// A strip is named by its POSITION -- lane 3's ports are `gate3`/`vel3` -- so
// deleting lane 1 of 5 is not "remove lane 1's ports".  It is the data and the
// values coming down a place and the TOP strip's ports going, which leaves
// every surviving port with the name it had.  That matters: a port's name is
// its message index, and its message index is what every view has already
// subscribed on.  Rebuilding the port set wholesale would hand the same ports
// back as new objects with no index at all, and every meter, plot and readout
// on the component would go quiet.
//
// The connections are the caller's (see stripWire and Grid.delStrip).  Null
// when the count cannot move -- a component at its maximum, or the last strip
// there is.
export function stripEdit(comp, at, remove = 0, insert = 0) {
  const klass = comp && ComponentRegistry[comp.type]
  if (!klass?.strip) return null

  const ops = stripData(klass, comp, at, remove, insert)
  if (!ops) return null

  const patch   = [...ops.patch]
  const inverse = [...ops.inverse]

  // What the component would be with that data, built exactly as a freshly
  // loaded one is -- so a port added here is normalized the way the same port
  // is when a project brings it in, and the two can never drift apart
  const held = {data: copy(comp.data)}
  Patch.apply(held, ops.patch)
  const next = buildConfig(comp.type, held.data)

  // The strips at the top that come and go.  Which they are is decided by how
  // many the component HOLDS, not by how many it counts: one that reveals them
  // holds a spare as well, so growing it builds the strip past the new count
  // and shrinking it drops the one past the old (see grow.js, stripsFor).
  const was = stripsFor(comp)
  const now = stripsFor({grow: comp.grow, data: held.data})

  for (let i = Math.min(was, now); i < Math.max(was, now); i++) {
    const strip = klass.strip(i)
    const del   = now < was

    for (const side of ['inputs', 'outputs', 'state'])
      for (const name of Object.keys(strip[side] ?? {})) {
        patch.push(del ? ['del', [side, name]]
          : ['set', [side, name], next[side][name]])
        inverse.push(del ? ['set', [side, name], copy(comp[side]?.[name])]
          : ['del', [side, name]])
      }
  }

  // ...and the values the strips that moved carry with them
  const from = sourceOf(ops)

  for (let j = 0; ops.shift && j < ops.n; j++) {
    const s = from(j)
    if (s == j) continue      // stayed where it was, values and all

    const to  = inputsOf(klass, j)
    const src = s < 0 ? null : inputsOf(klass, s)

    to.forEach((name, k) => {
      const was  = comp.inputs?.[name]
      const take = src ? comp.inputs?.[src[k]] : next.inputs[name]

      for (const key of OWNED) {
        if (was?.[key] === take?.[key]) continue
        patch.push(['set', ['inputs', name, key], copy(take?.[key])])
        inverse.push(['set', ['inputs', name, key], copy(was?.[key])])
      }
    })
  }

  // The face, whole.  An element holds nothing of its own -- no value, no
  // index -- so there is nothing in one to preserve.
  patch.push(['set', ['ui'], next.ui])
  inverse.push(['set', ['ui'], copy(comp.ui)])

  return {patch, inverse, n: ops.n}
}
