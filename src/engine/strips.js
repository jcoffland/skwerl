import ComponentRegistry from './ComponentRegistry.js'
import {normalizeConfig, isFamily, stripName, baseName, OWNED}
  from './portConfig.js'
import Patch              from './Patch.js'
import {elAllRefs}        from './Compound.js'
import {growCount, stripsFor} from './grow.js'

// Strips that are CREATED on demand.
//
// `grow` (see grow.js) decides how much of a face shows; this decides how much
// of it exists.  The ports and the config.data entries a strip owns are added
// when it is and removed with it -- so a component with one lane costs one
// lane: one set of buffers in the worker and one lane's worth of a saved
// project.  A component that declares every strip up front costs all of them,
// for ever, however few are used.
//
// A class opts in by naming a port with a `#`:
//
//   inputs: {'audio#': {type: 'audio'}}
//
// `#` is the strip index, so that one declaration is `audio0`, `audio1`, ... up
// to the count.  Its face elements say the same thing the same way (see
// faces.js), and `static get stripLists` names the config.data arrays holding
// one entry per strip.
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
// '*' segment stands for each entry of the array before it: a strip whose
// entry lives in every one of a list of banks has one per bank, not one.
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


const SIDES = ['inputs', 'outputs', 'state']


// Whether this class has strips at all
export const hasStrips = klass =>
  SIDES.some(side => Object.keys(klass?.config?.[side] ?? {}).some(isFamily))


// The names strip `i` owns on one side, in the order the class declares them
export const stripNames = (klass, side, i) =>
  Object.keys(klass?.config?.[side] ?? {}).filter(isFamily)
    .map(name => stripName(name, i))


// What each strip is NAMED by, in the order the strips are held.
//
// For every component that has ever had strips the key IS the row: strip 2 is
// called `out2` and moving it renames it, which is what `stripWire` exists to
// carry the connections through.  That is the default and stays the default.
//
// A class may say otherwise.  `Lanes` names a lane by a SLOT it keeps for life,
// so reordering lanes changes which row each is drawn on and renames nothing --
// the ports go with the lane for free, and no connection is touched (see
// docs/Lanes.md, audio/Lanes.js).  The list is in ROW order either way, so it
// answers both questions at once: how many strips there are, and what the one
// at each row is called.
export const stripKeys = (klass, config) =>
  klass?.stripKeys?.(config) ??
    Array.from({length: stripsFor(config)}, (_, i) => i)




// The ports the strips in `keys` own, onto `config` itself.  Built from the
// class rather than from the config being worked on, so applying this twice is
// applying it once.
//
// A name the class ALSO declares literally is an override of that one strip,
// not a port of its own: an InputSelect's `in0` carries the bypass into the
// output and the rest of `in#` does not.  It is merged into the strip it names
// and never emitted twice.
//
// Ports only.  What a strip LOOKS like is laid out on the main thread from the
// same `#` (see faces.js, buildFace).
export function applyStrips(klass, config, keys) {
  const base = klass.config

  for (const side of SIDES) {
    const from     = base[side] ?? {}
    const families = Object.keys(from).filter(isFamily)
    const over     = new Set()
    const out      = {}

    for (const name of families)
      for (const k of keys)
        if (stripName(name, k) in from) over.add(stripName(name, k))

    // What the class is without any strips, in the order it declares it
    for (const [name, cfg] of Object.entries(from))
      if (!isFamily(name) && !over.has(name)) out[name] = cfg

    // ...and then the strips, a whole one at a time: lane 1's ports follow
    // lane 0's, which is the order they are drawn and addressed in
    for (const k of keys)
      for (const name of families) {
        const at = stripName(name, k)
        out[at] = {...from[name], ...from[at], base: baseName(name)}
      }

    config[side] = out
  }
}


// A component's SCHEMA as it is built from a project: the class's own ports,
// the strips its `data` asks for, and every one of them normalized (see
// portConfig.js).  One builder for both sides -- the worker runs it on the
// component it is about to run, and stripEdit on the one an added lane would
// make -- so a lane added now and the same lane loaded tomorrow are the same
// lane.
//
// No face: `ui` is dropped rather than left half-built, so a config from here
// is unambiguously the schema and whoever wants a face asks for one (see
// faces.js, configFor).
export function buildConfig(type, data) {
  const klass  = ComponentRegistry[type]
  const config = klass.config
  config.type  = type

  if (data != undefined) config.data = data

  if (hasStrips(klass)) applyStrips(klass, config, stripKeys(klass, config))

  // The layout the class declares goes no further than this.  `face` is where a
  // class keeps it and `ui` is what a face was expanded to; a config from here
  // is unambiguously the schema, and whoever wants a face asks for one (see
  // faces.js, configFor).
  delete config.face
  delete config.ui

  return normalizeConfig(config)
}


