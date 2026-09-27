import ComponentRegistry from './ComponentRegistry.js'
import {layoutOf, layoutFor, moveTo} from './layout.js'
import Patch             from './Patch.js'
import {portSpec, OWNED} from './portConfig.js'


// Size of the grid canvas, in cells (GridPanZoom derives its pixel size from
// this).  A compound's internals are laid out from the canvas centre, like the
// components of a project, so its editor opens on them instead of clamping
// against a corner.
export const GRID_CELLS  = {x: 192, y: 128}
export const GRID_CENTER = {x: GRID_CELLS.x / 2, y: GRID_CELLS.y / 2}

// Pixels per cell.  Face elements may be positioned in px, which UIView does
// NOT scale by the grid size, so every view of a component must render at this
// size and scale the result -- rendering at another gridSize puts the face
// elements and the body at different scales.
export const GRID_SIZE = 85


// Pixels per grid cell inside a component's UI box: its grid footprint less the
// chrome (header and padding).  Face elements in grid units are laid out
// against this, so converting them to px uses the same numbers.
export const uiCell = (comp, gridSize = GRID_SIZE) => ({
  w: (layoutOf(comp).width  * gridSize - 28) / layoutOf(comp).width,
  h: (layoutOf(comp).height * gridSize - 23) / layoutOf(comp).height,
})


// A compound is a classless component: its external face (inputs/outputs/ui)
// and internal graph are all authored, not derived from a class.  It has no
// DSP node -- the worker flattens it into path-keyed leaves (see AudioGraph).
export function newCompound() {
  return {
    type:   'compound',
    name:   'Compound',
    cat:    'utility',
    // A compound has no class to lay a face out from, so its box is its own
    // from the start (see engine/layout.js)
    layout: {x: 0, y: 0, width: 1, height: 1},
    resize: {minX: 1, minY: 1, maxX: 16, maxY: 16},
    inputs:  {},
    outputs: {},
    ui:      [],
    data: {graph: {components: {}, connections: []}},
  }
}


const clean = o =>
  JSON.parse(JSON.stringify(o, (k, v) => k.startsWith('_') ? undefined : v))


// The inner endpoints a face element stands for.  One external input may feed
// several of them -- the same fan-out an ungrouped graph would have -- so `ref`
// is one endpoint or a list of them.  `elRef` is the primary: an output or a
// state view has exactly one, and an input takes its spec from the first.
export const elRefs = el =>
  !el?.ref ? [] : Array.isArray(el.ref) ? el.ref : [el.ref]

export const elRef = el => elRefs(el)[0]


// Every port an element binds, primary first, as {dir, name, ref}.
//
// Almost every element binds ONE, and `input`/`output` with `ref` on the
// element itself is that one -- so everything asking for "the" port goes on
// reading those and is untouched by any of this.
//
// `more` is for an element that binds SEVERAL.  An XY pad drives one port per
// axis, and each is a port of the component like any other: named, wireable,
// modulatable, with the pad ITSELF as the connection point for both (see
// UIView, which registers one per binding at an anchor per axis).  There are no
// separate dots -- a control's connection point has always been the control.
export const elBinds = el => {
  const out = []

  const add = b => {
    const dir = b?.input ? 'input' : b?.output ? 'output' : null
    if (dir) out.push({dir, name: b[dir], ref: b.ref})
  }

  add(el)
  for (const m of el?.more || []) add(m)

  return out
}


// ...and every ref reachable through one, the extra bindings included: what
// `mapped` and the media walk have to see, or an endpoint a pad drives reads as
// unexposed and gets a second element invented for it.
export const elAllRefs = el =>
  elBinds(el).flatMap(b => (Array.isArray(b.ref) ? b.ref : [b.ref])
    .filter(Boolean))


// How a ref reads and keys.  An element bound to nothing draws its component's
// whole data bag (see elData), so its ref names the component alone -- there is
// no port to qualify it with.
export const refKey = r => r.port == undefined ? r.id : `${r.id}.${r.port}`


// Which of `inputs`, `outputs` or `state` an element is named in -- and so which
// inner map its source comes from.  `elDir` reads a face element, `srcDir` the
// inner element one is being made from.
export const elDir = el => el?.input ? 'input' : el?.output ? 'output' : 'state'

export const srcDir = (ui, out) =>
  ui?.input && !out ? 'input' : ui?.output ? 'output' : 'state'


