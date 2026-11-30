// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Component libraries: named collections of compound components.  A project
// using one -- and an entry using another -- holds a COPY of it, which records
// where it came from as a carried document does: `from: {id, version}`, the
// entry's id and a hash of what it was.  So a library changing never changes a
// song under its author; Upgrade brings the entry as it is now (see
// docs/Storage.md, Copies and Upgrade).
//
// A reference, `{type: 'compound', ref: {lib, name, id}}`, is a request for a
// copy and never kept: what the palette places, what Upgrade asks for, and
// what a file from before copies holds.  expandRefs() turns it into the copy,
// writing the instance's face values down to the inner ports; the audio it
// uses comes with it in the table (see blobTable.js).  The id finds the entry
// whatever its library or it is called now; the names are for a reference
// written before there were ids.

import registry, {parse, format} from './MediaRegistry.js'
import media    from './MediaLibrary.js'
import {elRefs, elRef, elBinds, normalizeCompound} from './Compound.js'
import {faceOwn, faceStrip, hoistConfig, mapFor} from './CompoundMap.js'
import {upgradeConfig, fixBanks} from './upgrade.js'
import {SOURCES, OWNED} from './portConfig.js'
import {layoutOf}      from './layout.js'
import {unpackLibrary} from './projectFile.js'
import {installBlobs} from './mediaCarry.js'
import {learn, blobs}      from './Carried.js'
import {writeTables, tableFor} from './blobTable.js'
import {namesBy}            from './helpRef.js'
import {saved, savedJSON, withClass} from './saved.js'


// What an INSTANCE of a library entry keeps of its own; everything else comes
// from the entry, so every instance of it looks the same.
//
// Its BOX is one of them and is merged rather than replaced: where it sits is
// always the instance's, and how big it is is the entry's until the instance
// was resized (see engine/layout.js).
export const INSTANCE_KEYS = ['disabled', 'name']


const KIND = 'library'


// What is kept beside an entry, in the user's own storage and never in the
// library file: its saved versions, `<lib>/.<name>~<stamp>`, and a record of
// its last save, `<lib>/.<name>.undo` -- when, a hash of what was saved, and
// the undo history of the edit that saved it.  Beside and not inside, so a
// copy of the entry -- an Import, a drag, a Save to Library from the grid --
// carries none of it (see docs/Undo_and_Versions.md).
const part     = s => String(s).replace(/\//g, '-')
const entryAt  = (lib, name) => `${part(lib)}/${part(name)}`
const undoAt   = (lib, name) => `${part(lib)}/.${part(name)}.undo`

// Which saved entry a record belongs to.  An undo history is only good against
// the state it ends in, and the entry can change without it: restored,
// published over from the grid, or its file edited by hand.
const hashOf = s => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++)
    h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}


// A control mapping belongs to a setup, not to a component; a published entry
// drops them -- its own face inputs included -- so every instance starts
// unmapped.
const stripMappings = config => {
  for (const cfg of Object.values(config?.inputs || {}))
    for (const key of SOURCES) delete cfg[key]

  for (const comp of Object.values(config?.data?.graph?.components || {}))
    stripMappings(comp)
}


class Libraries {
  constructor() {
    this.libs = {}
    this.ids  = new Map     // entry id -> {lib, name}
  }


  // Every library file under the media root is one of the app's own, the same
  // way every wavetable there is.  Dropping one in adds it.  In DEV they are
  // writable and an edit rewrites the file, because that file is source -- see
  // `store`, and server/MediaServer for the other half.
  async loadBuiltins() {
    for (const item of await registry.list({source: 'disk', kind: 'library'}))
      this.add(await registry.json(item.uri), true, parse(item.uri).path)
  }


