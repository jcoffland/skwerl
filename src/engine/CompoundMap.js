// A compound has no DSP node: its face ports are aliases for endpoints inside
// it, and the worker flattens its internals into path-keyed leaves.  This holds
// that mapping and answers the questions the rest of the engine asks of it --
// which leaf does this face port feed, which leaf does that face element stand
// for -- so none of it has to live in the class the audio thread calls
// process() on.
//
// Nothing here touches the graph or the DSP: it reads configs and returns
// endpoints, which is what makes it testable on its own.

import {elRefs, elRef} from './Compound.js'


// A leaf's own data without the caches -- `_levels` alone is megabytes, and this
// crosses to the UI on every echo.
const ownData = data => {
  if (!data) return undefined
  const out = {}
  for (const k in data) if (!k.startsWith('_')) out[k] = data[k]
  return out
}


// A linked compound is a black box outside the worker: the UI gets its face, at
// any depth.  Copies only what it has to -- the worker keeps the internals.
export function faceOnly(config) {
  // `_owner` is the worker's own back-pointer to the enclosing compound; it has
  // no meaning in the UI and would make the echoed config circular.
  if (config.ref) {const {data, _owner, ...face} = config; return face}

  const comps = config.data?.graph?.components
  if (!comps) return config

  let out = config
  for (const [id, inner] of Object.entries(comps)) {
    const face = faceOnly(inner)
    if (face == inner) continue
    if (out == config) {
      const graph = {...config.data.graph, components: {...comps}}
      out = {...config, data: {...config.data, graph}}
    }
    out.data.graph.components[id] = face
  }

  return out
}


export default class CompoundMap {
  constructor() {this.map = new Map()}


  has(id)    {return this.map.has(id)}
  delete(id) {return this.map.delete(id)}
  clear()    {this.map.clear()}
  get(id)    {return this.map.get(id)}


  // Build a compound's external-port -> internal-endpoint map from its `ui`
  // entries that carry a `ref`.  `ref.id` is relative to the compound.  An
  // input holds every target it feeds; an output has exactly one source.
  portMap(config) {
    const pm = {in: {}, out: {}, state: {}}

    for (const ui of config.ui || []) {
      const refs = elRefs(ui)
      if (!refs.length) continue
      if (ui.input) pm.in[ui.input] = [...(pm.in[ui.input] || []), ...refs]
      else if (ui.output) pm.out[ui.output] = refs[0]
      else if (ui.state) pm.state[ui.state] = refs[0]
    }

    return pm
  }


  set(id, config) {
    const portMap = this.portMap(config)
    this.map.set(id, {portMap})
    return portMap
  }


  // Follow a compound INPUT port to every concrete leaf input it feeds, through
  // nested compounds.  One face port may drive several inner inputs, so this is
  // what connections and values fan out over.
  resolveInputs(id, port) {
    const c = this.map.get(id)
    if (!c) return [{id, port}]

    return (c.portMap.in[port] || [])
      .flatMap(m => this.resolveInputs(id + '/' + m.id, m.port))
  }


  // The single endpoint a port resolves to -- an output, or an input's primary
  // target, whose spec the face element takes.  Null if unmapped.
  resolveEndpoint(id, port, out) {
    if (!out) return this.resolveInputs(id, port)[0] ?? null

    const c = this.map.get(id)
    if (!c) return {id, port}
    const m = c.portMap.out[port]
    return m ? this.resolveEndpoint(id + '/' + m.id, m.port, out) : null
  }


  // Follow a face ELEMENT name (not a connection endpoint) to the leaf it maps
  // to.  This is the mapping the UI relies on: it addresses a compound and one
  // of its named elements, and never a leaf.  A visualization has no direction,
  // so all three maps are searched.
  resolveElement(id, port) {
    const c = this.map.get(id)
    if (!c) return {id, port}
    const m = c.portMap.state[port] ?? c.portMap.in[port]?.[0] ??
      c.portMap.out[port]
    return m ? this.resolveElement(id + '/' + m.id, m.port) : null
  }


  prefixCon(id, con) {
    return {...con, srcID: id + '/' + con.srcID, dstID: id + '/' + con.dstID}
  }


  // A linked (library-referenced) compound is a black box outside the worker:
  // the UI holds its face alone.  Give each face element the resolved leaf's
  // config -- spec, value and _index -- so its controls and visualizations work
  // with no internals present.
  hoistFace(id, config, components) {
    const leafConfig = (ref, out) => {
      const e = this.resolveEndpoint(id + '/' + ref.id, ref.port, out)
      const c = e && components.get(e.id)?.config
      return c && (c.inputs?.[e.port] ?? c.outputs?.[e.port] ?? c.state?.[e.port])
    }

    for (const ui of config.ui || []) {
      // A face element's spec comes from its primary target (see elRef)
      const ref = elRef(ui)
      if (!ref) continue

      // A visualization element stands in for its leaf: the face carries the
      // leaf's state spec and its data, so the UI can draw and edit the element
      // without knowing what it maps to.
      if (ui.state) {
        const e = this.resolveElement(id + '/' + ref.id, ref.port)
        const c = e && components.get(e.id)?.config
        if (c) config.state[ui.state] =
          {...(c.state?.[e.port] ?? {}), data: ownData(c.data) ?? {}}
        continue
      }

      const cfg = leafConfig(ref, !!ui.output)
      if (!cfg) continue

      if (ui.input)       config.inputs[ui.input]   = cfg
      else if (ui.output) config.outputs[ui.output] = cfg
    }
  }


  // Which external input names changed the set of leaves they feed.  A face edit
  // can re-point a port at other leaves; resolution alone does not move a
  // connection already made, so the caller has to rewire those.  Nested maps are
  // untouched by the edit, so the old refs still resolve through them.
  changedInputs(id, before, after) {
    const leaves = refs => (refs || [])
      .flatMap(r => this.resolveInputs(id + '/' + r.id, r.port))
    const key = es =>
      es.map(e => `${e.id}.${e.port}`).sort().join()

    const names = new Set([...Object.keys(before.in), ...Object.keys(after.in)])
    const out   = []

    for (const name of names) {
      const was = leaves(before.in[name])
      const now = leaves(after.in[name])
      if (key(was) != key(now)) out.push({name, was, now})
    }

    return out
  }
}
