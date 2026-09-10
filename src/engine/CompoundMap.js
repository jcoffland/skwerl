// A compound has no DSP node: its face ports are aliases for endpoints inside
// it, and the worker flattens its internals into path-keyed leaves.  This holds
// that mapping and answers the questions the rest of the engine asks of it --
// which leaf does this face port feed, which leaf does that face element stand
// for -- so none of it has to live in the class the audio thread calls
// process() on.
//
// Nothing here touches the graph or the DSP: it reads configs and returns
// endpoints, which is what makes it testable on its own.

import {elRefs, elRef, elDir, elBinds} from './Compound.js'
import {OWNED, specOver, facePort, knobPort, portSpec} from './portConfig.js'
import ComponentRegistry from './ComponentRegistry.js'
import {helpWho, helpKey, specKey, dirMap} from './helpRef.js'


// Which map a face element is named in, and under what name: the pair the help
// walk follows, and the pair a help file is keyed by
const elAt = ui => ({dir: elDir(ui), port: ui.state ?? ui.input ?? ui.output})


// A leaf's own data without the caches -- `_levels` alone is megabytes, and this
// crosses to the UI on every echo.
const ownData = data => {
  if (!data) return undefined
  const out = {}
  for (const k in data) if (!k.startsWith('_')) out[k] = data[k]
  return out
}


const depth = id => id.split('/').length


// The component a face element stands for, as far as anything outside the
// worker needs it: its ports, and its class.  On an ordinary component that is
// the component itself; on a compound's face it is what the hoist published
// under the element's name.  A view reads the SIBLINGS of what it draws through
// this, and a sibling write is applied to it (see ComponentGraph.setValue).
export const faceLeaf = (comp, name) =>
  name != undefined && comp?.state?.[name]?.inputs ? comp.state[name] : comp


// The data bag a face element publishes.  The resolved bag itself where the UI
// can see it anyway, so an edit through the face and an edit inside the
// compound are two names for one bag and neither view can go stale.  A copy
// where it cannot: a linked compound on the way is a black box, and the caches
// on the data of leaves it hides must not cross to the UI.
const faceData = (config, path, data) => {
  let c = config

  for (const part of path) {
    if (c.ref) return ownData(data) ?? {}
    c = c.data?.graph?.components?.[part]
    if (!c) return ownData(data) ?? {}
  }

  return data ?? {}
}


// What a compound publishes is derived from its leaves, so only the declaration
// is stored: a port's type, and an element's name alone.  The hoist puts the
// rest back on load.  A linked compound is the other way round -- its face IS
// the store, since it has no internals to derive it from (see refConfig).
//
// An input keeps what it OWNS as well.  A face port the compound also drives
// from inside is its own port, with its own position and its own depth, and
// there is no leaf to derive those from -- they belong to the knob (see
// AudioGraph._proxyFace).  Harmless on a port that is not proxied: the hoist
// publishes the leaf over it on load, so what is stored is simply not read.
export function faceStrip(config) {
  if (!config.data?.graph) return config

  const out = {...config, inputs: {}, outputs: {}, state: {}}

  for (const [name, cfg] of Object.entries(config.inputs || {})) {
    out.inputs[name] = {type: cfg.type}

    for (const key of OWNED)
      if (cfg[key] != undefined) out.inputs[name][key] = cfg[key]
  }
  for (const [name, cfg] of Object.entries(config.outputs || {}))
    out.outputs[name] = {type: cfg.type}
  for (const name of Object.keys(config.state || {}))
    out.state[name] = {}

  return out
}


// A map over a config ALONE, with the components it resolves to: what anything
// asking about a compound outside the worker has to build first.
//
// Built from what is in reach: a compound with no internals here -- a linked
// one, whose face IS its store (see refConfig) -- is a leaf, and its face
// already publishes what an element of it stands for.  Walking into it instead
// would resolve to a leaf this side has never seen.
export function mapFor(config, id = 'self') {
  const map   = new CompoundMap()
  const comps = new Map()

  const walk = (cfg, path) => {
    if (cfg.type != 'compound' || !cfg.data?.graph)
      return void comps.set(path, {config: cfg})
    map.set(path, cfg)
    for (const [k, inner] of Object.entries(cfg.data?.graph?.components || {}))
      walk(inner, `${path}/${k}`)
  }

  walk(config, id)
  return {map, comps}
}