  // `file` is where it came from and where it goes back to: the path under the
  // media root for a shipped library, the storage key for a user's own.  Kept
  // because the two can disagree -- see `restore`.
  add(lib, builtin = false, file = null) {
    // A library file is as old as what wrote it.  The whole ENTRY, not just
    // its internals: an entry is a component config like any other, and its
    // own face is as old as the rest of it -- an element there needing a
    // conversion was reached nowhere else (see upgrade.fixXYPad).
    for (const entry of Object.values(lib.components || {}))
      upgradeConfig(entry)

    learn(lib)
    this.libs[lib.library] = {name: lib.library, builtin, file,
      components: lib.components || {}, blobs: lib.blobs ?? {}}

    // An entry from before there were ids is given one, and the file written
    // with it -- where it can be: a library that cannot be written would mint
    // a new id every session, which is no id at all
    let minted = false
    for (const [name, entry] of Object.entries(lib.components || {})) {
      if (!entry.id && this.writable(lib.library)) {
        entry.id = crypto.randomUUID()
        minted   = true
      }
      this.note(lib.library, name)
    }

    if (minted) this.store(lib.library)
  }


  note(lib, name) {
    const id = this.libs[lib]?.components[name]?.id
    if (id) this.ids.set(id, {lib, name})
  }


  // By id where the reference has one and it is still here, else by name
  get(ref) {
    const at = ref?.id && this.ids.get(ref.id)
    const by = at && this.libs[at.lib]?.components[at.name]?.id == ref.id
      ? at : ref

    return by && this.libs[by.lib]?.components[by.name]
  }


  // What a reference reads as now: its entry's library, name and id
  refOf(ref) {
    const at = ref?.id && this.ids.get(ref.id)
    if (at && this.libs[at.lib]?.components[at.name]?.id == ref.id)
      return {...at, id: ref.id}

    const id = ref && this.libs[ref.lib]?.components[ref.name]?.id
    return id ? {lib: ref.lib, name: ref.name, id} : ref
  }


  has(name) {return !!this.libs[name]}
  mine(name) {return !!this.libs[name] && !this.libs[name].builtin}


  list() {
    return Object.values(this.libs)
      .map(l => ({name: l.name, builtin: l.builtin})).sort((a, b) => a.name.localeCompare(b.name))
  }


  // Palette / tree entries: each library config with its ref attached.  These
  // keep their internals, and publish their face from them (see hoistConfig),
  // so a preview renders exactly as the instance will.
  entries() {
    const out = []

    for (const lib of Object.values(this.libs))
      for (const [name, config] of Object.entries(lib.components)) {
        const entry = withClass(saved(config))
        normalizeCompound(entry)
        out.push({...hoistConfig(entry),
          ref: {lib: lib.name, name, id: config.id}})
      }

    return out
  }


  // What a library of the user's own may be called: not the name of one of the
  // app's own, which it would otherwise REPLACE.  That is what a shadow did,
  // and a shadow hid every later change to the file it was copied from -- the
  // two Wavetable entries added to `default` were invisible to anyone who had
  // ever edited one of its components.
  //
  // Given the `file` it is kept in, not the name of another of the user's own
  // either: one carried in by a project is not the one already here.
  ownName(name, file = null) {
    const lib = this.libs[name]
    if (!lib || !lib.builtin && (file == null || lib.file == file)) return name

    const at = i => !lib.builtin ? `${name} ${i}`
      : `${name} (local${i > 1 ? ' ' + i : ''})`
    let i = lib.builtin ? 1 : 2
    while (this.libs[at(i)]) i++

    return at(i)
  }


  // An imported library file: validate, take it in, keep it
  open(lib) {
    if (!lib?.library || !lib.components)
      throw new Error('Not a component library')

    lib.library = this.ownName(lib.library)
    this.add(lib)
    this.store(lib.library)

    return lib.library
  }


  create(name) {
    if (this.libs[name]) throw new Error(`Library "${name}" already exists`)
    this.add({library: name, version: '1.0', components: {}})
    this.store(name)
  }


  // A user's own library, taken away.  A shipped one is never removed from
  // here: it is a file in the app's own tree, and deleting source is not
  // something the app does to itself.
  remove(name) {
    const lib = this.libs[name]
    if (!lib || lib.builtin) return

    const uri = this.uri(name)
    for (const [entry, config] of Object.entries(lib.components)) {
      this.ids.delete(config.id)
      this.dropEntry(name, entry)
    }
    delete this.libs[name]
    registry.remove(uri).catch(e =>
      console.log(`Could not remove library ${name}: ${e.message}`))
  }


