// Component libraries: named collections of compound components that projects
// reference instead of copying, so editing a library reaches every project
// using it.  The default library ships in public/; it can be edited like any
// other, but the shipped file is re-fetched on load and replaces it.
//
// A referenced ("linked") instance is a black box: the project and the UI hold
// only its face -- ref, geometry, name and its own port values.  expandRefs()
// turns that back into the full config the engine needs, writing the face
// values down to the inner ports.  Values only ever flow that way; the reverse
// happens once, when a component is published to a library.

import user     from './UserMedia.js'
import registry from './MediaRegistry.js'
import {elRefs, elRef, normalizeCompound} from './Compound.js'
import {faceStrip, hoistConfig} from './CompoundMap.js'
import {upgradeGraph} from './upgrade.js'


const clean = o =>
  JSON.parse(JSON.stringify(o, (k, v) => k.startsWith('_') ? undefined : v))


// Instance-owned config keys; everything else comes from the library entry --
// its face size included, so every instance of an entry looks the same.
export const INSTANCE_KEYS = ['x', 'y', 'disabled', 'name']


const KIND = 'library'


// MIDI mappings belong to a setup, not to a component; a published entry drops
// them -- its own face inputs included -- so every instance starts unmapped.
const stripMIDI = config => {
  for (const cfg of Object.values(config?.inputs || {})) delete cfg.midi

  for (const comp of Object.values(config?.data?.graph?.components || {}))
    stripMIDI(comp)
}


// A nested linked compound is stored as its reference.  It arrives expanded,
// because the engine needs the whole tree, but the entry must keep the link.
const stripNested = graph => {
  for (const [id, comp] of Object.entries(graph?.components || {})) {
    if (comp.ref) graph.components[id] = refConfig(comp)
    else stripNested(comp.data?.graph)
  }
}


class Libraries {
  constructor() {
    this.libs     = {}
    this.builtins = {}   // shipped libraries, restored if a shadow is removed
  }


  // Every library file under the media root is built in, the same way every
  // wavetable there is.  Dropping one in adds it; none of them are writable.
  async loadBuiltins() {
    for (const item of await registry.list({source: 'disk', kind: 'library'}))
      this.add(await registry.json(item.uri), true)
  }


  add(lib, builtin = false) {
    // A library file is as old as what wrote it, and an entry's internals are
    // an ordinary graph (see upgrade.js)
    for (const entry of Object.values(lib.components || {}))
      upgradeGraph(entry.data?.graph)

    if (builtin) this.builtins[lib.library] = JSON.stringify(lib)

    this.libs[lib.library] = {
      name: lib.library, builtin, components: lib.components || {},
    }
  }


  get(ref) {return ref && this.libs[ref.lib]?.components[ref.name]}
  has(name) {return !!this.libs[name]}


  list() {
    return Object.values(this.libs)
      .map(l => ({name: l.name, builtin: l.builtin}))
      .sort((a, b) => a.name.localeCompare(b.name))
  }


  // Palette / tree entries: each library config with its ref attached.  These
  // keep their internals, and publish their face from them (see hoistConfig),
  // so a preview renders exactly as the instance will.
  entries() {
    const out = []

    for (const lib of Object.values(this.libs))
      for (const [name, config] of Object.entries(lib.components)) {
        const entry = clean(config)
        normalizeCompound(entry)
        out.push({...hoistConfig(entry), ref: {lib: lib.name, name}})
      }

    return out
  }


  // Load a library file: validate, shadow any same-named one, persist
  open(lib) {
    if (!lib?.library || !lib.components)
      throw new Error('Not a component library')

    this.add(lib)
    this.store(lib.library)

    return lib.library
  }


  create(name) {
    if (this.libs[name]) throw new Error(`Library "${name}" already exists`)
    this.add({library: name, version: '1.0', components: {}})
    this.store(name)
  }


  // Removing a library that shadows a shipped one brings the shipped one back.
  remove(name) {
    delete this.libs[name]
    const builtin = this.builtins[name]
    if (builtin) this.add(JSON.parse(builtin), true)
    user.remove(KIND, name).catch(e =>
      console.log(`Could not remove library ${name}: ${e.message}`))
  }


  writable(name) {return !!this.libs[name] && !this.libs[name].builtin}


  // A shipped library made changeable: the same library, under the same name,
  // no longer marked built-in -- so it stores like any other one (see `store`).
  // The shipped copy is kept, so dropping the shadow brings it back exactly as
  // it was (see `remove`).
  //
  // What this does NOT do is write the file the library shipped in: the shadow
  // lives in the user's own storage, and getting a change back into
  // `media/libraries/` is a separate step.
  shadow(name) {
    const lib = this.libs[name]
    if (!lib?.builtin) return false

    this.add(JSON.parse(this.builtins[name]))

    return true
  }