// Publish a compound's face from a config alone: a palette or library preview
// never reaches the worker, and a face edit has to take effect before the echo
// of it comes back.  Same maps, same hoist, so there is one resolution path and
// not a second one that can drift from it.  `_index` is whatever the internals
// already carry -- the worker's to assign, and a preview subscribes to nothing.
export function hoistConfig(config, id = 'self') {
  const {map, comps} = mapFor(config, id)
  map.hoistFace(id, config, comps)
  return config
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
  //
  // `help` comes along: an override written on one of these elements is what
  // the level above it inherits, and the walk that works that out has only this
  // map to read (see helpChain).  Collected here rather than held as a config
  // reference, so it is exactly as fresh as the port map itself.
  portMap(config) {
    const pm = {in: {}, out: {}, state: {}, help: {}, spec: {}, ctrl: {}}

    for (const ui of config.ui || []) {
      const refs = elRefs(ui)
      if (!refs.length) continue

      // What the element exposes of the port it drives, which is part of what
      // the face port IS -- the travel a knob on it has, and so the travel a
      // depth on it is a fraction of (see AudioGraph._proxyFace).  Collected
      // beside `help` and for the same reason: it lives on the element, and the
      // walk that needs it has only this map to read.
      //
      // The element's PRIMARY binding.  An extra binding is a port of the face
      // like any other but there is nowhere to author a range on one -- the
      // face editor's fields write the element (see FaceEditor) -- and an XY
      // pad's X range is not its Y range.
      if (ui.input != undefined) {
        const over = specOver(ui)
        if (over) pm.spec[ui.input] = over
      }

      // Whether the element is a CONTROL rather than a dot, which is the
      // author saying what the face port IS.  A knob, a fader, an XY pad is a
      // control in front of the leaf and gets a port of its own; a `port` is a
      // wire THROUGH the face and has to stay the leaf's own port, or a signal
      // into it becomes a knob position and never reaches the modulation the
      // leaf was set up to apply -- velocity into a gain that scales it, which
      // is how half the shipped instruments are wired (see AudioGraph.
      // _proxyFace, portConfig.knobPort).
      const ctrl = ui.ui != 'port'

      // One entry per BINDING, not just the element's primary.  This is what
      // ROUTES a signal, so an element binding several ports and mapping only
      // its first leaves the rest resolving to nothing: a wire into an XY pad's
      // Y axis reached no leaf and modulating it did nothing at all.
      for (const b of elBinds(ui)) {
        const bRefs = elRefs(b)
        if (!bRefs.length) continue

        if (b.dir == 'input') {
          pm.in[b.name] = [...(pm.in[b.name] || []), ...bRefs]
          if (ctrl) pm.ctrl[b.name] = true
        } else pm.out[b.name] = bRefs[0]
      }

      if (ui.state) pm.state[ui.state] = refs[0]

      if (ui.help != undefined) {
        const {dir, port} = elAt(ui)
        pm.help[helpKey(dir, port)] = ui.help
      }
    }

    return pm
  }


  set(id, config) {
    const portMap = this.portMap(config)
    // What this level's own docs are filed under, where it has any: a library
    // entry is documented by its name in the library (see helpWho)
    this.map.set(id, {portMap, who: helpWho(config)})
    return portMap
  }


  // Point a face input at its PROXY instead of the leaf it stands for, so an
  // external wire lands on the proxy and never reaches the leaf's own port (see
  // AudioGraph._proxyFace).  Everything that asks what a face port feeds goes
  // through the map, so this is the whole of what makes a port proxied.
  //
  proxyPort(id, name, inner) {
    const c = this.map.get(id)
    if (!c) return

    // What it points at instead is kept: those are the leaves the proxy drives
    // as a base, and the only record of them once this entry is replaced (see
    // AudioGraph._proxyFace, which lets go of a leaf an element no longer
    // points at).  `??=`, because proxying a port twice would otherwise stash
    // the proxy as its own leaf.
    const pm = c.portMap
    ;(pm.leaf ??= {})[name] ??= pm.in[name]
    pm.in[name] = [{id: inner, port: 'in'}]
  }


  // ...and back to the leaves, when whatever was modulating that port has gone
  // (see AudioGraph._dropProxy)
  unproxyPort(id, name) {
    const pm = this.map.get(id)?.portMap
    if (!pm?.leaf?.[name]) return

    pm.in[name] = pm.leaf[name]
    delete pm.leaf[name]
  }



  // What a face input NAMES, past any port of its own in front of it.  Two
  // different questions live here and they were one until a face port could be
  // its own port:
  //
  //  - where does a signal into this port GO?  To the proxy, which is what
  //    `in` points at and what `resolveInputs` answers (below).
  //  - what does this ELEMENT stand for?  The leaf inside, which is what its
  //    documentation is about, whose siblings a view on the face reads, and
  //    whose base the proxy drives.
  //
  // `proxyPort` keeps the refs it replaced, so the second question still has an
  // answer.  The same list for a port with no proxy.
  leafRefs(id, name) {
    const pm = this.map.get(id)?.portMap
    return pm && (pm.leaf?.[name] ?? pm.in[name])
  }


  // ...resolved, which is what the proxy's base is connected to
  leafInputs(id, name) {
    return (this.leafRefs(id, name) || [])
      .flatMap(r => this.resolveInputs(`${id}/${r.id}`, r.port))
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
    const m = c.portMap.state[port] ?? this.leafRefs(id, port)?.[0] ??
      c.portMap.out[port]
    return m ? this.resolveElement(id + '/' + m.id, m.port) : null
  }


  // One level down from a face element, and which map it was found in -- the
  // section a help file would document it under.  An input maps to an inner
  // input and an output to an inner output; a visualization has no direction of
  // its own, so all three are searched, exactly as resolveElement does.
  //
  // Resolution one level at a time, where the rest of this file jumps straight
  // to the leaf: help is answered by the NEAREST level with something to say,
  // and a library entry between here and the leaf is one of them.
  step({id, dir, port}) {
    const pm = this.map.get(id)?.portMap
    if (!pm) return null

    const leaf = this.leafRefs(id, port)?.[0]
    const at = dir == 'input' ? leaf
      : dir == 'output' ? pm.out[port]
        : pm.state[port] ?? leaf ?? pm.out[port]
    if (!at) return null

    const to = dir != 'state' ? dir
      : pm.state[port] ? 'state' : leaf ? 'input' : 'output'

    return {id: id + '/' + at.id, dir: to, port: at.port}
  }


  // Where the help for one face element could come from, nearest first.  The UI
  // takes the first candidate that answers (see uiElement.elHelp), because
  // which of these files exists is known only there.
  //
  //  - an override on a level between here and the leaf ends it: the nearest
  //    thing said about the element IS the answer, and a compound that renamed
  //    a knob is not describing what its innards call it
  //  - every level that has docs of its own -- a library entry, and the leaf's
  //    class -- is somewhere to look, outermost first
  //
  // Nothing here is stored: `_help` is rebuilt by the hoist, so a library
  // updated under a project reaches every instance of it.
  helpChain(id, dir, port, components) {
    const chain = []
    let at = {id, dir, port}

    while (this.map.has(at.id)) {
      const c    = this.map.get(at.id)
      const over = c.portMap.help[helpKey(at.dir, at.port)]

      if (over != undefined) return [...chain, {text: over}]
      if (c.who) chain.push({ref: `${c.who}:${helpKey(at.dir, at.port)}`})

      const next = this.step(at)
      if (!next) return chain
      at = next
    }

    // The leaf.  Its class documents the port under the name its family shares,
    // where a strip created it (see specKey).  An element the leaf publishes
    // nothing for stands for the whole component, and answers with what the
    // component itself says -- which is the file's opening text.
    const cfg = components.get(at.id)?.config
    const who = helpWho(cfg)
    if (!who) return chain

    const spec = cfg[dirMap[at.dir]]?.[at.port]
    chain.push({ref: `${who}:${spec ? specKey(at.dir, at.port, spec) : ''}`})

    return chain
  }


  prefixCon(id, con) {
    return {...con, srcID: id + '/' + con.srcID, dstID: id + '/' + con.dstID}
  }


  // The port a face input names ONE LEVEL down: an inner component's port, or
  // an inner compound's own face port -- which has been through its own hoist
  // already, so whatever IT narrowed is on it.
  //
  // One step and not the leaf, because narrowing COMPOSES: a face showing one
  // decade of a knob, inside a face showing half of that, exposes the half.
  // Resolved to the leaf instead, the inner face's range was skipped and the
  // outer one published the leaf's.
  stepInput(id, config, name, components) {
    const ref = this.leafRefs(id, name)?.[0]
    if (!ref) return null

    const inner = config.data?.graph?.components?.[ref.id]
    if (inner?.type == 'compound') return inner.inputs?.[ref.port]

    const c = components.get(`${id}/${ref.id}`)?.config
    return c && (c.inputs?.[ref.port] ?? c.state?.[ref.port])
  }


  // ...and the real port at the END of one, past any proxy in front of it --
  // or what its CLASS declares, where no config says.  A port nobody has set
  // is not stored, and a library entry is full of those: asked about one, the
  // class is the only thing left to ask (see portConfig.portSpec).
  leafSpec(id, name, components) {
    const e = this.leafInputs(id, name)[0]
    const c = e && components.get(e.id)?.config
    if (!c) return null

    return c.inputs?.[e.port] ?? c.state?.[e.port] ??
      portSpec(ComponentRegistry[c.type], 'inputs', e.port)
  }


  // What a face input IS, in the two senses that differ:
  //
  //  - `spec` is the port one level down, which is what this face publishes
  //    and what a knob on it travels over (see stepInput);
  //  - `own` is whether the face port owns what it holds -- a CONTROL on the
  //    face, which is the author saying there is a knob in front of the leaf
  //    rather than a wire through it, over a port with a position to carry.
  //
  // Off the LEAF, that second one, and not off the step: a stored nested face
  // carries a type and what the instance set and nothing else (see faceStrip),
  // so only the leaf can say whether there is a knob back there.
  //
  // ONE answer for the three places that have to agree -- what the hoist
  // publishes (hoistFace), what the worker puts a port in front of
  // (AudioGraph._proxyFace) and where a library instance's state is kept
  // (Libraries.expandRefs).  It was one rule written three times over, and two
  // of them keeping an old answer is a face port the DSP proxies while the
  // hoist republishes the leaf over it.
  faceInput(id, config, name, components) {
    const leaf = this.leafSpec(id, name, components)
    const spec = this.stepInput(id, config, name, components) ?? leaf

    return {spec, leaf,
      own: !!this.map.get(id)?.portMap.ctrl[name] && knobPort(leaf ?? spec)}
  }


  // Publish on the face what each of its elements shows: the resolved leaf's
  // config -- spec, value, _index -- and, for a visualization, the data bag it
  // draws.  This is what lets the UI treat a compound as an ordinary component:
  // every element answers to a name in inputs/outputs/state, and nothing
  // outside here has to know there is a leaf behind it.
  //
  // Runs for every compound, not just a linked one.  A local compound's
  // internals are in reach of the UI, but reaching into them is exactly the
  // special case this removes.
  hoistFace(id, config, components) {
    const leafConfig = (ref, out) => {
      const e = this.resolveEndpoint(id + '/' + ref.id, ref.port, out)
      const c = e && components.get(e.id)?.config
      return c && (c.inputs?.[e.port] ?? c.outputs?.[e.port] ?? c.state?.[e.port])
    }

    // Where each element's help could come from, keyed as the UI asks for it.
    // Beside the specs rather than in them: a spec is published as the leaf's
    // OWN object, so that a value set inside the compound is on the face with
    // nothing to re-publish -- and writing into it here would be writing on the
    // leaf.  Runtime only, dropped by every save (see App.serializeJSON).
    config._help = {}

    for (const ui of config.ui || []) {
      // A face element's spec comes from its primary target (see elRef)
      const ref = elRef(ui)
      if (!ref) continue

      const {dir, port} = elAt(ui)
      const chain = this.helpChain(id, dir, port, components)
      if (chain.length) config._help[helpKey(dir, port)] = chain

      if (ui.state) {
        const e = this.resolveElement(id + '/' + ref.id, ref.port)
        const c = e && components.get(e.id)?.config
        // Resolution stops where the store is: a leaf's own bag and class, or
        // -- with a linked compound in the way -- the entry its face already
        // publishes, which is that same pair hoisted one level down.  That
        // entry itself, not a copy of it: it is where the instance keeps what
        // was set on the element (see refConfig), so an edit arriving through
        // this face has to land in it.  It already carries the ports of the
        // leaf behind IT, so publishing it as it stands chains them out.
        //
        // The leaf's PORTS come with it either way, because a view needs more
        // of its component than the one thing it draws -- a keyboard lights the
        // degrees `scale` decides, a scope's window is `time` -- and on a face
        // it has no other way to reach them (see faceLeaf).  The leaf's own
        // map, so a value set inside the compound is on the face with nothing
        // to re-publish; a copy where the UI cannot see it anyway, which is the
        // echo's doing and the same rule the data bag follows (see faceData).
        const pub = (c && c.state?.[e.port]) ?? {}
        if (c) config.state[ui.state] = pub.type ? pub : {...pub,
          type: c.type, inputs: c.inputs ?? {},
          data: faceData(config, e.id.split('/').slice(depth(id)), c.data)}
        continue
      }

      // One publish per BINDING.  Almost every element makes one and this is
      // the line it always was; an XY pad makes one per axis, and each is a
      // port of the face like any other -- which is what makes both wireable
      // and both modulatable (see elBinds).
      for (const b of elBinds(ui)) {
        // An INPUT resolves through the port MAP rather than through the
        // element's ref, so a proxied port publishes its PROXY's port and not
        // the leaf's.  That is what keeps the leaf's own modulation off the
        // face: outside, the knob is a knob, and what happens inside is not
        // the outside's to see or edit (see AudioGraph._proxyFace).
        //
        // The same answer as the ref for every port that is not proxied -- the
        // map was built from those refs (see portMap).
        if (b.dir == 'input') {
          // One level down, so a nested face's own narrowing is what this one
          // exposes; whether the port is one of its OWN is the leaf's answer,
          // and the same one the worker builds a proxy by (see faceInput).
          const {spec: at, own} = this.faceInput(id, config, b.name, components)
          if (!at) continue

          // A face port with a KNOB is a port of its own, and what it holds --
          // its position, its depth, its mapping -- lives on this config, where
          // the UI reads and writes it and a project saves it.  So it is not
          // published over: only the TRAVEL is refreshed into it, which is the
          // half the leaf still decides (see portConfig.knobPort, and
          // AudioGraph._proxyFace, whose component adopts this very object).
          //
          // Everything else IS the leaf's port, published as it stands -- the
          // same object, so a value set inside the compound is on the face with
          // nothing to re-publish.
          if (own)
            facePort(config.inputs[b.name] ??= {type: at.type}, at,
              this.map.get(id).portMap.spec[b.name])
          else config.inputs[b.name] = at

          continue
        }

        // An UNBOUND binding publishes nothing, the same as one whose ref
        // resolves to nothing.  A binding by name alone is what a class face
        // holds (see Compound.faceBind), so an element authored as one -- or
        // part way through being pointed somewhere -- can arrive here carrying
        // it, and this runs on the audio thread on every edit.
        const ref = elRefs({ref: b.ref})[0]
        const cfg = ref && leafConfig(ref, true)
        if (cfg) config.outputs[b.name] = cfg
      }
    }

    if (!Object.keys(config._help).length) delete config._help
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
