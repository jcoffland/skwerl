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
import {guardProxy, rawOf} from './guardProxy.js'


// Which map a face element is named in, and under what name: the pair the help
// walk follows, and the pair a help file is keyed by
const elAt = ui => ({dir: elDir(ui), port: ui.state ?? ui.input ?? ui.output})


// A leaf's own data without the caches -- `_levels` alone is megabytes, and this
// crosses to the UI on every echo.  Undefined where there is nothing left, so a
// caller storing it can leave the key out (see faceOwn, Libraries.refConfig).
//
// One copy of this rule: the library boundary asked it too, in a second version
// of these four lines.
export const ownData = data => {
  // Unwrapped once here as well as in mapFor: this is also reached from the
  // library boundary, where what it is handed is a config nothing walked (see
  // Libraries.refConfig, engine/guardProxy.js).
  const raw = rawOf(data) || {}
  const out = {}

  for (const k in raw) if (!k.startsWith('_')) out[k] = raw[k]

  return Object.keys(out).length ? out : undefined
}


const depth = id => id.split('/').length


// What a component publishes under an element's name.  On a COMPOUND that is
// derived from its internals and lives under `pub`, which the hoist owns and
// rebuilds; `state` there is the declaration alone -- which element names exist,
// and what a linked instance set on them.  Every other component declares its
// own, so the two are one read (see docs/Compound_Config.md).
export const pubState = (comp, name) =>
  comp?.pub?.state?.[name] ?? comp?.state?.[name]


// The component a face element stands for, as far as anything outside the
// worker needs it: its ports, and its class.  On an ordinary component that is
// the component itself; on a compound's face it is what the hoist published
// under the element's name.  A view reads the SIBLINGS of what it draws through
// this, and a sibling write is applied to it (see ComponentGraph.setValue).
export const faceLeaf = (comp, name) =>
  name != undefined && pubState(comp, name)?.inputs
    ? pubState(comp, name) : comp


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


// What a compound's face OWNS: the parts of it that are NOT derived from its
// internals, so whatever takes a face apart and builds it again has to carry
// them across untouched.
//
// `OWNED` is this question about one PORT (see portConfig.js, whose comment is
// about the last time a copy of it went two keys short).  This is the same
// question about a whole face, and the three that ask it each answered it for
// themselves: what a save keeps (faceStrip), what a library reference keeps
// (Libraries.refConfig) and what an expansion puts back (Libraries.expandRefs).
// A sibling value was in two of the three, so one set on a linked compound
// survived exactly one save -- the expansion pushed it onto the rebuilt leaf and
// dropped the record, and the next save had nothing left to write (Joseph,
// 2026-09-17).
//
//  - a PORT's value, depth, mode and control mapping, ALWAYS.  A face control
//    is a port of its own, so a knob on the face and the knob behind it are two
//    ports and neither holds the other's position (see docs/Port_Metadata.md).
//
//  - a SIBLING value (`writes`) and an element's data bag, only where there are
//    no internals to take them from.  A LINKED compound's leaves are the
//    library's and are rebuilt on every load, so the face is the only record; a
//    local one's are stored with it, and a second copy here could only disagree
//    with them.
export function faceOwn(config) {
  const own = {inputs: {}, writes: {}, data: {}}

  for (const [name, cfg] of Object.entries(config.inputs || {})) {
    const port = {}

    for (const key of OWNED)
      if (cfg[key] != undefined) port[key] = cfg[key]

    if (Object.keys(port).length) own.inputs[name] = port
  }

  if (!config.ref) return own

  for (const [name, w] of Object.entries(config.writes || {}))
    if (w && Object.keys(w).length) own.writes[name] = w

  // Read through the PUBLICATION, because across a library boundary that is
  // where the instance's copy is: the hoist cannot publish the leaf's own bag
  // -- a linked compound is a black box and its caches must not cross -- so it
  // publishes a copy, and the copy is what the UI edits (see faceData).  The
  // one piece of authored state still kept on a derived key; it survives only
  // because it round-trips through the leaf, which `writes` did not.
  for (const name of Object.keys(config.state || {})) {
    const data = ownData(pubState(config, name)?.data)
    if (data) own.data[name] = data
  }

  return own
}


// What a compound publishes is derived from its leaves, so only the declaration
// is stored: a port's type, and an element's name alone.  The hoist puts the
// rest back on load.  A linked compound is the other way round -- its face IS
// the store, since it has no internals to derive it from (see refConfig).
//
// An input keeps what it OWNS as well.  A face port with a control on it is its
// own port, with its own position and its own depth, and there is no leaf to
// derive those from -- they belong to the knob (see portConfig.knobPort).
// Harmless on a port that is an alias: the hoist publishes the leaf over it on
// load, so what is stored is simply not read.
//
// `writes` goes with them -- it is the face's, not the hoist's -- and comes out
// empty for a local compound, which is what faceOwn says it is worth there.
export function faceStrip(config) {
  if (!config.data?.graph) return config

  const own = faceOwn(config)
  const {writes, pub, ...rest} = config
  const out = {...rest, inputs: {}, outputs: {}, state: {}}

  for (const [name, cfg] of Object.entries(config.inputs || {}))
    out.inputs[name] = {type: cfg.type, ...own.inputs[name]}
  for (const [name, cfg] of Object.entries(config.outputs || {}))
    out.outputs[name] = {type: cfg.type}
  for (const name of Object.keys(config.state || {}))
    out.state[name] = {}

  if (Object.keys(own.writes).length) out.writes = own.writes

  return out
}


