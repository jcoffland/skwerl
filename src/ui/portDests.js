// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {shallowRef, computed} from 'vue'
import CompoundMap from '../engine/CompoundMap.js'
import {elRef}     from '../engine/Compound.js'
import {modSpan, modModeOf} from './modSpan.js'
import {toPercent, fromPercent} from '../engine/portScale.js'
import {lo, hi} from '../engine/portCurve.js'
import {knobPort} from '../engine/portConfig.js'
import {stripNames} from '../engine/strips.js'
import ComponentRegistry from '../engine/ComponentRegistry.js'

// What a port's output is wired to, as the range, unit and label of the ports
// it lands on -- so a control can read in the units of the thing it drives
// instead of its own raw numbers, and no element has to look up a neighbour by
// name (see docs/Port_Metadata.md).
//
// This side resolves it, because the UI graph cannot: it holds a linked
// compound as its face alone, so it cannot see the port a wire made INSIDE one
// reaches.  `App.command` expands every reference before sending, which is the
// one moment the whole tree is here; what it holds that the UI graph does not is
// kept below, the way the media walk keeps what it cannot reach (see
// MediaResolve.harvestMedia).
//
// Nothing here knows what a face port stands for or what the worker does with
// a wire onto one.  It reads ports: the one a wire names, with the range, unit
// and depth that port carries.  The worker is what makes those true of a face
// port (see CompoundMap.hoistFace, AudioGraph._faceEdges).


// The internals of the linked compounds, by top-level component id.  Only what
// the UI graph is missing: everything at or above a linked compound's own face
// is already there, live, and is read from there so a value set through a face
// port is the value used.
const inner = new Map()
const rev   = shallowRef(0)
const root  = shallowRef(null)


// The UI's graph, handed over once.  Read through a ref so the index below
// tracks it: the object is deeply reactive and mutated in place by every
// command, so a rewire, a value or a face edit all invalidate on their own.
export const watchGraph = graph => root.value = graph


// Called from `App.command`, beside the media harvest, on the expanded config
export function harvestGraph(id, config) {
  if (config.data?.graph) inner.set(id, config)
  else inner.delete(id)
  rev.value++
}


export function dropGraph(id) {
  if (id == undefined) inner.clear()
  else inner.delete(id)
  rev.value++
}


// A compound's internals, from the UI graph where it has them and from the
// harvest where it does not.  Only the top level can be missing them: a
// substituted subtree carries its own the whole way down.
const innerGraph = (cfg, path) => cfg.data?.graph ??
  (path.includes('/') ? null : inner.get(path)?.data?.graph)


// Every connection in the whole graph with both ends resolved to the leaf ports
// they really are, indexed by source.  Built by the engine's own resolver, so
// there is no second answer to what a wire reaches.
//
// A face port is an alias, not a layer: `A.out -> compound.in` where that port
// aliases `leaf.freq` is one connection whose destination is `leaf.freq`.
// Collapsing it is `resolveInputs`' business and the caller never sees it.
const wires = computed(() => {
  const graph = root.value
  const map   = new CompoundMap()
  const out   = new Map()
  const from  = new Map()
  if (!graph) return {map, out, from}

  rev.value                    // the harvest is a dependency of this too

  const specs = new Map()
  const comps = new Map()
  const cons  = [...(graph.connections || [])]

  const walk = (cfg, path) => {
    const sub = innerGraph(cfg, path)
    comps.set(path, cfg)

    // Every component's ports, a compound's face included: a face port is a
    // port -- it holds a value, a depth and a mapping of its own -- and the
    // hoist publishes it, so there is nothing to resolve to find out what a
    // wire into one lands on (see CompoundMap.hoistFace).
    for (const [port, spec] of Object.entries(cfg.inputs || {}))
      specs.set(`${path}.${port}`, spec)

    if (cfg.type != 'compound' || !sub) return

    map.set(path, cfg)

    for (const con of sub.connections || []) cons.push(map.prefixCon(path, con))
    for (const [id, c] of Object.entries(sub.components || {}))
      walk(c, `${path}/${id}`)
  }

  for (const [id, cfg] of Object.entries(graph.components || {})) walk(cfg, id)

  // A wire lands on the port it NAMES.  That port answers for itself: what it
  // is called, what it ranges over, how far a signal into it moves it -- a
  // compound's face port as much as a leaf's, because that is what a face port
  // is once it can hold a value and a depth of its own (see
  // AudioGraph._faceEdges).  Resolving inward instead reported the modulation
  // INSIDE a compound to whatever was wired to the outside of it.
  //
  // The SOURCE end is resolved, and has to be: the asker holds the port it
  // owns, and a wire made on a face names the face.  `resolveInputs` is what
  // reaches it from the other side, for the reverse index alone.
  for (const con of cons) {
    const src = map.resolveEndpoint(con.srcID, con.srcPort, true)
    if (!src) continue

    const spec = specs.get(`${con.dstID}.${con.dstPort}`)
    if (!spec) continue

    const key = `${src.id}.${src.port}`
    out.set(key, [...(out.get(key) ?? []),
      {spec, at: nameOf(comps, con.dstID, con.dstPort)}])

    // ...and the same wire read the other way, for whatever wants to know
    // where what it is holding came FROM (see sourcesOf)
    const back = nameOf(comps, con.srcID, con.srcPort)
    for (const e of map.resolveInputs(con.dstID, con.dstPort))
      from.set(`${e.id}.${e.port}`, back)
  }

  return {map, out, from}
})