// Rename component `oldId` to `newId` (the identifier connections reference):
// re-key it and rewire its connections, as one undo block.  Caller must have
// validated that newId is free.  Returns [cmd, data] pairs to emit.
export function renameCommands(graph, oldId, newId) {
  const config = clean(graph.components[oldId])
  config.name  = newId   // display name follows the id
  const cons   = graph.connections.filter(c => c.srcID == oldId || c.dstID == oldId)

  const cmds = [['begin-block', 'rename']]
  cmds.push(['del-comp', oldId])   // before re-adding cons (see ungroup)
  cmds.push(['add-comp', {id: newId, config}])
  for (const c of cons)
    cmds.push(['add-con', {
      srcID: c.srcID == oldId ? newId : c.srcID, srcPort: c.srcPort,
      dstID: c.dstID == oldId ? newId : c.dstID, dstPort: c.dstPort,
    }])
  cmds.push(['end-block'])
  return cmds
}


const dedup = (base, obj) => {
  if (!obj[base]) return base
  for (let i = 2; ; i++) if (!obj[`${base}${i}`]) return `${base}${i}`
}


// Whether a name in `dir` is taken by one in `other`.  A face keeps THREE
// namespaces, not one: an input and an output routinely share a name -- they
// are routed through separate maps (see CompoundMap.portMap), a port dot has
// always been named within its own direction alone, and the shipped EQ4 has an
// `audio` in and an `audio` out.  Reading them as one namespace is what made a
// port impossible to rename onto a name the other direction happened to hold.
//
// A STATE name is the exception and has to be clear of all three, because
// `resolveElement` has no direction to go on: it searches state, then inputs,
// then outputs, and a view sharing a port's name would answer for it.
export const nameClash = (dir, other) =>
  dir == 'state' || other == 'state' || dir == other


// The DECLARATIONS a new name in `dir` has to be clear of, which is what an
// element being added is named against (see faceElement)
export const faceDecls = (compound, dir) => {
  const out = {}
  for (const d of ['input', 'output', 'state'])
    if (nameClash(dir, d)) Object.assign(out, compound[d == 'state' ? d : d + 's'])
  return out
}


// ...and every external name another ELEMENT on this face already answers to,
// which is what a rename is checked against (see FaceEditor.renamePort).
//
// The elements, not the declarations.  A name left in `inputs` by an element
// that has been removed is not in use by anything, and refusing to reuse it is
// what made a face full of `<name>2` impossible to tidy up: the rename takes
// the leftover declaration over, which is what the patch does anyway.
//
// Every BINDING of each, not just its primary: an XY pad owns one name per
// axis, and reading the primary alone left the rest free to be taken twice.
// `skip` is the element being renamed, which does not compete with itself.
export function faceTaken(compound, dir, skip = -1) {
  const out = new Set()

  for (const [i, el] of (compound?.ui || []).entries()) {
    if (i == skip) continue
    for (const b of elBinds(el)) if (nameClash(dir, b.dir)) out.add(b.name)
    if (el.state != undefined && nameClash(dir, 'state')) out.add(el.state)
  }

  return out
}


// Pack the given component ids of `graph` into a new compound.  Connections
// wholly inside the selection move into the compound; connections crossing the
// boundary become external ports (named from the inner port, deduped, fanning
// outputs share one port).  Returns the commands the caller should emit.
export function buildCompound(graph, ids) {
  const comps = graph.components
  const sel   = new Set(ids)

  let cid
  for (let n = 0; ; n++) {cid = `compound-${n}`; if (!comps[cid]) break}

  // Bounding box -> compound placement; inner positions kept relative to the
  // canvas centre
  let minX = Infinity, minY = Infinity
  for (const id of ids) {
    minX = Math.min(minX, layoutOf(comps[id]).x)
    minY = Math.min(minY, layoutOf(comps[id]).y)
  }

  const inner = {}
  for (const id of ids) {
    const c  = clean(comps[id])
    const at = layoutFor(c)
    at.x += GRID_CENTER.x - minX
    at.y += GRID_CENTER.y - minY
    inner[id] = c
  }

  const internal = [], inBound = [], outBound = []
  for (const con of graph.connections) {
    const s = sel.has(con.srcID), d = sel.has(con.dstID)
    if (s && d) internal.push(clean(con))
    else if (d) inBound.push(con)
    else if (s) outBound.push(con)
  }

  const compound = newCompound()
  moveTo(compound, minX, minY)
  compound.data.graph = {components: inner, connections: internal}

  // External ports for the boundary connections
  const boundary = []
  let idx = 0

  // Plain px placement (like a grid component): inputs down the left edge,
  // outputs down the right edge; the user drags them where they want.
  const place = out => ({units: 'px', w: 8, h: 8,
    l: out ? layoutOf(compound).width * 85 - 40 : 4, t: 20 + idx++ * 16})

  const addPort = (innerId, innerPort, out) => {
    const dir  = out ? 'outputs' : 'inputs'
    const name = dedup(innerPort, compound[dir])
    compound[dir][name] = {type: comps[innerId][dir][innerPort].type}

    const el = {ui: 'port', [out ? 'output' : 'input']: name,
      ref: {id: innerId, port: innerPort}, ...place(out)}
    compound.ui.push(el)

    return el
  }

  // Inner inputs fed by the same outer source share one external port, with a
  // target each -- the fan-out the ungrouped graph had.  Outputs fan the other
  // way: one inner output, one external port per outward connection.
  const inSeen = new Map()
  for (const con of inBound) {
    const key = `${con.srcID}.${con.srcPort}`
    const el  = inSeen.get(key)
    const ref = {id: con.dstID, port: con.dstPort}

    if (el) {el.ref = [...elRefs(el), ref]; continue}

    const added = addPort(con.dstID, con.dstPort, false)
    inSeen.set(key, added)
    boundary.push({srcID: con.srcID, srcPort: con.srcPort,
      dstID: cid, dstPort: added.input})
  }

  const outSeen = new Map()
  for (const con of outBound) {
    const key = `${con.srcID}.${con.srcPort}`
    let name  = outSeen.get(key)
    if (!name) {
      name = addPort(con.srcID, con.srcPort, true).output
      outSeen.set(key, name)
    }
    boundary.push({srcID: cid, srcPort: name, dstID: con.dstID, dstPort: con.dstPort})
  }

  return {cid, compound, boundary, delIds: ids}
}


