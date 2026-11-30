// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where an edit's undo is reached from.
//
// There is one history for the project, and a panel editor is a VISIT in it:
// a hundred trims in the sample editor are a hundred entries, which Ctrl-Z in
// front of the editor steps one at a time and Ctrl-Z on the grid takes as one
// step (see ui/docEditor.js, engine/History.js).
//
// The wave editor was the one that did not.  It reports what it did to whatever
// holds the buffer, and the holder wrote each one straight to the project -- so
// trimming a sample filled the patch's history, and the editor's own Undo button
// and Ctrl-Z reached nothing at all (Joseph, 2026-09-13).
//
// The holder is also the FACE plot, and there the same commits -- a sample
// dropped on it, a take kept -- are the grid's and have to be undoable from
// there the moment they land.  One view, two scopes, which is `docScope`.
//
//   node test/docscope.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './lib/harness.js'
import {join} from 'path'
import {check, done} from './lib/check.js'

await installGlobals()

const w = p => join(WORK, p)
const {default: CompGraphHistory} = await import(w('engine/CompGraphHistory.js'))
const {bagPatch} = await import(w('engine/relink.js'))
const {appRoot}  = await import('./lib/appRoot.js')
// UI modules, which the work tree does not mirror -- taken from src, as the app
// runs them
const {default: editHost}  = await import('../src/ui/editHost.js')
const {default: docEditor} = await import('../src/ui/docEditor.js')

const json = v => JSON.stringify(v)
const same = (name, got, want) =>
  check(name, json(got) == json(want), json(got))

// The element's bag, which for a Sampler is the component's own (see
// uiElement.elDataPath)
const AT = ['data']

const graph = () => {
  const g = new CompGraphHistory()
  g.command('add-comp', {id: 'smp', config: {type: 'Sampler', x: 0, y: 0,
    data: {src: 'user:sample:a.wav', name: 'a', edits: [], params: {}}}})
  g.sink.clear()

  return g
}

const dataOf = g => g.graph.components.smp.data
const ops    = g => dataOf(g).edits.map(e => e.op)


// The two halves a Vue component merges, as SampleFace merges them: the view's
// own surface and the session over it, with what Vue would compute taken from
// the mixin itself (see ui/kinds/sample/SampleFace.vue)
const holder = (g, docScope) => {
  const h = {
    ...editHost.methods, ...docEditor.methods,
    editHost: null, docScope, editID: 'smp', editPort: undefined,
    docDesc: 'edit sample', $root: appRoot(g),

    get undoScope()    {return docEditor.computed.undoScope.call(h)},
    get hostUndoable() {return docEditor.computed.hostUndoable.call(h)},
  }

  docEditor.mounted.call(h)
  return h
}

const unmount = h => docEditor.beforeUnmount.call(h)


// What the editor reports: one more entry on the list the component replays onto
// its base (see ui/kinds/sample/SampleFace.onEdit, ui/kinds/sample/sampleBag.js)
const edit = (h, g, op) => {
  const {patch, inverse} =
    bagPatch(dataOf(g), AT, {edits: [...dataOf(g).edits, {op}]})
  h.hostEdit(patch, inverse, `${op} sample`)
}


// --- the editor, which owns a scope -----------------------------------------
console.log('an edit made in the editor')
{
  const g = graph()
  const h = holder(g, true)
  const e = () => g.sink.entries

  same('opening it is a visit over the sample', h.undoScope, ['smp:'])

  edit(h, g, 'trim')
  edit(h, g, 'normalize')

  same('lands on the sample', ops(g), ['trim', 'normalize'])
  check('...each a step of its own', e().length == 2,
    `${e().length} entries`)
  check('...made in the editor\'s visit', e().every(x => x.visit == h.visit.id))
  same('...each called what it did', e().map(x => x.desc),
    ['trim sample', 'normalize sample'])
  check('...and nothing laid down in the config', !('history' in dataOf(g)))

  h.hostUndo()
  same('an undo there steps one', ops(g), ['trim'])

  h.hostRedo()
  same('...and a redo puts it back', ops(g), ['trim', 'normalize'])

  // Closing the panel ends the visit, and the grid takes it as one
  unmount(h)
  same('from the grid it is one step, named for the editor',
    g.sink.undoDesc(['']), 'edit sample (2 changes)')

  g.sink.undo([''])
  same('...and undoing it takes the whole session back', ops(g), [])
}


// --- the face plot, which owns none ------------------------------------------
console.log('\nthe same commit on the face')
{
  const g = graph()
  const h = holder(g, false)

  edit(h, g, 'trim')

  same('lands on the sample just the same', ops(g), ['trim'])
  check('...with no visit opened for it',
    h.visit === undefined && g.sink.entries[0].visit === undefined)
  same('...so a step there means the grid', h.undoScope, [''])
  check('...which has it', h.hostUndoable)

  h.hostUndo()
  same('...and undoes it', ops(g), [])

  unmount(h)
}


done('docscope')
