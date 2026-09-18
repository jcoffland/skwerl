// Which stack an edit lands on.
//
// A sub-editor keeps its own: a hundred trims in the sample editor are a hundred
// entries on the SAMPLE and one on the project, so Ctrl-Z in front of the editor
// steps the work you can see and Ctrl-Z on the grid steps the patch (see
// ui/docEditor.js).
//
// The wave editor was the one that did not.  It reports what it did to whatever
// holds the buffer, and the holder wrote each one straight to the project -- so
// trimming a sample filled the patch's history, and the editor's own Undo button
// and Ctrl-Z reached nothing at all (Joseph, 2026-09-13).
//
// The holder is also the FACE plot, and there the same commits -- a sample
// dropped on it, a take kept -- are the project's and have to be undoable from
// the grid the moment they land.  One view, two scopes, which is `docScope`.
//
//   node test/docscope.js       (regenerate test/.work first: test/build.sh)
import {installGlobals, WORK} from './lib/harness.js'
import {join} from 'path'
import {reactive, isProxy} from 'vue'
import {check, done} from './lib/check.js'

await installGlobals()

const w = p => join(WORK, p)
const {default: CompGraphHistory} = await import(w('engine/CompGraphHistory.js'))
const {bagPatch} = await import(w('engine/relink.js'))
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
  g.clearHistory()

  return g
}

const dataOf = g => g.graph.components.smp.data
const ops    = g => dataOf(g).edits.map(e => e.op)
const step   = g => g.undo((c, d) => g.command(c, d))


// The two halves a Vue component merges, as WaveformPlot merges them: the view's
// own surface and the session over it, with what Vue would compute spelled out
// (see ui/WaveformPlot.vue).
const holder = (g, docScope) => {
  const h = {
    ...editHost.methods, ...docEditor.methods,
    $options: {name: 'WaveformPlot'},
    editHost: null, docScope, histMax: 100,
    compID: 'smp', port: undefined, editID: 'smp', editPort: undefined,
    opened: null, dirty: false, store: null,

    $root: {
      command: (c, d) => g.command(c, d),
      undo:    () => step(g),
      redo:    () => g.redo((c, d) => g.command(c, d)),
      get undoState() {return g.undoState},
      modified: false, storeProject() {},
    },

    get stack()    {return h.docScope ? h.docBag?.history ?? null : null},
    get docBag()   {return dataOf(g)},
    get docStamp() {return json(h.docFields())},
    get hostUndoable() {
      return h.docScope ? !!h.stack?.undo?.length : h.$root.undoState.canUndo
    },

    docDesc: 'edit sample',

    docFields() {
      const {src = null, name = null, edits = null, params = null} = dataOf(g)
      return JSON.parse(json({src, name, edits, params}))
    },

    docOpen() {return h.docFields()},
    docExit(was) {return bagPatch(was, AT, h.docFields())},
  }

  return h
}


// What the editor reports: one more entry on the list the component replays onto
// its base (see ui/WaveformPlot.onEdit)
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

  edit(h, g, 'trim')
  edit(h, g, 'normalize')

  same('lands on the sample', ops(g), ['trim', 'normalize'])
  check('...on the editor\'s own stack', dataOf(g).history.undo.length == 2,
    `${dataOf(g).history.undo.length} entries`)
  check('...and on nothing of the project\'s', !g.undoState.canUndo,
    json(g.undoState))

  h.hostUndo()
  same('an undo there steps that stack', ops(g), ['trim'])
  check('...and still leaves the project alone', !g.undoState.canUndo)

  h.hostRedo()
  same('...and a redo puts it back', ops(g), ['trim', 'normalize'])

  // Closing the panel, which is where the session becomes one project entry
  h.docPush()
  check('leaving lays down ONE entry', g.history.undo.length == 1,
    `${g.history.undo.length} entries`)
  check('...named for the session', g.undoState.undoDesc == 'edit sample',
    g.undoState.undoDesc)

  // Stamped at the push and read at the next mount, which is where a stack left
  // over from a sample that has since moved is thrown away
  check('...and the stack is stamped for what it describes',
    dataOf(g).history.key == h.docStamp)

  step(g)
  same('...and undoing it takes the whole session back', ops(g), [])

  clearTimeout(h.store)
}


// --- the face plot, which owns none ------------------------------------------
console.log('\nthe same commit on the face')
{
  const g = graph()
  const h = holder(g, false)

  edit(h, g, 'trim')

  same('lands on the sample just the same', ops(g), ['trim'])
  check('...straight onto the project\'s stack', g.undoState.canUndo,
    json(g.undoState))
  check('...with no session stack laid down at all', !dataOf(g).history,
    json(dataOf(g).history))
  check('...and a step there means the project', h.hostUndoable)

  h.hostUndo()
  same('...which undoes it', ops(g), [])

  // Nothing to push: there was no session to close
  check('leaving lays down nothing', !h.docPush())

  clearTimeout(h.store)
}


// --- what a patch value may be ----------------------------------------------
// The session stack lives in the component's own config.data, and a drag copy
// structured-clones the whole component (see components/DragGridAction.js).  A
// patch value read straight off the reactive graph -- the note a delete puts
// back -- is a Vue proxy, and one of those on the stack made the component
// impossible to copy: "#<Object> could not be cloned" (Joseph, 2026-09-13).
console.log('\na patch value read off the reactive graph')
{
  const g    = graph()
  const h    = holder(g, true)
  const live = reactive(g.graph.components.smp)

  // The shape PianoRollEditor.deleteNotes had: the inverse carries the thing
  // being removed, read back out of the graph
  h.hostEdit([['set', [...AT, 'edits'], []]],
    [['set', [...AT, 'edits'], live.data.edits]], 'undo an edit')

  const put = dataOf(g).history.undo[0].inverse[0][2]
  check('the stack takes a copy, not the proxy', !isProxy(put), json(put))

  let copied = true
  try {structuredClone(g.graph.components.smp)} catch (e) {copied = e.message}
  check('...so the component can still be copied', copied === true, copied)

  clearTimeout(h.store)
}


done('docscope')