// Build an `edit` (patch/inverse) that adds a dragged internal UI element to a
// compound's face.  `el` = {id (inner), port, kind:'port'|'control', ui, out,
// type}; `pos` = {x, y} px in the face.  A port declares an external
// input/output (auto-named from the inner port, deduped); a control is a proxy
// that drives the inner input via its ref.
export function faceElement(compound, el, pos) {
  const n = (compound.ui || []).length

  if (el.kind == 'port') {
    const key  = el.out ? 'output' : 'input'
    const dir  = `${key}s`
    const name = dedup(el.port, faceDecls(compound, key))
    const entry = {ui: 'port', [key]: name,
      ref: {id: el.id, port: el.port},
      units: 'px', w: 8, h: 8, l: pos.x, t: pos.y}
    return {
      patch:   [['set', [dir, name], {type: el.type}], ['ins', ['ui', n], entry]],
      inverse: [['del', ['ui', n]], ['del', [dir, name]]],
      desc:    `add port ${name}`,
    }
  }

  // Proxy: copy the source's full UI config (choices, label, icon, scale, …)
  // minus its binding/geometry; position at the drop, size from the source's
  // rendered px dims.
  //
  // Not `format`, and not `help`: both describe the THING rather than this view
  // of it, so the face inherits them -- the format from the port the hoist
  // publishes, the help from whatever the element resolves to (see SPEC_KEYS,
  // CompoundMap.helpChain).  A copy would freeze them, and a typo fixed in the
  // source would never reach a face that proxied it.  What IS copied is
  // presentation the element owns outright: its label, its icon, its size.
  //
  // A face may still override either by setting it here afterwards, which is
  // what the face editor's own rows do -- an override is a decision, not a
  // side effect of dragging something in.
  // `bipolar` is held back the way `more` is, and for the same reason: it holds
  // a port NAME, and a name means something else on another face.  An XY pad
  // carried it across and then read whatever the compound happened to call
  // `bipolar` -- nothing, usually, so the pad silently went unipolar over ports
  // that are not.  Nothing reads it any more (see ui/XYPad.vue, where it is
  // gone), so this is only to stop the key travelling out of an old face.
  const src = el.ui || {}
  const {input, output, state, more, bipolar, format, help, l, r, t, b, w, h,
    units, ...cfg} = src

  // Every face element answers to a name of its own, exactly as an element of a
  // class component does -- that name is the whole of what the UI addresses it
  // by, and the compound's port map turns it back into the inner endpoint (see
  // CompoundMap.hoistFace).  Which of the three it is named in: a control over
  // an inner input is a wireable external input, a view of an inner output an
  // external output, anything else a state element.
  const key  = srcDir(src, el.out)
  const dir  = key == 'state' ? 'state' : `${key}s`
  const decl = key == 'state' ? {} : {type: el.type ?? 'scalar'}

  // A view bound to nothing has no port to be named after, so it takes the
  // component's id.  It must have a name of some kind: that name is the whole
  // of what the UI addresses it by, and one that came out `undefined` left an
  // element nothing could reach (see normalizeCompound).  Deduped only against
  // the names it could collide with, which is not all of them (see nameClash).
  const name = dedup(el.port ?? el.id, faceDecls(compound, key))

  // ...and so does every EXTRA binding: an XY pad's Y axis is a port of the face
  // like any other, named and declared exactly as the primary is -- which is
  // what makes it wireable, and what faceRemove takes away again.
  //
  // Re-pointed, never copied, which is why the destructure holds `more` back: it
  // is a BINDING, and on the source face it binds by NAME alone -- a class
  // element has no inner endpoint to point at (see faceBind).  Carried across as
  // it stood it named an axis the face never declared and the hoist could not
  // resolve.  Deduped against the primary too, since one patch declares both.
  const taken = faceDecls(compound, 'input')
  if (nameClash('input', key)) taken[name] = decl

  const extra = [], decls = []
  for (const m of more || []) {
    if (!m?.input) continue
    const mn   = dedup(m.input, taken)
    const type = el.types?.[m.input] ?? el.type ?? 'signal'
    taken[mn] = true
    extra.push({input: mn, ref: {id: el.id, port: m.input}})
    decls.push(['set', ['inputs', mn], {type}])
  }

  const entry = {...cfg, ref: {id: el.id, port: el.port},
    units: 'px', l: pos.x, t: pos.y, w: el.w || 60, h: el.h || 40}

  entry[key] = name
  if (extra.length) entry.more = extra

  return {
    patch: [['set', [dir, name], decl], ['ins', ['ui', n], entry], ...decls],
    // Last declared, first undone -- and the element goes before any of them, so
    // the `ui` index is still the one it was inserted at
    inverse: [...decls.map(([, path]) => ['del', path]).reverse(),
      ['del', ['ui', n]], ['del', [dir, name]]],
    desc:    `add ${src.ui} ${name}`,
  }
}