  // Publish a compound into a library slot.  Instance state is stripped; the
  // internals it carries -- with their current values -- become the defaults.
  // Returns the write, so the caller can wait for it: what links a component to
  // a slot takes its internals out of the project, and doing that before the
  // slot is durable is how a component gets lost (see App.saveToLibrary).
  publish(lib, name, config) {
    if (!this.writable(lib))
      throw new Error(`Library "${lib}" is read-only`)

    const entry = clean(faceStrip(config))
    entry.name  = name

    for (const key of ['ref', 'from', 'x', 'y', 'disabled']) delete entry[key]
    delete entry.data?.history
    stripMIDI(entry)
    stripNested(entry.data?.graph)

    this.libs[lib].components[name] = entry
    return this.store(lib)
  }


  delComponent(lib, name) {
    if (!this.writable(lib)) return false
    delete this.libs[lib].components[name]
    return this.store(lib)
  }


  toJSON(name) {
    const lib = this.libs[name]
    return {library: lib.name, version: '1.0', components: lib.components}
  }


  // A shipped library is never written back: it is re-fetched on every load, so
  // the file itself is the source of truth -- which is why nothing may be
  // published into one (see writable).
  //
  // True when the library is on disk afterwards.  A sync caller cannot wait for
  // that, so the failure is logged here as well; what publishes has to know,
  // since a slot that was not written is a slot nothing may be linked to.
  async store(name) {
    if (!this.writable(name)) return false

    try {
      await user.put(KIND, name, JSON.stringify(this.toJSON(name)))
      return true

    } catch (e) {
      console.log(`Could not store library ${name}: ${e.message}`)
      return false
    }
  }


  // User libraries load after the shipped ones, so a same-named user library
  // shadows the shipped one.
  async restore() {
    for (const item of (await user.list(KIND)).files)
      this.add(JSON.parse(await user.load(KIND, item.path)))
  }
}


const libraries = new Libraries


// Write an instance's face value/midi down to the inner port its face element
// refs.  A nested compound face takes it the same way -- its own expand then
// carries the value deeper.
const pushDown = (graph, ref, src) => {
  const inner = graph?.components?.[ref.id]
  if (!inner || !src) return

  const dst = ((inner.inputs ??= {})[ref.port] ??= {})
  if (src.value != undefined) dst.value = src.value
  if (src.midi  != undefined) dst.midi  = src.midi
}


// An element's own persistent data (a wavetable choice, a curve's points).
// `_` keys are caches and never travel.
const ownData = data => {
  const out = {}

  for (const [key, value] of Object.entries(data || {}))
    if (!key.startsWith('_')) out[key] = value

  return Object.keys(out).length ? out : null
}


// Element data goes inward the way a value does: to the endpoint the element
// maps to.  A nested compound takes it on its own element, and its expansion
// carries it deeper.
const pushData = (graph, ref, data) => {
  const inner = graph?.components?.[ref.id]
  if (!inner || !data) return

  if (inner.type == 'compound') ((inner.state ??= {})[ref.port] ??= {}).data = data
  else inner.data = {...inner.data, ...data}
}


// A sibling write goes inward to the LEAF the element stands for, not to the
// endpoint the element names: it sets a port of that component the element does
// not itself drive (see ComponentGraph.setValue).  So this walks the same way
// the hoist resolved it -- through a nested compound's own element, and into a
// linked one's face for its expansion to carry deeper.
const pushWrites = (graph, ref, writes) => {
  const inner = graph?.components?.[ref.id]
  if (!inner || !writes) return

  if (inner.type == 'compound') {
    const next = elRef((inner.ui || []).find(u => u.state == ref.port))
    if (inner.data?.graph && next)
      return pushWrites(inner.data.graph, next, writes)
    return void (((inner.state ??= {})[ref.port] ??= {}).writes = writes)
  }

  for (const [port, v] of Object.entries(writes))
    Object.assign((inner.inputs ??= {})[port] ??= {}, v)
}


// Put that state back on the freshly expanded internals
function applyInner(graph, state) {
  for (const [key, {inputs, data}] of Object.entries(state || {})) {
    let comp = null
    let g    = graph

    for (const part of key.split('/')) {
      comp = g?.components?.[part]
      g    = comp?.data?.graph
    }

    if (!comp) continue

    for (const [port, v] of Object.entries(inputs || {})) {
      const dst = ((comp.inputs ??= {})[port] ??= {})
      if (v.value != undefined) dst.value = v.value
      if (v.midi  != undefined) dst.midi  = v.midi
    }

    if (data) comp.data = {...comp.data, ...data}
  }
}