// The `data` ops for a splice of the strips: `remove` of them at `at` replaced
// by `insert` new ones.  The count, and the same splice of each list the class
// declares, as `del`s and `ins`es at `at`.  A list may be SHORTER than the
// count (a lane nobody has named has no label), and what it lacks is blank: a
// splice at or past its end moves nothing but blanks, so it is left alone.
//
// The lists are only touched when something ABOVE the splice has to move.  A
// strip appended, or trimmed off the end, leaves them exactly as they are --
// which is what makes unwiring the top strip of an Automation and wiring it
// again non-destructive: its curve was never taken out of the list, only the
// count came down past it.
//
// Null when the count cannot move: a component at its maximum, or the last
// strip there is.
//
// `fill`, where given, is what the new strips hold, for a class that keeps a
// strip as one thing (Lanes); a copy then lands as one edit, instead of a blank
// strip that flashes empty until the second edit fills it.
export function stripData(klass, config, at, remove = 0, insert = 0, fill) {
  // A class may own this outright.  The count field and the per-strip lists
  // below describe a component whose strips ARE their positions; `Lanes` keeps
  // its lanes by slot and its order in a list of its own, so the splice it
  // wants is not a splice of either (see audio/Lanes.js, docs/Lanes.md).
  //
  // Whatever comes back is `data` ops and nothing else, `patch` and the
  // `inverse` that undoes it from `config` as it stands -- `stripEdit` works
  // out the ports from the data by rebuilding the config, so a class that says
  // how its data moves has said the whole of it.
  if (klass?.stripData) return klass.stripData(config, at, remove, insert, fill)

  const g    = config.grow
  const have = growCount(config)

  remove = Math.max(0, Math.min(remove, have - 1))
  insert = Math.max(0, Math.min(insert, g.max - have + remove))

  const n = have - remove + insert
  if (n == have) return null

  const path  = ['data', g.count]
  const patch = [], inverse = []
  const add   = (op, inv) => {patch.push(op); inverse.unshift(inv)}
  const shift = at < have - remove

  add(['set', path, n], ['set', path, config.data?.[g.count]])

  for (const list of klass.stripLists ?? [])
    for (const found of lists(config.data, list.at)) {
      const was = found.at[found.key] ?? []
      const len = was.length
      const del = (i, from = i) => add(['del', [...found.path, i]],
        ['ins', [...found.path, i], copy(was[from])])

      if (shift && at < len) {
        for (let i = 0; i < Math.min(remove, len - at); i++) del(at, at + i)
        for (let i = 0; i < insert; i++)
          add(['ins', [...found.path, at], list.blank()],
            ['del', [...found.path, at]])
      }

      // ...unless the strips are held by their wires alone, whose names go
      // with them (see grow.js, `hold`)
      if (!shift && n < have && g.hold == 'wires')
        for (let i = len - 1; n <= i; i--) del(i)
    }

  return {n, at, remove, insert, shift, patch, inverse}
}


// What an instance owns of a port: port knowledge, and it lives with the rest
// of it (see portConfig.js).  Re-exported because a strip splice is what most
// of what reads it is doing.
export {OWNED}

const inputsOf = (klass, i) => stripNames(klass, 'inputs', i)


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
  // ...unless the class names its strips by KEY, which is a name kept for
  // life: the strips going take their own ports' wires with them and nothing
  // else moves.  Walked by position, deleting a lane dropped the wires of
  // whichever lane had that NUMBER and slid the rest onto their neighbours'
  // ports -- one of which no longer existed, which is the console full of
  // errors (Joseph, 2026-09-23).
  if (klass?.stripKeys) {
    const gone = new Set(stripKeys(klass, config).slice(at, at + remove)
      .flatMap(k => SIDES.flatMap(side => stripNames(klass, side, k))))

    return port => gone.has(port) ? null : port
  }

  const moved = new Map()
  const gone  = new Set()

  for (let i = at; i < at + remove; i++)
    for (const side of ['inputs', 'outputs'])
      for (const name of stripNames(klass, side, i)) gone.add(name)

  for (let i = at + remove; i < growCount(config); i++)
    for (const side of ['inputs', 'outputs']) {
      const names = stripNames(klass, side, i - remove)
      stripNames(klass, side, i).forEach((name, k) => moved.set(name, names[k]))
    }

  return port => gone.has(port) ? null : moved.get(port) ?? port
}


