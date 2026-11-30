// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Library entries by id (engine/Libraries.js): an entry is given one and keeps
// it through a publish over its slot, and an instance refers to it by that id
// -- so a library renamed under it still finds it.  A copy says where it came
// from as `{id, version}`, and an old one by names is read so.
//
//   node test/libids.js      (regenerate test/.work first: test/build.sh)
import 'fake-indexeddb/auto'
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'
import {check, same, done} from './lib/check.js'

await installGlobals()

const at = path => import(join(WORK, path))
const {default: registry} = await at('engine/MediaRegistry.js')
const {default: libraries, expandRefs, relinkCommands} =
  await at('engine/Libraries.js')

await registry.ready()

const entry = () => ({type: 'compound', name: 'Pad',
  data: {graph: {components: {}, connections: []}}, ui: []})

libraries.add({library: 'Mine', version: '1.0', components: {Pad: entry()}})
await new Promise(r => setTimeout(r, 50))


console.log('ids')
const id = libraries.libs.Mine.components.Pad.id
check('an entry from before ids is given one', !!id)

const stored = await registry.json('user:library/Mine')
same('...and its library is written with it', stored.components.Pad.id, id)
same('a reference by name reads back with it',
  libraries.refOf({lib: 'Mine', name: 'Pad'}), {lib: 'Mine', name: 'Pad', id})

await libraries.publish('Mine', 'Pad', entry())
same('publishing over the slot keeps it',
  libraries.libs.Mine.components.Pad.id, id)

await libraries.publish('Mine', 'Lead', entry())
const lead = libraries.libs.Mine.components.Lead.id
check('a new slot gets one of its own', lead && lead != id)


console.log('\nrenamed')
{
  // As a library is renamed on import, when its name is one of the app's own
  const lib = libraries.toJSON('Mine')
  delete libraries.libs.Mine
  libraries.add({...lib, library: 'Mine (local)'})

  const ref = {lib: 'Mine', name: 'Pad', id}
  check('an instance still finds its entry', libraries.get(ref) ==
    libraries.libs['Mine (local)'].components.Pad)

  const config = {type: 'compound', ref: {...ref}}
  same('...expands', expandRefs(config), [])
  same('...a copy from it by id and version', Object.keys(config.from),
    ['id', 'version'])
  same('...its id', config.from.id, id)
  check('...no reference kept', !config.ref)

  check('a reference without an id is not found by it', !libraries.get(
    {lib: 'Mine', name: 'Pad'}))

  const old = {type: 'compound', data: {graph: {components: {},
    connections: []}}, from: {lib: 'Mine (local)', name: 'Pad', hash: '1'}}
  expandRefs(old)
  same('a copy written by names is read by id', old.from, {id, version: '1'})

  const graph = {components: {a: {type: 'compound', from: {id, version: '1'}}},
    connections: []}
  check('an edit reaches a copy, by id',
    relinkCommands(graph, {lib: 'Mine (local)', name: 'Pad'}).length)
  same('...and only the one it is', relinkCommands(graph,
    {lib: 'Mine (local)', name: 'Lead', id: lead}), [])
}


done('libids')