// How far a signal into this port can move it, in the port's own units.
//
// The REACH, not the port's travel: a modulated port is moved `depth` from
// `base`, which is `modSpan` -- the same numbers a knob's ring is drawn from.
// Raw is the exception and is the whole travel: nothing is being offset there,
// the wire simply is the value.
//
// BOTH ways from base, because a signal runs -1..1: the port is driven to
// `base - depth` exactly as readily as to `base + depth`.  A knob's ring draws
// one side of that only, which understates what a bipolar source does to it --
// noted in docs/Port_Metadata.md, and the ring is what should move.  The
// excursion has to be whole here: a control maps its own position across this
// span to read out in the destination's units, and half a span reads wrong
// everywhere but the top.
//
// Decoded here so a listener never branches on `modMode`.
//
// Through `lo`/`hi` rather than `spec.min`/`spec.max`, because a signal port
// declares neither and an undefined bound is not a range: one reached a
// formatter as a number and took the render down with it.  Absent means 0..1,
// as it does everywhere else the scales are read (see engine/portCurve.js).
const reachOf = spec => {
  if (modModeOf(spec.mod, spec.modMode) == 'raw') return [lo(spec), hi(spec)]

  const at = toPercent(spec, spec.value ?? spec.default ?? 0)
  const {base, depth} = modSpan(spec, at, spec.mod, spec.modMode)

  return [fromPercent(spec, Math.min(base - depth, base + depth)),
    fromPercent(spec, Math.max(base - depth, base + depth))]
}


// What to call an endpoint: the component as the asker sees it, and the port as
// that component calls it.  Both off the wire rather than the leaf, so a
// compound reads as itself (see the note in `wires`).
//
// The port's own `label` where it has one, since that is what is written on the
// control -- a face port with none is called what its author called it.
const nameOf = (comps, id, port) => {
  const cfg = comps.get(id)
  const of  = cfg?.inputs?.[port]?.label ?? cfg?.outputs?.[port]?.label ?? port
  const on  = cfg?.name ?? cfg?.type

  return {comp: on, port: of, label: on ? `${on} ${of}` : of}
}


// What `port`'s output lands on: one entry per destination, in wiring order.
//
// `unit` is the `$fmts` key, which is what names the unit -- the formatter is
// what turns a value into a string carrying it, and that belongs to the side
// with the formatters.  `scale` comes along because min and max cannot place a
// value between them without it.
//
// `id.port` may be a face port rather than the leaf behind it, so it is
// resolved the same way a connection's source is -- a caller should not have to
// know which of the two it is holding.
export function destsOf(id, port) {
  const {map, out} = wires.value
  const src = map.resolveEndpoint(id, port, true) ?? {id, port}

  return (out.get(`${src.id}.${src.port}`) ?? []).map(at => {
    const [min, max] = reachOf(at.spec)

    // `comp` alone as well as the qualified `label`, and whether what it lands
    // on is a CONTROL -- a strip names itself after one or the other (see
    // stripLabel)
    return {min, max, scale: at.spec.scale, unit: at.spec.format,
      ctrl: knobPort(at.spec),
      comp: at.at.comp, port: at.at.port, label: at.at.label}
  })
}