// --- What holds a strip -----------------------------------------------------
//
// A strip exists while something REFERS to it, and there are three kinds of
// reference.  Any one of them holds it:
//
//  - a WIRE on one of its ports, either end
//  - a compound's FACE naming one.  A hoisted lane has no internal wire at all,
//    so without this every compound holding a strip component would collapse
//    the moment it was opened (see Compound.elAllRefs).
//  - DATA it holds: a `stripLists` entry that differs from `blank()`
//  - a VALUE the user set on one of its ports -- a fader moved, a depth, a MIDI
//    mapping.  A channel someone has set up is a channel in use.
//
// So the count FOLLOWS the references instead of watermarking them.  Unwiring
// the top output of a switch takes it away again; a curve dropped into a lane
// keeps that lane, because the curve is itself a reference.  Nothing has to be
// corrected afterwards, because nothing drifts: the same walk answers on load,
// after an edit, and after an undo.
//
// `hold: 'wires'` narrows that to the wires and the face: what a strip holds
// or was set to is not a reference, and goes with it (see grow.js).
//
// `explicit` components are exempt.  Their count is a decision rather than a
// consequence -- a Beat Seq lane is added by asking -- so nothing here moves it.


// Every port something in `graph` names, by component id.  `faceUI` is the face
// of the compound these are the internals OF, where they are some compound's.
export function heldPorts(graph, faceUI) {
  const held = new Map()

  const add = (id, port) => {
    if (id == undefined || port == undefined) return
    if (!held.has(id)) held.set(id, new Set())
    held.get(id).add(port)
  }

  for (const con of graph?.connections ?? []) {
    add(con.srcID, con.srcPort)
    add(con.dstID, con.dstPort)
  }

  for (const el of faceUI ?? [])
    for (const ref of elAllRefs(el)) add(ref.id, ref.port)

  return held
}


// The highest strip `comp` holds data for, or -1 for none.  A hole is blank: an
// array shorter than the count, or an entry never written, is a strip holding
// nothing (see stripData, which never pads one).
function dataTop(klass, comp) {
  let top = -1

  for (const list of klass.stripLists ?? []) {
    const blank = JSON.stringify(list.blank())

    for (const found of lists(comp.data, list.at)) {
      const arr = found.at[found.key]
      if (!Array.isArray(arr)) continue

      for (let i = arr.length - 1; top < i; i--) {
        if (arr[i] === undefined || JSON.stringify(arr[i]) == blank) continue
        top = i
        break
      }
    }
  }

  return top
}


// The highest strip carrying something the USER set on one of its ports, or -1.
// A channel whose fader has been moved is a channel in use, wire or no wire: a
// value is as much a reference as a curve dropped on a lane is.  Without this a
// Mix Pan loaded with two of its four inputs wired would collapse to two and
// take the other two's gain and pan with it (see stripEdit, which drops the
// values of a strip that goes).
//
// What a port arrives with is not the user's: a value equal to the default, no
// depth and no mapping is a port nobody has touched.
function valueTop(comp, at) {
  let top = -1

  for (const [port, cfg] of Object.entries(comp.inputs ?? {})) {
    const set = (cfg.value != undefined && cfg.value !== cfg.default) ||
      cfg.mod || cfg.midi != undefined

    if (set) top = Math.max(top, at.get(port) ?? -1)
  }

  return top
}


// Which strip each port name belongs to, over the strips that exist.  Any port
// of a strip holds it, not just the one wiring reaches for: a Console channel
// whose fader is driven is a channel in use.
function portStrips(klass, n) {
  const at = new Map()

  for (let i = 0; i < n; i++)
    for (const side of ['inputs', 'outputs'])
      for (const name of stripNames(klass, side, i)) at.set(name, i)

  return at
}


// The count `comp`'s references imply: one past the highest strip anything
// names, held between 1 and `grow.max`.  0 where there is nothing to say --
// a component that does not grow, or one whose strips are its own to count.
export function stripsNeeded(comp, held) {
  const klass = comp && ComponentRegistry[comp.type]
  const g     = comp?.grow

  if (!hasStrips(klass) || !g || g.explicit) return 0

  const at = portStrips(klass, stripsFor(comp))
  let top  = g.hold == 'wires' ? -1 :
    Math.max(dataTop(klass, comp), valueTop(comp, at))

  for (const port of held ?? []) top = Math.max(top, at.get(port) ?? -1)

  return Math.max(1, Math.min(g.max, top + 1))
}