// A map over a config ALONE, with the components it resolves to: what anything
// asking about a compound outside the worker has to build first.
//
// Built from what is in reach: a compound with no internals here -- a linked
// one, whose face IS its store (see refConfig) -- is a leaf, and its face
// already publishes what an element of it stands for.  Walking into it instead
// would resolve to a leaf this side has never seen.
//
// EVERY config in it is RAW, and that is what makes the hoist safe to write
// (see engine/guardProxy.js).  On the UI side this walks a reactive graph, where
// every read hands back a proxy -- so anything the hoist then builds out of what
// it read carries one, into a config that is cloned by a drag copy and refused.
//
// Here and not at each read: the hoist reads a leaf's ports, its bag, its class
// and its published element, and a rule that has to be remembered at eight sites
// is one that will be missed at the ninth.  It was, three times over: `inputs`,
// then `data`, then `{...held}`, where spreading a reactive object copies every
// key THROUGH it.  Unwrapping where the configs are FOUND leaves nothing to
// remember, and writes still go to the caller's own reactive config, so the UI
// is told what changed exactly as before (Joseph, 2026-09-17).
export function mapFor(config, id = 'self') {
  const map   = new CompoundMap()
  const comps = new Map()

  const walk = (cfg, path) => {
    cfg = rawOf(cfg)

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
  return guardProxy(config, id)   // dev-only, see engine/guardProxy.js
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
      // depth on it is a fraction of (see BufferEngine._fold).  Collected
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
      // _faceEdges, portConfig.knobPort).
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


  // What a face input names ONE LEVEL down, and what it names at the END.  One
  // answer each, and one map: a face port is the leaf's port under another name
  // whether a knob sits in front of it or not, because the knob is a LAYER on
  // the wire rather than a node between them (see AudioComponent.connect).
  //
  // There was a second map here while a face port was a component: `in` pointed
  // at that component and this kept the refs it replaced, so the two questions
  // -- where does a signal into this port go, and what does this element stand
  // for -- had different answers.  They are one again.
  leafRefs(id, name) {return this.map.get(id)?.portMap.in[name]}


  leafInputs(id, name) {return this.resolveInputs(id, name)}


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
  // Nothing here is stored: the chain is rebuilt by the hoist, so a library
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


  // ...and the real port at the END of one -- or what its CLASS declares, where
  // no config says.  A port nobody has set is not stored, and a library entry
  // is full of those: asked about one, the class is the only thing left to ask
  // (see portConfig.portSpec).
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
  // publishes (hoistFace), which wires the worker layers over a leaf rather
  // than onto it (AudioGraph._faceEdges) and where a library instance's state
  // is kept (Libraries.expandRefs).  It was one rule written three times over,
  // and two of them keeping an old answer is a face port the DSP layers while
  // the hoist republishes the leaf over it.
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
      return c &&
        (c.inputs?.[e.port] ?? c.outputs?.[e.port] ?? pubState(c, e.port))
    }

    // What the face PUBLISHES, as against what it holds.  Assigned wholesale
    // and owned by the hoist outright: nothing authored lives under here, so
    // there is nothing to merge with and nothing a rebuild can destroy, and
    // everything that saves a config or sends one drops it by name (see
    // docs/Compound_Config.md, faceOwn for the other half).
    const pub = config.pub = {help: {}, state: {}}

    // Where each element's help could come from, keyed as the UI asks for it.
    // Beside the specs rather than in them: a spec is published as the leaf's
    // OWN object, so that a value set inside the compound is on the face with
    // nothing to re-publish -- and writing into it here would be writing on the
    // leaf.

    for (const ui of config.ui || []) {
      // A face element's spec comes from its primary target (see elRef)
      const ref = elRef(ui)
      if (!ref) continue

      const {dir, port} = elAt(ui)
      const chain = this.helpChain(id, dir, port, components)
      if (chain.length) pub.help[helpKey(dir, port)] = chain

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
        //
        // Everything read here is raw, because mapFor unwrapped it -- which is
        // what makes this spread safe.  Reading a reactive object copies every
        // key THROUGH it, and a proxy in a fresh object is one nothing unwraps
        // (see mapFor, engine/guardProxy.js).
        const held = (c && pubState(c, e.port)) ?? {}
        if (c) pub.state[ui.state] = held.type ? held : {...held,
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
        // element's ref, so an element binding several ports publishes each of
        // them and not just its primary (see portMap, elBinds).
        if (b.dir == 'input') {
          // One level down, so a nested face's own narrowing is what this one
          // exposes; whether the port is one of its OWN is the leaf's answer,
          // and the same one the worker layers a wire by (see faceInput).
          const {spec: at, own} = this.faceInput(id, config, b.name, components)
          if (!at) continue

          // A face port with a KNOB is a port of its own, and what it holds --
          // its position, its depth, its mapping -- lives on this config, where
          // the UI reads and writes it and a project saves it.  So it is not
          // published over: only the TRAVEL is refreshed into it, which is the
          // half the leaf still decides (see portConfig.knobPort, and
          // BufferEngine._fold, which reads this very object per block).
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

    if (!Object.keys(pub.help).length) delete pub.help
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