// Several of them at once, as ONE edit: what a drag of a whole selection onto
// a face adds (see UIView, FaceEditor.onDrop).  Each item carries its own
// `pos`.  Folded rather than mapped, because every element is placed against
// the ones added before it -- its index in `ui` and the name it dedups to both
// depend on them, so mapping over the untouched compound gave them all the same
// index and let two of them take the same name.
export function faceElements(compound, items) {
  if (items.length < 2) return faceElement(compound, items[0], items[0].pos)

  // What faceElement reads, copied so the fold can add to it without touching
  // the real compound -- the patch it returns is what does that, later
  const work = {...compound, ui: [...(compound.ui || [])],
    inputs: {...compound.inputs}, outputs: {...compound.outputs},
    state: {...compound.state}}
  const patch = [], inverses = []

  for (const it of items) {
    const edit = faceElement(work, it, it.pos)
    Patch.apply(work, edit.patch)
    patch.push(...edit.patch)
    inverses.unshift(edit.inverse)   // undone last first: `ui` indexes shift
  }

  return {patch, inverse: inverses.flat(), desc: `add ${items.length} elements`}
}


// A face declaration as it is AUTHORED, which is what undo puts back: a type,
// and what the instance owns on an input -- a value, a depth, a mapping (see
// CompoundMap.faceStrip).  The rest of what sits there is the leaf's own spec,
// republished by the hoist as soon as the element is back.
function authored(dir, cfg) {
  if (dir == 'state') return {}

  const decl = {type: cfg.type}
  for (const key of OWNED)
    if (cfg[key] !== undefined) decl[key] = JSON.parse(JSON.stringify(cfg[key]))

  return decl
}


// Take face elements away, and with each of them the external name it declared
// -- the exact reverse of faceElement, and what leaves that name free for the
// next element on the same endpoint.  EVERY bound element, not only a port: a
// control's declaration used to stay behind holding its name, so clearing a
// face and dragging the same elements back named them all `<name>2`.
//
// A CLASS element declares nothing -- it binds a port the class already has --
// so nothing goes with it (see faceClassElement); `classFace` says which this
// is.  What undo puts back is the declaration as it is authored (see above).
//
// `ui` entries go high-index-first so the earlier indexes stay valid, and the
// inverse is the exact reverse of that, so undo puts them back where they were.
export function faceRemove(compound, indexes, classFace = false) {
  const clone = o => o == null ? undefined : JSON.parse(JSON.stringify(o))
  const patch = [], inverse = []
  const add = (op, inv) => {patch.push(op); inverse.unshift(inv)}

  for (const index of [...indexes].sort((a, b) => b - a)) {
    const el = compound.ui?.[index]
    if (!el) continue

    // Every port the element declares goes with it, not just its primary: an
    // XY pad owns one per axis, and leaving the second behind would leave a
    // named input with nothing on the face to reach it by
    const decls = elBinds(el).map(b => ({dir: `${b.dir}s`, name: b.name}))
    if (el.state) decls.push({dir: 'state', name: el.state})

    for (const {dir, name} of decls)
      if (!classFace && compound[dir]?.[name] != null)
        add(['del', [dir, name]],
          ['set', [dir, name], authored(dir, compound[dir][name])])

    add(['del', ['ui', index]], ['ins', ['ui', index], clone(el)])
  }

  return {patch, inverse, desc: 'remove elements'}
}