// ...and the other way: where an INPUT's signal came from, or null.  One
// source, because a second wire into a port replaces the first (see
// docs/Engine_Architecture.md) -- there is nothing to fan.
export function sourcesOf(id, port) {
  const {map, from} = wires.value
  const e = map.resolveEndpoint(id, port, false) ?? {id, port}

  return from.get(`${e.id}.${e.port}`) ?? null
}


// The component a face element stands for, by the path this side addresses it
// by: itself on a class face, the leaf it points at on a compound's.  Which is
// whose output goes onward -- on a compound the element drives an inner port,
// and it is that component that is wired to something.
export const elComp = (compID, ui) => {
  const ref = elRef(ui)
  return ref ? `${compID}/${ref.id}` : compID
}


// The first destination of an element's output, or null.  Every consumer wants
// the same two things out of it -- what to call the axis and how to read it --
// so they are here rather than composed three times over.
export const destOf = (compID, ui, port) => destsOf(elComp(compID, ui), port)[0]


// A destination as a FORMATTER: what a window value -- 0..1 across a curve,
// whatever it drives -- is worth at the far end, in that port's units.  Null
// for no destination, which is an axis saying what it always said.
//
// `fmts` is handed in rather than imported: which formatter a unit means is the
// UI's registry, and nothing here should have to know it (see App.$fmts).
export const fmtOf = (d, fmts) => {
  if (!d) return null

  const to  = {min: d.min, max: d.max, scale: d.scale}
  const fmt = fmts[d.unit || 'float']

  return v => fmt.format(fromPercent(to, v))
}


// ...for what an element's output lands on, which is what a single-lane view
// wants (see ui/kinds/curve/CurveFace.vue)
export const destFmt = (compID, ui, port, fmts) =>
  fmtOf(destOf(compID, ui, port), fmts)


// A strip's ports, from the families its class declares -- so nothing outside
// has to write down that a lane's outputs are `audio#`, `note#` and `auto#`
const stripPorts = (comp, side, i) => {
  const klass = ComponentRegistry[comp?.type]
  return klass && i != undefined ? stripNames(klass, side, i) : []
}


// What a STRIP drives: the destination of its first wired output.  This is what
// gives a lane its range and its units, and a lane is drawn over 0..1 whatever
// it drives, so it is the only thing that gives those numbers a meaning.
export function stripDest(comp, id, i) {
  for (const port of stripPorts(comp, 'outputs', i)) {
    const to = destsOf(id, port)[0]
    if (to) return to
  }

  return null
}


// ...and what it is CALLED for it, which is what a strip is named when it has
// not been named by hand.
//
// One rule for all of them, because they are one shape: a Lanes lane and a
// Console strip are each a row with a name field and ports of its own.  Nothing about naming one is special to its editor -- which is
// the mistake this replaced, a copy of it living in LanesEditor.
//
// Outward first, then inward: a lane that DRIVES something is named after what
// it drives, and a mixer strip after what feeds it.  A strip wired neither way
// has no name to borrow.
export function stripLabel(comp, id, i) {
  const to = stripDest(comp, id, i)

  // The box, and the CONTROL on it where it drives one: a lane on a filter's
  // cutoff is not a lane on the instrument, and four lanes into one compound
  // all called after the compound say nothing at all.  A gate or an audio
  // input is the box itself -- "Sweet Pluckin gate" is worse than "Sweet
  // Pluckin" -- which is what `ctrl` tells apart (see portConfig.knobPort).
  if (to) return to.ctrl ? to.label : to.comp

  for (const port of stripPorts(comp, 'inputs', i)) {
    const at = sourcesOf(id, port)
    if (at) return at.comp
  }

  return null
}
