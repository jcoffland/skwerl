import ComponentRegistry from './ComponentRegistry.js'


// Size of the grid canvas, in cells (GridPanZoom derives its pixel size from
// this).  A compound's internals are laid out from the canvas centre, like the
// components of a project, so its editor opens on them instead of clamping
// against a corner.
export const GRID_CELLS  = {x: 96, y: 64}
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
  w: (comp.width  * gridSize - 28) / comp.width,
  h: (comp.height * gridSize - 23) / comp.height,
})


// A compound is a classless component: its external face (inputs/outputs/ui)
// and internal graph are all authored, not derived from a class.  It has no
// DSP node -- the worker flattens it into path-keyed leaves (see AudioGraph).
export function newCompound() {
  return {
    type:   'compound',
    name:   'Compound',
    cat:    'utility',
    width:  2,
    height: 2,
    resize: {minX: 1, minY: 1, maxX: 16, maxY: 16},
    inputs:  {},
    outputs: {},
    ui:      [],
    data: {
      graph:   {components: {}, connections: []},
      history: {undo: [], redo: []},
    },
  }
}


const clean = o =>
  JSON.parse(JSON.stringify(o, (k, v) => k.startsWith('_') ? undefined : v))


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
    minX = Math.min(minX, comps[id].x)
    minY = Math.min(minY, comps[id].y)
  }

  const inner = {}
  for (const id of ids) {
    const c = clean(comps[id])
    c.x += GRID_CENTER.x - minX
    c.y += GRID_CENTER.y - minY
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
  compound.x = minX
  compound.y = minY
  compound.data.graph = {components: inner, connections: internal}

  // External ports for the boundary connections.  A crossing connection whose
  // inner port belongs to a group becomes one bundled external port (a group ui
  // entry with per-member refs) instead of splitting into separate ports.
  const boundary = []
  const groups   = new Map()   // `${innerId}:${groupName}:${out}` -> group ui entry
  let idx = 0

  const innerGroup = (id, port, out) => {
    for (const ui of comps[id].ui || [])
      if (ui.ui == 'group' && (out ? ui.output : ui.input) && ui.ports?.includes(port))
        return ui
    return null
  }

  // Plain px placement (like a grid component): inputs down the left edge,
  // outputs down the right edge; the user drags them where they want.
  const place = out => ({units: 'px', w: 8, h: 8,
    l: out ? compound.width * 85 - 40 : 4, t: 20 + idx++ * 16})

  const addPort = (innerId, innerPort, out) => {
    const dir  = out ? 'outputs' : 'inputs'
    const name = dedup(innerPort, compound[dir])
    compound[dir][name] = {type: comps[innerId][dir][innerPort].type}

    const g = innerGroup(innerId, innerPort, out)
    if (g) {
      const key = `${innerId}:${g.input ?? g.output}:${out}`
      let entry = groups.get(key)
      if (!entry) {
        entry = {ui: 'group', [out ? 'output' : 'input']:
            dedup(g.input ?? g.output, out ? compound.outputs : compound.inputs),
          ports: [], refs: {}, color: g.color, ...place(out)}
        groups.set(key, entry)
        compound.ui.push(entry)
      }
      entry.ports.push(name)
      entry.refs[name] = {id: innerId, port: innerPort}
    } else
      compound.ui.push({ui: 'port', [out ? 'output' : 'input']: name,
        ref: {id: innerId, port: innerPort}, ...place(out)})

    return name
  }

  for (const con of inBound) {
    const name = addPort(con.dstID, con.dstPort, false)
    boundary.push({srcID: con.srcID, srcPort: con.srcPort, dstID: cid, dstPort: name})
  }

  const outSeen = new Map()
  for (const con of outBound) {
    const key = `${con.srcID}.${con.srcPort}`
    let name  = outSeen.get(key)
    if (!name) {name = addPort(con.srcID, con.srcPort, true); outSeen.set(key, name)}
    boundary.push({srcID: cid, srcPort: name, dstID: con.dstID, dstPort: con.dstPort})
  }

  return {cid, compound, boundary, delIds: ids}
}