// Expand `config` in place if it's a library reference, then recurse into any
// nested compound.  Returns false if a reference could not be resolved.
export function expandRefs(config) {
  let ok = true

  if (config.ref && !config.data) {
    const entry = libraries.get(config.ref)

    // Nothing to expand into: the library it names is not loaded.  Said on the
    // config rather than by the return alone, so what shows the component can
    // say which reference is dangling instead of drawing an empty box -- and
    // the reference itself is kept, so loading the library brings it back.
    if (!entry) {config._missing = true; return false}

    const face  = config.inputs || {}
    const state = config.state  || {}
    const full  = clean(entry)
    full.ref    = config.ref

    // An entry written before every face element had a name of its own carries
    // elements with a bare `ref`.  Name them here, by the same rule and so with
    // the same names the instance's own state was stored under -- otherwise the
    // loop below finds nothing to put back and the instance loses what was set
    // on it.
    normalizeCompound(full)

    for (const key of INSTANCE_KEYS)
      if (config[key] != undefined) full[key] = config[key]

    for (const ui of full.ui || [])
      if (ui.state && ui.ref) {
        pushData(full.data?.graph, elRef(ui), state[ui.state]?.data)
        pushWrites(full.data?.graph, elRef(ui), state[ui.state]?.writes)
      } else for (const ref of elRefs(ui))   // an input may feed several
        pushDown(full.data?.graph, ref, face[ui.input])

    // Projects written before element data lived on the face
    applyInner(full.data?.graph, config.inner)

    for (const key of Object.keys(config)) delete config[key]
    Object.assign(config, full)
  }

  for (const inner of Object.values(config.data?.graph?.components || {}))
    if (!expandRefs(inner)) ok = false

  return ok
}


// Shrink a linked compound back to what the project stores: its reference plus
// the instance's own state.  Everything the library defines -- the face, its
// size, the internals -- comes from the entry; what the interface can change
// is per element: a port's value in `inputs`, an element's data in `state`.
export function refConfig(config) {
  const out = {type: config.type, ref: config.ref}

  for (const key of INSTANCE_KEYS)
    if (config[key] != undefined) out[key] = config[key]

  const inputs = {}
  for (const [name, cfg] of Object.entries(config.inputs || {})) {
    const v = {}
    if (cfg.value != undefined) v.value = cfg.value
    if (cfg.midi  != undefined) v.midi  = cfg.midi
    if (Object.keys(v).length) inputs[name] = v
  }

  if (Object.keys(inputs).length) out.inputs = inputs

  // Element data (a wavetable choice, a curve's points) belongs to the element
  // it was set on, exactly like a port's value belongs to its port.  So does a
  // sibling write made through it -- a scope's window, set on a face whose
  // leaves the project does not store at all (see ComponentGraph.setValue).
  const state = {}
  for (const [name, cfg] of Object.entries(config.state || {})) {
    const out  = {}
    const data = ownData(cfg?.data)

    if (data)        out.data   = data
    if (cfg?.writes) out.writes = cfg.writes
    if (Object.keys(out).length) state[name] = out
  }

  if (Object.keys(state).length) out.state = state

  return out
}


// Swap a component's config in place, keeping its connections.  The delete
// must precede the re-added wires (see ungroupCompound).
const replaceCommands = (graph, id, config, desc) => {
  const cons = graph.connections.filter(c => c.srcID == id || c.dstID == id)
  const cmds = [['begin-block', desc], ['del-comp', id],
    ['add-comp', {id, config}]]

  for (const con of cons) cmds.push(['add-con', clean(con)])
  cmds.push(['end-block'])

  return cmds
}


// Detach a linked compound from its library: the library's internals move into
// the project and the reference is dropped, leaving an ordinary editable
// compound.  `from` remembers the source slot for Save to Library.
export function importCommands(graph, id) {
  const config = clean(graph.components[id])
  if (!config.ref || !expandRefs(config)) return null

  config.from = config.ref
  delete config.ref

  return replaceCommands(graph, id, config, 'import component')
}


// Re-resolve every instance of a library slot in `graph`, so an edit to the
// library reaches the project at once.  Instance state survives the round trip:
// refConfig captures geometry, name and face values, and expandRefs replays
// them against the new entry.  Wires to ports the edit removed are dropped.
export function relinkCommands(graph, ref, except) {
  const cmds = []

  for (const [id, comp] of Object.entries(graph.components))
    if (id != except && comp.ref?.lib == ref.lib && comp.ref?.name == ref.name)
      cmds.push(...replaceCommands(graph, id, refConfig(comp),
        `update ${ref.name}`))

  if (!cmds.length) return cmds

  return [['begin-block', `update ${ref.name}`], ...cmds, ['end-block']]
}


// Link a just-published compound to its library slot.  The library now holds
// this exact component, so the instance needs no values of its own.
export function linkCommands(graph, id, ref) {
  const old    = graph.components[id]
  const config = {type: 'compound', ref, name: ref.name}

  for (const key of INSTANCE_KEYS)
    if (key != 'name' && old[key] != undefined) config[key] = old[key]

  return replaceCommands(graph, id, config, 'link to library')
}


export default libraries