  // Where a user's own library is kept
  uri(name) {return format('user', KIND, this.libs[name]?.file ?? name)}


  // A shipped library is writable in DEV, and editing one rewrites the file it
  // shipped in -- exactly as laying out a class face writes `src/faces` (see
  // store, server/MediaServer).  It used to be copied into the user's storage
  // instead, under the same name, where it shadowed the file it came from: the
  // edit never reached the source, and everything ADDED to that source
  // afterwards was invisible from then on.
  writable(name) {
    const lib = this.libs[name]
    return !!lib && (!lib.builtin || !!import.meta.env?.DEV)
  }


  // Publish a compound into a library slot.  Instance state is stripped; the
  // internals it carries -- with their current values -- become the defaults.
  // Returns the write, so the caller can wait for it: what links a component to
  // a slot takes its internals out of the project, and doing that before the
  // slot is durable is how a component gets lost (see App.saveToLibrary).
  //
  // `undo` is the edit's history, serialized, where it came from editing the
  // entry itself (see App.saveLibEdit): it is what opening the entry again
  // resumes.
  publish(lib, name, config, undo = null) {
    if (!this.writable(lib))
      throw new Error(`Library "${lib}" is read-only`)

    const entry = saved(config)
    entry.name  = name

    // Instance state, not the component's.  `writes` is here because a LINKED
    // instance is expanded before it is published (see App.saveToLibrary), and
    // the expansion has already put those values on the leaves this entry
    // stores -- keeping the record too would be a second copy of them, stale
    // the moment the entry's own internals are edited.
    for (const key of ['ref', 'from', 'disabled', 'writes']) delete entry[key]

    // The slot's id, which every instance of it refers to; a new one for a
    // new slot
    entry.id = this.libs[lib]?.components[name]?.id ?? crypto.randomUUID()

    // An entry keeps the SIZE it was designed at and none of the placement:
    // where the instance it was published from happened to sit says nothing
    // about the next one (see engine/layout.js)
    const box = layoutOf(entry)
    if (box.width || box.height)
      entry.layout = {width: box.width, height: box.height}
    else delete entry.layout
    stripMappings(entry)

    return this.putEntry(lib, name, entry, undo)
  }


  // An entry written into its slot, what it replaces kept as a version first
  // and the save recorded.  Only once the library is durable: a version or a
  // history of a save that did not happen would be one of nothing.
  async putEntry(lib, name, entry, undo = null) {
    const was = this.libs[lib].components[name]
    this.libs[lib].components[name] = entry
    this.note(lib, name)

    const wrote = await this.store(lib)
    if (!wrote) return wrote

    try {
      if (was) await this.keepEntry(lib, name, was)

      const hash = hashOf(JSON.stringify(entry))
      await registry.write(KIND, undoAt(lib, name),
        `{"saved":${Date.now()},"hash":${hash},"undo":${undo ?? 'null'}}`)

    } catch (e) {console.log(`Could not keep ${name}'s history: ${e.message}`)}

    return wrote
  }


  // Its saved versions are listed and restored by this (see MediaRegistry)
  entryURI(lib, name) {return format('user', KIND, entryAt(lib, name))}


  async record(lib, name) {
    try {
      return JSON.parse(await registry.store().load(KIND, undoAt(lib, name)))
    } catch (e) {return null}
  }


  // What an entry was, stamped with when it was saved.  An entry saved before
  // there were records has no time of its own, so it is stamped as it goes.
  async keepEntry(lib, name, entry) {
    const stamp = (await this.record(lib, name))?.saved ?? Date.now()

    await registry.addVersion(KIND, entryAt(lib, name), stamp,
      () => JSON.stringify(entry), undefined, 'user')
  }