// The same for a CLASS component's face, which is a much smaller thing: the
// port or the state entry is already the class's own, so nothing is declared
// and nothing is referred to -- an element binds by the name it is already
// called (see engine/faces.js).  `src` = {dir, name, ui, w, h}.
export function faceClassElement(comp, src, pos) {
  const entry = {[src.dir]: src.name, ui: src.ui, units: 'px',
    l: pos.x, t: pos.y, w: src.w, h: src.h}

  // On a COMPOUND an element must also say which inner endpoint it stands for,
  // or the hoist publishes nothing under it and it draws as an empty box.  It
  // is taken from whatever element already answers to that name, which is what
  // makes a SECOND view of one endpoint two clicks -- a grain as a plot and the
  // same grain as an XY pad -- rather than a re-drag from the internals.
  //
  // Sharing the name is the point rather than a compromise: a name is the whole
  // of what the UI addresses an element by, so two of them under one name are
  // two views of one thing, which is exactly what was asked for.
  const twin = (comp.ui || []).find(el => el[src.dir] == src.name && el.ref)
  if (twin) entry.ref = JSON.parse(JSON.stringify(twin.ref))

  const n = (comp.ui || []).length

  return {
    patch:   [['ins', ['ui', n], entry]],
    inverse: [['del', ['ui', n]]],
    desc:    `add ${src.ui} ${src.name}`,
  }
}


// Decorations: face elements that bind nothing and are only what they look
// like.  A panel behind a group of knobs and a heading over it are what say
// which controls belong together -- which is not guessable from their names,
// and matters most where a whole group is a control over one thing (a noise
// layer's level, tone and rattle all read as dead knobs with the level down).
//
// Everything else on a face arrives by dragging an inner endpoint in, so these
// are the one kind that has to be created from nothing.  They carry no `ref`,
// which is exactly what makes them free: `normalizeCompound` names only what
// has one, and `CompoundMap.hoistFace` publishes only what has one, so neither
// has to know these exist.
export const DECORATIONS = {
  // A panel goes to the FRONT of the list, a label to the end, because a face
  // draws in order (see Panel.vue): the usual move is a panel behind controls
  // that are already there, with a heading on top.  Either can be reordered.
  panel: {back: true, w: 140, h: 68, tint: 'blue'},
  label: {w: 90, h: 13, props: {text: 'Group', align: 'left', fontSize: '8pt'}},
  // Lucide's own size, and the element is square because the icons are.  It
  // scales with the box from there -- the SVG fills it (see `.el-box`), so an
  // icon dragged bigger is the same picture larger and not a cropped one.
  icon:  {w: 24, h: 24, props: {icon: 'Star'}},
}

// Panel tints, shared with faces authored by hand so the two look the same.
// A fill and a border from one hue: a border alone reads as a frame around
// unrelated things, a fill alone as a shadow.
export const FACE_TINTS = {
  grey:   [200, 200, 200],
  blue:   [120, 190, 255],
  green:  [150, 225, 160],
  orange: [255, 176, 96],
  red:    [255, 130, 130],
  purple: [200, 150, 255],
}

export const tintStyle = name => {
  const t = FACE_TINTS[name]
  if (!t) return {color: undefined, border: undefined}
  return {color: `rgba(${t.join(', ')}, 0.10)`,
    border: `rgba(${t.join(', ')}, 0.30)`}
}


// Which tint an element is wearing, for the editor to show back.  Matched on the
// fill, since that is the one a tint always sets.
export const tintOf = el => Object.keys(FACE_TINTS)
  .find(n => tintStyle(n).color == el?.color) ?? ''


