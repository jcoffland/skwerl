// Component libraries: named collections of compound components that projects
// reference instead of copying, so editing a library reaches every project
// using it.  The default library ships in public/ and is read-only.
//
// A referenced ("linked") instance is a black box: the project and the UI hold
// only its face -- ref, geometry, name and its own port values.  expandRefs()
// turns that back into the full config the engine needs, writing the face
// values down to the inner ports.  Values only ever flow that way; the reverse
// happens once, when a component is published to a library.

const clean = o =>
  JSON.parse(JSON.stringify(o, (k, v) => k.startsWith('_') ? undefined : v))


// Instance-owned config keys; everything else comes from the library entry.
export const INSTANCE_KEYS = ['x', 'y', 'width', 'height', 'disabled', 'name']


const STORE_KEY = 'libraries'


// MIDI mappings belong to a setup, not to a component; a published entry drops
// them so every instance starts unmapped.
const stripMIDI = graph => {
  for (const comp of Object.values(graph?.components || {})) {
    for (const cfg of Object.values(comp.inputs || {})) delete cfg.midi
    stripMIDI(comp.data?.graph)
  }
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


  async loadDefault() {
    const url = import.meta.env.BASE_URL + 'default.skwerl-lib'
    const rsp = await fetch(url)
    if (!rsp.ok) throw new Error(`Failed to load ${url}: ${rsp.status}`)
    this.add(await rsp.json(), true)
  }


  add(lib, readOnly = false) {
    if (readOnly) this.builtins[lib.library] = JSON.stringify(lib)

    this.libs[lib.library] = {
      name: lib.library, readOnly, components: lib.components || {},
    }
  }


  get(ref) {return ref && this.libs[ref.lib]?.components[ref.name]}
  has(name) {return !!this.libs[name]}


  list() {
    return Object.values(this.libs)
      .map(l => ({name: l.name, readOnly: l.readOnly}))
      .sort((a, b) => a.name.localeCompare(b.name))
  }


  // Palette / tree entries: each library config with its ref attached.  These
  // keep their internals so previews render like a local compound.
  entries() {
    const out = []

    for (const lib of Object.values(this.libs))
      for (const [name, config] of Object.entries(lib.components))
        out.push({...clean(config), ref: {lib: lib.name, name}})

    return out
  }


  create(name) {
    if (this.libs[name]) throw new Error(`Library "${name}" already exists`)
    this.add({library: name, version: '1.0', components: {}})
    this.store()
  }


  // Removing a library that shadows a shipped one brings the shipped one back.
  remove(name) {
    delete this.libs[name]
    const builtin = this.builtins[name]
    if (builtin) this.add(JSON.parse(builtin), true)
    this.store()
  }


  // Publish a compound into a library slot.  Instance state is stripped; the
  // internals it carries -- with their current values -- become the defaults.
  publish(lib, name, config) {
    if (this.libs[lib]?.readOnly) throw new Error(`Library "${lib}" is read-only`)

    const entry = clean(config)
    entry.name  = name

    for (const key of ['ref', 'from', 'x', 'y', 'disabled']) delete entry[key]
    delete entry.data?.history
    stripMIDI(entry.data?.graph)
    stripNested(entry.data?.graph)

    this.libs[lib].components[name] = entry
    this.store()
  }


  delComponent(lib, name) {
    delete this.libs[lib]?.components[name]
    this.store()
  }


  toJSON(name) {
    const lib = this.libs[name]
    return {library: lib.name, version: '1.0', components: lib.components}
  }


  store() {
    const out = {}

    for (const lib of Object.values(this.libs))
      if (!lib.readOnly) out[lib.name] = this.toJSON(lib.name)

    localStorage.setItem(STORE_KEY, JSON.stringify(out))
  }


  // User libraries load after the shipped ones, so a same-named user library
  // shadows the shipped one -- that's how the default library gets edited.
  restore() {
    const data = localStorage.getItem(STORE_KEY)
    if (!data) return

    for (const lib of Object.values(JSON.parse(data))) this.add(lib)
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


// A leaf's own persistent data (a wavetable choice, a curve's points).
// `graph` is structure, not state, and `_` keys are caches.
const ownData = comp => {
  const out = {}

  for (const [key, value] of Object.entries(comp?.data || {}))
    if (key != 'graph' && key != 'history' && !key.startsWith('_'))
      out[key] = value

  return Object.keys(out).length ? out : null
}


// Walk an instance's internals against the library entry's and record what
// differs.  A linked instance has to carry everything the interface can
// change, and face input values alone don't cover it: a control mapped to the
// face without an external name (a select or button proxy) has nowhere else to
// live, and neither does component data.  Keyed by leaf path so nesting works.
function innerState(graph, base, path = '', out = {}) {
  for (const [id, comp] of Object.entries(graph?.components || {})) {
    const key   = path ? `${path}/${id}` : id
    const ref   = base?.components?.[id]
    const state = {}
    const vals  = {}

    for (const [port, cfg] of Object.entries(comp.inputs || {})) {
      const v = {}
      if (cfg.value != undefined && cfg.value !== ref?.inputs?.[port]?.value)
        v.value = cfg.value
      if (cfg.midi != undefined) v.midi = cfg.midi
      if (Object.keys(v).length) vals[port] = v
    }

    if (Object.keys(vals).length) state.inputs = vals

    const data = ownData(comp)
    if (data && JSON.stringify(data) != JSON.stringify(ownData(ref)))
      state.data = data

    if (Object.keys(state).length) out[key] = state
    innerState(comp.data?.graph, ref?.data?.graph, key, out)
  }

  return out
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
    if (!entry) return false

    const face  = config.inputs || {}
    const state = config.inner
    const full  = clean(entry)
    full.ref    = config.ref

    for (const key of INSTANCE_KEYS)
      if (config[key] != undefined) full[key] = config[key]

    for (const ui of full.ui || [])
      if (ui.refs)
        for (const [name, ref] of Object.entries(ui.refs))
          pushDown(full.data?.graph, ref, face[name])
      else if (ui.ref) pushDown(full.data?.graph, ui.ref, face[ui.input])

    // After the face values: this is the more complete record of the two
    applyInner(full.data?.graph, state)

    for (const key of Object.keys(config)) delete config[key]
    Object.assign(config, full)
  }

  for (const inner of Object.values(config.data?.graph?.components || {}))
    if (!expandRefs(inner)) ok = false

  return ok
}


// Shrink a linked compound back to what the project stores: its reference plus
// the instance's own state.  Face specs and internals come from the library,
// but everything the interface can change has to survive -- face port values
// in `inputs`, and anything else the instance holds in `inner`, diffed against
// the library entry so untouched settings still follow a library update.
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

  const inner = innerState(config.data?.graph,
    libraries.get(config.ref)?.data?.graph)
  if (Object.keys(inner).length) out.inner = inner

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