  // The history the entry was last saved with, while it is still the entry
  // that save left
  async undoOf(lib, name) {
    const rec   = await this.record(lib, name)
    const entry = this.libs[lib]?.components[name]

    return rec?.undo && entry && rec.hash == hashOf(JSON.stringify(entry))
      ? rec.undo : null
  }


  // A saved version as the tree shows an entry (see entries), to be opened in
  // the editor -- which is where it can be saved back (see App.entryHistory)
  //
  // What it carries is learned as it is read, and not kept on the entry
  async versionOf(lib, name, version) {
    const {blobs: b, ...entry} = saved(JSON.parse(
      await registry.store().load(KIND, version.path)))
    learn({blobs: b})
    withClass(entry)
    normalizeCompound(entry)
    return {...hoistConfig(entry), ref: this.refOf({lib, name})}
  }


  // ...and what it is now, to head that list.  An entry saved before there
  // were records has no time of its own.
  async current(lib, name) {
    const entry = this.libs[lib]?.components[name]
    return entry && {stamp: (await this.record(lib, name))?.saved,
      size: JSON.stringify(entry).length}
  }


  // ...and all of what is kept beside one, when it goes
  async dropEntry(lib, name) {
    try {
      await registry.remove(this.entryURI(lib, name))
      await registry.store().remove(KIND, undoAt(lib, name))
    } catch (e) {console.log(`Could not drop ${name}'s history: ${e.message}`)}
  }


  delComponent(lib, name) {
    if (!this.writable(lib)) return false
    this.ids.delete(this.libs[lib].components[name]?.id)
    delete this.libs[lib].components[name]
    this.dropEntry(lib, name)
    return this.store(lib)
  }


  // ...with what its entries carry, as they are now
  toJSON(name) {
    const lib = this.libs[name]
    const out = writeTables({library: lib.name, version: '1.0',
      components: lib.components, blobs: lib.blobs},
      {blob: hash => blobs.info.get(hash)})

    lib.blobs = out.blobs ?? {}
    return out
  }


  // What an entry is now, as a copy of it records it
  entryHash(ref) {
    const entry = this.get(ref)
    return entry ? String(hashOf(savedJSON(entry))) : null
  }


  // Where the library goes back to: its own file under `media/libraries` if it
  // came from there, the user's storage if it is the user's own.  A shipped
  // library is the app's source, so an edit in DEV writes THAT -- there is no
  // second copy anywhere for the two to drift apart.
  //
  // The written path when it landed on disk, else true; false if it did not.  A
  // sync caller cannot wait for the answer, so the failure is logged here as
  // well: what publishes has to know, since a slot that was not written is a
  // slot nothing may be linked to.
  async store(name) {
    if (!this.writable(name)) return false
    const lib  = this.libs[name]
    const json = JSON.stringify(this.toJSON(name), null, lib.builtin ? 2 : 0)

    try {
      // The one write that does not go through the registry: a shipped library
      // is source, and rewriting it is a developer editing the tree rather than
      // anything the app does with storage (see docs/Storage.md)
      if (lib.builtin) return await media.save(KIND, lib.file, json)

      // ...and one the user did not ask for, so no overwrite to confirm: the
      // slot is this library and it already exists.  What it was is kept as a
      // version, as a project's is (see MediaRegistry.write).
      await registry.write(KIND, lib.file ?? name, json)
      return true

    } catch (e) {
      console.log(`Could not store library ${name}: ${e.message}`)
      return false
    }
  }


  // The user's own libraries, on top of the app's.  An old shadow -- one named
  // after an app library -- keeps what was saved into it and comes back under a
  // name of its own (see ownName), so it can be looked at and removed like any
  // other library instead of standing in for the file it was copied from.
  //
  // One imported as it was exported may be the container carrying media (see
  // mediaCarry), whose media goes in first.
  async restore() {
    for (const item of (await registry.store().list(KIND)).files)
      await this.load(item.path)
  }