// Add a decoration at `pos` ({x, y} px in the face).  Returns the edit plus the
// index it lands on, so the editor can select what it just made.
export function faceDecoration(compound, kind, pos) {
  const spec = DECORATIONS[kind]
  if (!spec) return null

  const props = spec.tint ? tintStyle(spec.tint) : spec.props
  const entry = {ui: kind, ...props, units: 'px',
    l: pos.x, t: pos.y, w: spec.w, h: spec.h}
  const at    = spec.back ? 0 : (compound.ui || []).length

  return {
    patch:   [['ins', ['ui', at], entry]],
    inverse: [['del', ['ui', at]]],
    desc:    `add ${kind}`,
    index:   at,
  }
}


// Move face elements through the draw order.  A face draws in order, so this
// is the whole of putting a panel behind what sits on it, or a heading in
// front.  `to` is 0 for the back and -1 for the front.
//
// Takes a LIST, and the selection keeps its own relative order inside the move
// -- a group sent to the back is still stacked the way it was.  Every index
// after a move shifts, so the elements all come out first, highest first, and
// then go in where they land -- never a del and an ins in turn.  Undo is the
// same the other way: out from where they landed, back in lowest first.
export function faceReorder(compound, indexes, to) {
  const ui   = compound.ui || []
  const pick = new Set(indexes)
  const move = ui.filter((_, i) => pick.has(i))
  const rest = ui.filter((_, i) => !pick.has(i))

  if (!move.length || !rest.length) return null

  const next = to < 0 ? [...rest, ...move] : [...move, ...rest]
  if (next.every((el, i) => el === ui[i])) return null

  const at      = to < 0 ? rest.length : 0
  const patch   = []
  const inverse = move.map(() => ['del', ['ui', at]])

  for (let i = ui.length - 1; 0 <= i; i--)
    if (pick.has(i)) patch.push(['del', ['ui', i]])

  move.forEach((el, i) => patch.push(['ins', ['ui', at + i], el]))

  for (let i = 0; i < ui.length; i++)
    if (pick.has(i)) inverse.push(['ins', ['ui', i], ui[i]])

  return {
    patch,
    inverse,
    desc:    to < 0 ? 'bring to front' : 'send to back',
    indexes: move.map((_, i) => at + i),
  }
}


// The one binding `more[mi]` as it is written: that entry, not the list it is
// in, unless there is no list yet
const moreOp = (el, index, more, mi) => el.more
  ? ['set', ['ui', index, 'more', mi], more[mi]]
  : ['set', ['ui', index, 'more'], more]


// ...and what undoes it: the entry it replaced, or the list where it had none
const moreInv = (el, index, mi) => !el.more ? ['del', ['ui', index, 'more']]
  : mi < el.more.length ? ['set', ['ui', index, 'more', mi], el.more[mi]]
  : ['set', ['ui', index, 'more'], el.more]


// Point one of an element's EXTRA bindings somewhere -- an XY pad's Y axis.
// `mi` indexes `more`, so 0 is the second port the element binds.
//
// It is a port of the face like any other, so it is named and declared exactly
// as a control's own is (see faceElement); the only difference is that one
// element owns both.  On a class face there is no inner endpoint to point at
// and nothing to declare -- the name IS the binding -- so `ref` is left off.
export function faceBind(compound, index, mi, ref, type) {
  const el   = compound.ui[index]
  const more = [...(el.more || [])]
  const was  = more[mi]

  // The name this binding gives up is not something to dedup against:
  // re-pointing the Y axis at another endpoint must not rename it to `y2`
  const taken = {...compound.inputs, ...compound.outputs, ...compound.state}
  if (was?.input) delete taken[was.input]

  const name = dedup(ref ? (ref.port ?? ref.id) : was?.input ?? 'axis', taken)
  more[mi] = ref ? {input: name, ref} : {input: name}

  const patch   = [moreOp(el, index, more, mi)]
  const inverse = [moreInv(el, index, mi)]

  if (ref) {
    const had = compound.inputs?.[name]
    patch.push(['set', ['inputs', name], {type: type ?? 'signal'}])
    inverse.push(had ? ['set', ['inputs', name], authored('inputs', had)]
      : ['del', ['inputs', name]])

    // A name given up goes with it, so an axis moved does not leave a port
    // nothing on the face can reach
    const old = was?.input && was.input != name && compound.inputs?.[was.input]
    if (old) {
      patch.push(['del', ['inputs', was.input]])
      inverse.push(['set', ['inputs', was.input], authored('inputs', old)])
    }
  }

  return {patch, inverse, desc: `bind ${name}`}
}


// ...and the same by NAME alone, which is what a class face binds by
export function faceBindName(compound, index, mi, name) {
  const el   = compound.ui[index]
  const more = [...(el.more || [])]
  more[mi] = {...more[mi], input: name}

  return {
    patch:   [moreOp(el, index, more, mi)],
    inverse: [moreInv(el, index, mi)],
    desc:    `bind ${name}`,
  }
}