// Build an `edit` (patch/inverse) that adds a dragged internal UI element to a
// compound's face.  `el` = {id (inner), port, kind:'port'|'group'|'control', ui,
// out, type}; `pos` = {x, y} px in the face.  A port/group declares external
// input/output(s) (auto-named from the inner port(s), deduped); a control is a
// proxy that drives the inner input via its ref.
export function faceElement(compound, el, pos) {
  const n = (compound.ui || []).length

  // A bundled port (e.g. a note: gate/freq/key/vel/pressure) becomes one group
  // external port -- each member is its own compound input/output with a ref to
  // the inner member, exactly like buildCompound's addPort.
  if (el.kind == 'group') {
    const dir   = el.out ? 'outputs' : 'inputs'
    const inner = compound.data?.graph?.components?.[el.id] || {}
    const taken = {...compound.inputs, ...compound.outputs}
    const entry = {ui: 'group', [el.out ? 'output' : 'input']:
        dedup(el.ui.input ?? el.ui.output ?? 'group', taken),
      ports: [], refs: {}, color: el.ui.color, units: 'px', w: 8, h: 8,
      l: pos.x, t: pos.y}
    const patch   = [['ins', ['ui', n], entry]]
    const inverse = [['del', ['ui', n]]]

    for (const member of el.ui.ports || []) {
      const name = dedup(member, taken)
      taken[name] = true
      entry.ports.push(name)
      entry.refs[name] = {id: el.id, port: member}
      patch.push(['set', [dir, name], {type: inner[dir]?.[member]?.type ?? 'signal'}])
      inverse.unshift(['del', [dir, name]])
    }
    return {patch, inverse, desc: `add ${entry.input ?? entry.output}`}
  }

  if (el.kind == 'port') {
    const dir = el.out ? 'outputs' : 'inputs'
    const map = compound[dir] || {}
    let name  = el.port
    for (let i = 2; map[name]; i++) name = `${el.port}${i}`
    const entry = {ui: 'port', [el.out ? 'output' : 'input']: name,
      ref: {id: el.id, port: el.port},
      units: 'px', w: 8, h: 8, l: pos.x, t: pos.y}
    return {
      patch:   [['set', [dir, name], {type: el.type}], ['ins', ['ui', n], entry]],
      inverse: [['del', ['ui', n]], ['del', [dir, name]]],
      desc:    `add port ${name}`,
    }
  }

  // Proxy: copy the source's full UI config (choices, format, label, scale, …)
  // minus its binding/geometry; position at the drop, size from the source's
  // rendered px dims.
  const src = el.ui || {}
  const {input, output, state, l, r, t, b, w, h, units, ...cfg} = src
  const entry = {...cfg, ref: {id: el.id, port: el.port},
    units: 'px', l: pos.x, t: pos.y, w: el.w || 60, h: el.h || 40}

  // A control that drives an inner INPUT also becomes a wireable external input
  // (input:name + ref), so the proxy is both a knob and a connection target --
  // exactly like a control on a normal component.  Outputs / state
  // visualizations (e.g. sigplot) stay pure proxies.
  if (src.input && !el.out) {
    const name = dedup(el.port, {...compound.inputs, ...compound.outputs})
    entry.input = name
    return {
      patch:   [['set', ['inputs', name], {type: el.type ?? 'scalar'}],
        ['ins', ['ui', n], entry]],
      inverse: [['del', ['ui', n]], ['del', ['inputs', name]]],
      desc:    `add ${src.ui} ${name}`,
    }
  }

  return {
    patch:   [['ins', ['ui', n], entry]],
    inverse: [['del', ['ui', n]]],
    desc:    `add ${src.ui}`,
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

  const inRef = {}, outRef = {}
  for (const ui of compound.ui || [])
    if (ui.ref) {
      if (ui.input) inRef[ui.input] = ui.ref
      else if (ui.output) outRef[ui.output] = ui.ref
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
    const c = clean(cfg)
    c.x = (compound.x || 0) + (c.x || 0) - GRID_CENTER.x
    c.y = (compound.y || 0) + (c.y || 0) - GRID_CENTER.y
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
      const r = inRef[con.dstPort]
      if (r && idMap[r.id]) cmds.push(['add-con', {srcID: con.srcID,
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

  const cfg = ComponentRegistry[inner.type]?.config?.inputs?.[port]
  if (!cfg) return null
  if (cfg.type) return cfg.type
  // Match getConfig's defaulting: knob-ish inputs are scalar, else signal.
  return (cfg.min ?? cfg.max ?? cfg.default) != undefined ? 'scalar' : 'signal'
}


// Bring a compound config up to the current face model: every control proxy
// that drives an inner INPUT and isn't already exposed becomes a wireable
// external input (input:name + ref), exactly like a control on a normal
// component.  Idempotent -- already-bound proxies, ports, groups, and non-input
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
    minX = Math.min(minX, c.x || 0)
    minY = Math.min(minY, c.y || 0)
  }

  if (minX || minY) return

  for (const c of comps) {
    c.x = (c.x || 0) + GRID_CENTER.x
    c.y = (c.y || 0) + GRID_CENTER.y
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
  for (const el of ui) {
    if (el.ref && (el.input || el.output)) mapped.add(el.ref.id + '/' + el.ref.port)
    else if (el.ui == 'group' && el.refs)
      for (const r of Object.values(el.refs)) mapped.add(r.id + '/' + r.port)
  }

  // A view dragged onto a face before face elements had names came away with a
  // ref that has no port, so there is nothing to address it by.  Point it at
  // what it must have meant: the referenced component's only element of that
  // kind.  Ambiguous ones are left alone -- re-drag them.
  for (const el of ui) {
    if (!el.ref || el.ref.port) continue

    const inner = config.data?.graph?.components?.[el.ref.id]
    const named = (inner?.ui || [])
      .map(u => u.ui == el.ui && (u.state ?? u.input ?? u.output))
      .filter(Boolean)

    if (named.length == 1) el.ref.port = named[0]
  }

  // Naming those refs wrote an `undefined` entry and renamed them on every
  // load, since the name itself came out undefined.  Drop what it left behind.
  for (const el of ui)
    if (el.state != undefined && !el.ref?.port) {
      delete config.state[el.state]
      delete el.state
    }

  for (const name of Object.keys(config.state))
    if (/^undefined\d*$/.test(name)) delete config.state[name]

  for (const el of ui) {
    if (!el.ref?.port || el.ui == 'port' || el.ui == 'group') continue
    if (el.input || el.output || el.state) continue
    const key = el.ref.id + '/' + el.ref.port
    if (mapped.has(key)) continue

    const name = dedup(el.ref.port, taken)
    taken[name] = true
    mapped.add(key)

    // Every face element is addressable by an external name: that name is how
    // the UI refers to it, and the compound's port map is what turns it back
    // into an internal endpoint.  A visualization gets a state name; a control
    // over an inner input also becomes a wireable external input.
    const type = innerInputType(config, el.ref.id, el.ref.port)
    if (type) {
      config.inputs[name] = {type}
      el.input = name
    } else {
      config.state[name] = {}
      el.state = name
    }
  }
}