  // Entries that use other entries hold copies of them, as a project does
  // (Joseph, 2026-11-07).  One written while they were links is made so once
  // every library is here -- what it uses first, so the copy is of that as it
  // will stay -- and its library kept.
  async settle() {
    const done = new Set, changed = new Set

    const settle = (lib, name) => {
      const entry = this.libs[lib]?.components[name]
      if (!entry || done.has(entry)) return
      done.add(entry)

      const refs = refsIn(entry)
      if (!refs.length) return

      for (const ref of refs) {
        const at = this.refOf(ref)
        settle(at?.lib, at?.name)
      }
      expandRefs(entry)
      changed.add(lib)
    }

    for (const [lib, {components}] of Object.entries(this.libs))
      for (const name of Object.keys(components)) settle(lib, name)

    for (const lib of changed) await this.store(lib)
  }


  // One of the user's own, from where it is kept, at startup.  A name it had
  // to give up is written back, so the next load does not have to decide
  // again.
  //
  // Anything else kept under the kind -- a holder of an entry's versions, as
  // a pull can bring one back -- is not loaded, and never written over
  async load(file) {
    const {lib, blobs} =
      await unpackLibrary(await registry.store().load(KIND, file))
    if (!lib?.library || !lib.components)
      return console.log(`${file}: not a component library`)

    await installBlobs(blobs)
    const was = lib.library
    lib.library = this.ownName(was, file)
    this.add(lib, false, file)

    if (lib.library != was) {
      console.log(`There is a library "${was}" already; ` +
        `this one is now "${lib.library}"`)
      await this.store(lib.library)
    }
  }
}


const libraries = new Libraries
namesBy(id => libraries.ids.get(id))


// The references inside a compound, not inside what they refer to
const refsIn = (config, out = []) => {
  for (const inner of Object.values(config.data?.graph?.components ?? {}))
    inner.ref ? out.push(inner.ref) : refsIn(inner, out)
  return out
}


// Write an instance's face value and control mappings DOWN to the inner port
// its face element refs.  A nested compound face takes it the same way -- its
// own expand then carries the value deeper.
//
// This is what a face port that is another name for the leaf needs: the leaf is
// rebuilt from the entry, so nothing else would carry what the instance set.
// A face port of its OWN keeps it instead (see keepOnFace): pushed down, an
// external depth landed ON the compound's internal one -- overwriting what the
// entry's author wired, and then applied a second time by the port in front of
// it -- so a library instance modulated from outside sounded nothing like the
// same patch built in place.
const pushDown = (graph, ref, src) => {
  const inner = graph?.components?.[ref.id]
  if (!inner || !src) return

  copyOwned(src, (inner.inputs ??= {})[ref.port] ??= {})
}


// ...and a face port of its OWN keeping it: the declaration the entry
// publishes, with what the instance owns of it put back on top.
const keepOnFace = (config, name, src) => {
  if (src) copyOwned(src, (config.inputs ??= {})[name] ??= {})
}


// What an instance owns of a port, moved to where it is set.  OWNED itself, not
// a list of its own: this is the same question a strip splice and a component
// rebuild ask, and the answer has to be the same one (see portConfig.OWNED).
const copyOwned = (src, dst) => {
  for (const key of OWNED)
    if (src[key] != undefined) dst[key] = src[key]
  return dst
}


// Element data goes inward the way a value does: to the endpoint the element
// maps to.  A nested compound takes it on its own element, and its expansion
// carries it deeper.
//
// An instance saved before its leaf's data changed shape is that old shape
// merged onto the entry's new one, which only the leaf's class can recognize --
// the instance stores the bag without saying whose it is (see faceOwn).
const pushData = (graph, ref, data) => {
  const inner = graph?.components?.[ref.id]
  if (!inner || !data) return

  if (inner.type == 'compound') ((inner.state ??= {})[ref.port] ??= {}).data = data
  else {
    inner.data = {...inner.data, ...data}
    fixBanks(inner)
  }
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
    return void ((inner.writes ??= {})[ref.port] = writes)
  }

  for (const [port, v] of Object.entries(writes))
    Object.assign((inner.inputs ??= {})[port] ??= {}, v)
}