// The graph as an edit still in flight will leave it.  The UI settles from
// this rather than from what it holds, because it holds the state BEFORE the
// edit: a command is applied by the worker and echoed back, so the connection
// list catches up a tick later (see Grid.settle).
//
// `pending` is the changes in order, each one of `{add}`, `{del}` or `{gone}`
// -- a whole component, whose wires go with it.
export function pendingGraph(graph, pending) {
  const comps = {...(graph?.components ?? {})}
  let cons    = graph?.connections ?? []

  const on = (con, id) => con.srcID == id || con.dstID == id
  const eq = (a, b) => a.srcID == b.srcID && a.srcPort == b.srcPort &&
    a.dstID == b.dstID && a.dstPort == b.dstPort

  for (const change of pending ?? []) {
    if (change.add) cons = [...cons, change.add]
    if (change.del) cons = cons.filter(c => !eq(c, change.del))

    if (change.gone) {
      delete comps[change.gone]
      cons = cons.filter(c => !on(c, change.gone))
    }
  }

  return {components: comps, connections: cons}
}


// Every growing component in `graph` whose count disagrees with its references,
// as [{id, n}].  One walk, so a settle costs one pass over the wires however
// many components are on the grid.
export function settleStrips(graph, faceUI) {
  const held = heldPorts(graph, faceUI)
  const out  = []

  for (const [id, comp] of Object.entries(graph?.components ?? {})) {
    const n = stripsNeeded(comp, held.get(id))
    if (n && n != growCount(comp)) out.push({id, n})
  }

  return out
}


// The edit that takes the count to `n`, adding at the end or trimming from it.
// What the references ask for on a component that reveals its strips (see
// Grid.settle), and what a media drop past the last one asks for on any of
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
export function stripEdit(comp, at, remove = 0, insert = 0, fill) {
  const klass = comp && ComponentRegistry[comp.type]
  if (!hasStrips(klass)) return null

  const ops = stripData(klass, comp, at, remove, insert, fill)
  if (!ops) return null

  // Undone last first -- a port's values before the port -- but the ports go
  // back in the order they are declared in, which is the order they were in
  const patch = [...ops.patch], inverse = [], ports = []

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
  //
  // For a class that names its strips by KEY it is which keys came and went,
  // not how many: a lane deleted out of the middle takes ITS ports, and the
  // count-based walk took the top one's -- a lane that was still there lost
  // its outputs, and the deleted one's were left behind (Joseph, 2026-09-23).
  const port = (del, side, name) => {
    const path = [side, name]
    patch.push(del ? ['del', path] : ['set', path, next[side][name]])
    ports.push(del ? ['set', path, copy(comp[side]?.[name])] : ['del', path])
  }

  if (klass.stripKeys) {
    const was = stripKeys(klass, comp)
    const now = stripKeys(klass, {grow: comp.grow, data: held.data})

    for (const [keys, other, del] of [[was, now, true], [now, was, false]])
      for (const k of keys)
        if (!other.includes(k))
          for (const side of SIDES)
            for (const name of stripNames(klass, side, k)) port(del, side, name)
  } else {
    const was = stripsFor(comp)
    const now = stripsFor({grow: comp.grow, data: held.data})

    for (let i = Math.min(was, now); i < Math.max(was, now); i++)
      for (const side of SIDES)
        for (const name of stripNames(klass, side, i)) port(now < was, side, name)
  }

  // Strip j's values taken from strip s, or its defaults where s is -1
  const values = (j, s) => {
    const src = s < 0 ? null : inputsOf(klass, s)

    inputsOf(klass, j).forEach((name, k) => {
      const was  = comp.inputs?.[name]
      const take = src ? comp.inputs?.[src[k]] : next.inputs[name]

      const op = (v, key) => v?.[key] === undefined
        ? ['del', ['inputs', name, key]]
        : ['set', ['inputs', name, key], copy(v[key])]

      for (const key of OWNED) {
        if (was?.[key] === take?.[key]) continue
        patch.push(op(take, key))
        inverse.push(op(was, key))
      }
    })
  }

  // ...and the values the strips that moved carry with them
  const from = sourceOf(ops)

  for (let j = 0; ops.shift && j < ops.n; j++) {
    const s = from(j)
    if (s != j) values(j, s)      // or stayed where it was, values and all
  }

  // A strip held by its wires alone leaves nothing behind: the one that is now
  // the spare comes back as new (see grow.js, `hold`)
  if (comp.grow.hold == 'wires' && ops.n < growCount(comp)) values(ops.n, -1)

  // The face is not in here.  It is a function of the count, which this patch
  // carries, so the UI lays it out again once the patch has landed -- on either
  // side of an undo, and without a stale layout riding the history (see
  // CompGraphHistory.onEdit).
  return {patch, inverse: [...inverse, ...ports, ...ops.inverse], n: ops.n}
}