// One target is stored bare, so a single mapping reads the way it always did
const refValue = refs => refs.length == 1 ? refs[0] : refs


// Point a face element at one more inner endpoint, or give one up.  Only an
// external input fans out (see elRefs); the caller keeps the last target, since
// an element with none is a port wired to nothing.
//
// A list of them is edited in place; a bare one is replaced, being one value.
export function faceTarget(compound, index, ref) {
  const el   = compound.ui[index]
  const path = ['ui', index, 'ref']
  const list = Array.isArray(el.ref)

  return {
    patch:   [list ? ['ins', [...path, el.ref.length], ref]
      : ['set', path, refValue([...elRefs(el), ref])]],
    inverse: [list ? ['del', [...path, el.ref.length]] : ['set', path, el.ref]],
    desc:    `add target ${ref.id}.${ref.port}`,
  }
}


export function faceTargetSet(compound, index, at, ref) {
  const el   = compound.ui[index]
  const path = ['ui', index, 'ref']
  const list = Array.isArray(el.ref)
  const was  = elRefs(el)[at]

  return {
    patch:   [list ? ['set', [...path, at], ref] : ['set', path, ref]],
    inverse: [list ? ['set', [...path, at], was] : ['set', path, el.ref]],
    desc:    `point ${was.id}.${was.port} at ${ref.id}.${ref.port}`,
  }
}


export function faceTargetDel(compound, index, at) {
  const el    = compound.ui[index]
  const path  = ['ui', index, 'ref']
  const refs  = elRefs(el)
  const rest  = refs.filter((_, i) => i != at)
  const whole = rest.length < 2

  return {
    patch:   [whole ? ['set', path, refValue(rest)] : ['del', [...path, at]]],
    inverse: [whole ? ['set', path, el.ref] : ['ins', [...path, at], refs[at]]],
    desc:    `remove target ${refs[at].id}.${refs[at].port}`,
  }
}


// Inverse of buildCompound: dissolve compound `cid` back into `graph`.  Its
// internals move out (fresh ids, absolute positions), internal connections are
// preserved, and boundary connections rewire to the internal endpoints (via the
// port refs).  Returns [cmd, data] pairs to emit.
export function ungroupCompound(graph, cid) {
  const compound = graph.components[cid]
  if (!compound || compound.type != 'compound') return []

  const inner     = compound.data?.graph?.components  || {}
  const innerCons = compound.data?.graph?.connections || []

  // One entry per BINDING: an element driving several ports carries the wiring
  // of all of them, and taking only its primary would drop an XY pad's Y axis
  // on the way out (see elBinds)
  const inRef = {}, outRef = {}
  for (const ui of compound.ui || [])
    for (const b of elBinds(ui)) {
      const refs = elRefs(b)
      if (!refs.length) continue

      if (b.dir == 'input') inRef[b.name] = refs
      else outRef[b.name] = refs[0]
    }

  // Fresh unique parent ids for the internals
  const existing = new Set(Object.keys(graph.components))
  const idMap    = {}
  for (const id of Object.keys(inner)) {
    let n = id
    for (let i = 2; existing.has(n); i++) n = `${id}-${i}`
    existing.add(n)
    idMap[id] = n
  }

  const cmds = [['begin-block', 'ungroup']]

  for (const [id, cfg] of Object.entries(inner)) {
    const c   = clean(cfg)
    const at  = layoutFor(c)
    const box = layoutOf(compound)
    at.x = (box.x || 0) + (at.x || 0) - GRID_CENTER.x
    at.y = (box.y || 0) + (at.y || 0) - GRID_CENTER.y
    cmds.push(['add-comp', {id: idMap[id], config: c}])
  }

  // Remove the compound (and its old boundary cons) BEFORE wiring the rewired
  // ones -- an old boundary con and its rewired replacement share a dst port,
  // so deleting the old one would otherwise disconnect the new one.
  cmds.push(['del-comp', cid])

  for (const con of innerCons)
    cmds.push(['add-con', {srcID: idMap[con.srcID], srcPort: con.srcPort,
      dstID: idMap[con.dstID], dstPort: con.dstPort}])

  for (const con of graph.connections) {
    if (con.dstID == cid) {
      // One external input may feed several inner inputs: a connection into it
      // becomes one connection per target
      for (const r of inRef[con.dstPort] || [])
        if (idMap[r.id]) cmds.push(['add-con', {srcID: con.srcID,
          srcPort: con.srcPort, dstID: idMap[r.id], dstPort: r.port}])
    } else if (con.srcID == cid) {
      const r = outRef[con.srcPort]
      if (r && idMap[r.id]) cmds.push(['add-con', {srcID: idMap[r.id],
        srcPort: r.port, dstID: con.dstID, dstPort: con.dstPort}])
    }
  }

  cmds.push(['end-block'])
  return cmds
}