// A copy's source as written before it was `{id, version}`: found by its
// names where it had no id
const fromOf = f => f.lib == undefined ? f
  : {id: f.id ?? libraries.refOf(f)?.id, version: f.hash ?? null}


// An empty compound in place of a reference whose entry is nowhere, named for
// what it was, so it is seen and removed (Joseph, 2026-11-07)
const missingCompound = c => ({type: 'compound',
  name: `Missing: ${c.ref.lib}/${c.ref.name}`,
  ...c.layout ? {layout: {x: c.layout.x, y: c.layout.y}} : {},
  data: {graph: {components: {}, connections: []}}})


// Expand `config` in place if it is a library reference -- into a copy of the
// entry, `from` it at what it is now -- then recurse into any nested
// compound.  Returns the references that could not be found, by name.
export function expandRefs(config, missing = []) {
  if (config.from) config.from = fromOf(config.from)

  if (config.ref) {
    // Under the names it has now, which a rename may have changed
    config.ref = libraries.refOf(config.ref)
    const entry = libraries.get(config.ref)

    if (!entry) {
      missing.push(`${config.ref.lib}/${config.ref.name}`)
      const empty = missingCompound(config)
      for (const key of Object.keys(config)) delete config[key]
      return Object.assign(config, empty), missing
    }

    // Everything the instance owns, by the one rule that says what that is --
    // asked BEFORE the entry replaces the config, since that is what wipes it
    // (see CompoundMap.faceOwn)
    const own  = faceOwn(config)
    const full = withClass(saved(entry))
    full.from  = {id: entry.id, version: libraries.entryHash(config.ref)}
    delete full.id

    // An entry written before every face element had a name of its own carries
    // elements with a bare `ref`.  Name them here, by the same rule and so with
    // the same names the instance's own state was stored under -- otherwise the
    // loop below finds nothing to put back and the instance loses what was set
    // on it.
    normalizeCompound(full)

    for (const key of INSTANCE_KEYS)
      if (config[key] != undefined) full[key] = config[key]

    full.layout = {...layoutOf(full), ...layoutOf(config)}

    // Where each face port's state belongs, by the rule the worker builds the
    // face with -- the same one, asked of the same map: a control over a
    // knob's port is a port of its OWN and keeps what the instance set on it;
    // everything else IS the leaf's port, and the leaf is rebuilt from the
    // entry, so what the instance set has to be written down onto it (see
    // CompoundMap.faceInput).
    const {map, comps} = mapFor(full)

    for (const ui of full.ui || [])
      if (ui.state && ui.ref) {
        pushData(full.data?.graph, elRef(ui), own.data[ui.state])
        pushWrites(full.data?.graph, elRef(ui), own.writes[ui.state])
      } else for (const b of elBinds(ui)) {  // an element may bind several...
        if (b.dir == 'input' &&
            map.faceInput('self', full, b.name, comps).own) {
          keepOnFace(full, b.name, own.inputs[b.name])
          continue
        }

        for (const ref of elRefs(b))         // ...and an input feed several
          pushDown(full.data?.graph, ref, own.inputs[b.name])
      }

    // A sibling value goes down AND stays: nothing on the leaf records that a
    // value arrived through a face element, so the push alone leaves the next
    // save with nothing to write.  Element data needs no such thing -- the hoist
    // republishes it off the leaf that was just given it (see faceOwn, and
    // CompoundMap.hoistFace, where `data` comes back and `writes` does not).
    if (Object.keys(own.writes).length) full.writes = own.writes

    // ...and the audio it uses, known here from now on
    const lib = libraries.libs[config.ref.lib]
    learn({blobs: tableFor({components: {full}}, hash => lib?.blobs?.[hash])})

    for (const key of Object.keys(config)) delete config[key]
    Object.assign(config, full)
  }

  for (const inner of Object.values(config.data?.graph?.components || {}))
    expandRefs(inner, missing)

  return missing
}


// A copy shrunk to a request for the entry again: its reference plus the
// instance's own state, which is what Upgrade asks expandRefs for.  Everything
// the library defines -- the face, its size, the internals -- comes from the
// entry; what the interface can change is exactly what faceOwn names, which is
// the same list a local compound's save keeps and the same list an expansion
// puts back.
export function refConfig(config) {
  const out = {type: config.type, ref: config.ref}

  for (const key of INSTANCE_KEYS)
    if (config[key] != undefined) out[key] = config[key]

  if (config.layout) out.layout = {...config.layout}

  const own = faceOwn(config)

  if (Object.keys(own.inputs).length) out.inputs = own.inputs
  if (Object.keys(own.writes).length) out.writes = own.writes

  // Element data (a wavetable choice, a curve's points) belongs to the element
  // it was set on, exactly like a port's value belongs to its port
  const state = {}
  for (const [name, data] of Object.entries(own.data)) state[name] = {data}

  if (Object.keys(state).length) out.state = state

  return out
}


// Swap a component's config in place, keeping its connections.  The delete
// must precede the re-added wires (see ungroupCompound).
// One component becoming another under the same id: its wires are taken off
// with it and put back on what replaced it, all in one block, so it is one undo
// step.  `pre` is whatever has to happen inside that block first -- the room a
// bigger replacement needs (see Grid.replaceComponent).
//
// What the new component is CALLED is its own.  A name defaults to the class's
// or the library entry's, so carrying the old one across leaves a Phaser called
// Filter and a compound wearing the name of the one it replaced.
export const replaceCommands = (graph, id, config, desc, pre = []) => {
  const cons = graph.connections.filter(c => c.srcID == id || c.dstID == id)
  const cmds = [['begin-block', desc], ...pre, ['del-comp', id],
    ['add-comp', {id, config}]]

  for (const con of cons) cmds.push(['add-con', saved(con)])
  cmds.push(['end-block'])

  return cmds
}


// Whether Upgrade would change it: a copy of an entry that has changed since
// A copy stamped before a save kept only a class component's own
// (2026-11-08), by a hash of its entry as a save wrote it then: current with
// it then is current with it now.  Upgrade code: goes once his projects are
// saved again.
const wasHash = entry => String(hashOf(JSON.stringify(entry, (k, v) =>
  k.startsWith('_') || k == 'pub' ? undefined
    : v?.type == 'compound' ? faceStrip(v) : v)))

export function restamp(config) {
  const entry = config?.from?.version && libraries.get(config.from)
  if (entry && config.from.version == wasHash(entry))
    config.from.version = libraries.entryHash(config.from)
}


export const upgradable = comp => !!comp?.from?.id &&
  !!libraries.get(comp.from) &&
  comp.from.version != libraries.entryHash(comp.from)


// Copies brought up to their entries as they are now -- Upgrade, of the
// project's own components and compounds and nothing inside them (Joseph,
// 2026-11-06).  Instance state survives: refConfig keeps geometry, name and
// face values, and expandRefs replays them against the entry.  Wires to ports
// the entry no longer has are dropped.
export function upgradeCommands(graph, ids, desc = 'upgrade') {
  const cmds = []

  for (const id of ids) {
    const comp = graph.components[id]
    if (!upgradable(comp)) continue
    cmds.push(...replaceCommands(graph, id,
      refConfig({...comp, ref: libraries.refOf(comp.from)}), desc))
  }

  return cmds.length ? [['begin-block', desc], ...cmds, ['end-block']] : cmds
}


// ...every copy of one slot, but `except`: what an edit of the entry brings
// the project it was made in
export function relinkCommands(graph, ref, except) {
  const entry = libraries.refOf(ref)?.id
  return upgradeCommands(graph, Object.keys(graph.components).filter(id =>
    id != except && entry && graph.components[id].from?.id == entry),
    `update ${ref.name}`)
}


// A compound just saved to a library slot, a copy of it from now on
export function linkCommands(graph, id, ref) {
  ref = libraries.refOf(ref)
  const config = saved(graph.components[id])
  config.from  = {id: ref.id, version: libraries.entryHash(ref)}

  return replaceCommands(graph, id, config, 'save to library')
}


export default libraries