// Type of an inner component's input `port`, or null if `port` is not one of
// its inputs (e.g. a state visualization ref).  Handles nested compounds.
function innerInputType(compound, id, port) {
  const inner = compound.data?.graph?.components?.[id]
  if (!inner) return null
  if (inner.type == 'compound') return inner.inputs?.[port]?.type ?? null

  const cfg = portSpec(ComponentRegistry[inner.type], 'inputs', port)
  if (!cfg) return null
  if (cfg.type) return cfg.type
  // Match getConfig's defaulting: knob-ish inputs are scalar, else signal.
  return (cfg.min ?? cfg.max ?? cfg.default) != undefined ? 'scalar' : 'signal'
}


// Bring a compound config up to the current face model: every control proxy
// that drives an inner INPUT and isn't already exposed becomes a wireable
// external input (input:name + ref), exactly like a control on a normal
// component.  Idempotent -- already-bound proxies, ports, and non-input
// proxies (e.g. sigplot state views) are left untouched.  Runs on load/add so
// compounds built before this model gain modulatable controls.
// Compounds built before GRID_CENTER laid their internals out from the origin,
// in the corner of the canvas.  Move them to the centre.  Exact zeros only, so
// a deliberate layout is never shifted, and idempotent because the shifted
// minimum is no longer zero.
function centerInternals(graph) {
  const comps = Object.values(graph?.components || {})
  if (!comps.length) return

  let minX = Infinity, minY = Infinity
  for (const c of comps) {
    minX = Math.min(minX, layoutOf(c).x || 0)
    minY = Math.min(minY, layoutOf(c).y || 0)
  }

  if (minX || minY) return

  for (const c of comps) {
    const at = layoutFor(c)
    at.x = (at.x || 0) + GRID_CENTER.x
    at.y = (at.y || 0) + GRID_CENTER.y
  }
}


export function normalizeCompound(config) {
  centerInternals(config.data?.graph)

  const ui = config.ui || []
  config.inputs  = config.inputs  || {}
  config.outputs = config.outputs || {}
  config.state   = config.state   || {}
  const taken = {...config.inputs, ...config.outputs, ...config.state}

  // Inner (id/port) endpoints already exposed as an external port/bound proxy
  const mapped = new Set()
  for (const el of ui)
    for (const r of elAllRefs(el)) mapped.add(r.id + '/' + r.port)

  // A view dragged onto a face before face elements had names came away with a
  // ref that has no port, so there is nothing to address it by.  Point it at
  // what it must have meant: the referenced component's only element of that
  // kind.  Ambiguous ones are left alone -- re-drag them.
  for (const el of ui) {
    const ref = elRef(el)
    if (!ref || ref.port) continue

    const inner = config.data?.graph?.components?.[ref.id]
    const named = (inner?.ui || [])
      .map(u => u.ui == el.ui && (u.state ?? u.input ?? u.output))
      .filter(Boolean)

    if (named.length == 1) ref.port = named[0]
  }

  // Naming those refs wrote an `undefined` entry and renamed them on every
  // load, since the name itself came out undefined.  Drop what it left behind --
  // the ref itself is sound: with no port it names the component's own bag, and
  // is named after the component below.
  for (const el of ui)
    if (el.state != undefined && /^undefined\d*$/.test(el.state)) delete el.state

  for (const name of Object.keys(config.state))
    if (/^undefined\d*$/.test(name)) delete config.state[name]

  for (const el of ui) {
    const ref = elRef(el)
    if (!ref || el.ui == 'port') continue
    if (el.input || el.output || el.state) continue
    const key = ref.id + '/' + ref.port
    if (mapped.has(key)) continue

    const name = dedup(ref.port ?? ref.id, taken)
    taken[name] = true
    mapped.add(key)

    // Every face element is addressable by an external name: that name is how
    // the UI refers to it, and the compound's port map is what turns it back
    // into an internal endpoint.  A visualization gets a state name; a control
    // over an inner input also becomes a wireable external input.
    const type = innerInputType(config, ref.id, ref.port)
    if (type) {
      config.inputs[name] = {type}
      el.input = name
    } else {
      config.state[name] = {}
      el.state = name
    }
  }
}
