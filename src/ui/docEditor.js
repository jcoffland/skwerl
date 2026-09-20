import {toRaw}  from 'vue'
import editHost from './editHost.js'

// A second undo scope, for an editor that owns a document.
//
// A hundred note edits in the piano roll are a hundred entries on the PATTERN
// and one on the project, pushed on the way out: fine-grained from inside, a
// single step from outside, which is the whole of what the second scope buys
// (see docs/Wavetable_Editor.md, Undo).  Ctrl-Z means whichever scope has the
// keyboard, which is `ui/editorKeys.js`.
//
// The frame editor and the piano roll had this twice, to the line: the session
// snapshot, the dirty flag, the debounced autosave, the stamp that says whether
// a stored history still describes the document it was made against, the
// transient apply, and the exit entry.  What actually differs between them is
// six small answers, which is what a host supplies:
//
//   docBag        where the document and its `history` live
//   docStamp      a value that changes when the document does (staleness)
//   docOpen()     a deep copy of what a session undoes back TO
//   docExit(was)  {patch, inverse} for the one entry pushed on the way out
//   docDesc       what that entry is called
//   docFlush()    optional: anything still in flight, committed before the exit
//   docOps(p, i)  optional: amend every edit -- a derived polyline, say
//   docStep()     optional: after an undo or redo (the roll drops its selection)
//
// ...and `histMax` as a component option, for a host whose edits are smaller
// than the default depth suits.
//
// The stack lives in the document's own `config.data`, so closing the panel and
// coming back resumes where it left off.  It is mutated in place and never
// patched: the worker never reads it, and a patch per keystroke carrying the
// whole history would be most of the project on every note.
//
// An editor that is itself inside one that owns the scope -- the frame editor
// opened by the library's standalone document editor -- forwards everything
// outward instead, which is the `editHost` half (see ui/editHost.js).  So does
// one that is only SOMETIMES the editor, which is `docScope`.
//
// PUT THIS LAST in `mixins`: it overrides the `editHost` surface that
// `mediaHolder` brings in -- and that it brings in itself -- and Vue lets the
// later mixin win.
const HIST_MAX = 100

// Debounced, because an edit reaches the graph as a worker ECHO: storing
// synchronously would serialize the document as it was a moment ago.
const STORE_MS = 250


// A patch value, detached from Vue.  The stack lives in `config.data` and that
// is what a drag copy structured-clones (see components/DragGridAction.js), so
// nothing on it may be a proxy -- and a patch value read straight off reactive
// state is one: the note a delete puts back, the bank an import replaces.
//
// Deep, because Vue unwraps only the value it is HANDED: pushing an entry raws
// the entry and leaves everything inside it alone, and the proxy four levels
// down is what stopped a Piano Roll from being copied (Joseph, 2026-09-13).
const plain = v => {
  const raw = toRaw(v)
  if (!raw || typeof raw != 'object') return raw
  if (Array.isArray(raw)) return raw.map(plain)

  return Object.fromEntries(Object.entries(raw).map(([k, x]) => [k, plain(x)]))
}


// A cheap key over anything JSON, for a `docStamp`.  FNV-1a, the same hash the
// frame document and the piano roll build by hand over the numbers they know are
// there -- which is worth doing where the shape is known and a string is not
// (see engine/frameDoc.docKey).
export function docKeyOf(value) {
  const s = JSON.stringify(value ?? null)
  let h   = 0x811c9dc5

  for (let i = 0; i < s.length; i++)
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)

  return h
}


export default {
  mixins: [editHost],


  // Not reactive: what the document was when this opened -- which is what a
  // session undoes back TO -- whether anything has been done since, and the
  // pending store.
  created() {
    this.opened = null
    this.dirty  = false
    this.store  = null
  },


  watch: {
    // The document SETTLED -- an edit reached the worker and echoed back, which
    // is the only moment its stamp can be taken (see docApply).  Stamping here
    // rather than only at unmount is what makes a snapshot taken at any other
    // moment consistent: a DELETE deep-copies the config where it stands (see
    // CompGraphHistory.onDelComponent), and with the key written only on the
    // way out that copy carried the stamp of the PREVIOUS session -- so
    // restoring the component handed the mount guard below a stack that looked
    // stale, and it threw away every step (Joseph, 2026-09-19).
    //
    // Only for a session that has actually edited something: an untouched stack
    // whose document moved from outside is exactly what the guard is for, and
    // stamping that one would keep a stack describing a shape that is gone.
    docStamp(key) {
      if (this.dirty && !this.editHost && this.docScope && this.stack)
        this.stack.key = key
    },
  },


  mounted() {
    const d = this.docBag
    if (!d || this.editHost || !this.docScope) return

    // A history is only valid for the document it was made against.  Anything
    // that moved it while this was closed -- an undo from outside, a preset, a
    // file dropped on the face, a bank loaded over it -- leaves entries
    // describing something that is not there, and the answer is to throw them
    // away rather than to apply them to something else.
    if (d.history && d.history.key != this.docStamp) d.history = null
  },


  // Closing the panel, picking another component and switching the panel's tab
  // all reach here, so nothing else has to be defined as "exit".
  beforeUnmount() {
    if (!this.docScope) return

    clearTimeout(this.store)
    this.docFlush?.()
    this.docPush()
  },


  computed: {
    // Whether this instance owns a scope at all.  An editor is an editor, so
    // this is usually yes -- but a view that is the editor in a panel and a
    // picture on a face is only the one of them where there is room for it (see
    // ui/WaveformPlot.vue).  Where it is not, everything goes to the project
    // exactly as it did before there was a scope: a sample dropped on the grid
    // has to be undoable from the grid the moment it lands, not on some later
    // unmount, and a face's instance must not touch the history the panel's is
    // keeping.
    docScope() {return true},


    // Null while an outer host owns the scope: there is no stack of ours to step
    stack() {
      return this.editHost || !this.docScope ? null : this.docBag?.history ?? null
    },

    // What a step would reach: this session's stack, an outer host's, or -- with
    // no scope of our own -- the project's, which is what `hostUndo` steps then
    hostUndoable() {
      if (this.editHost)  return this.editHost.hostUndoable
      if (!this.docScope) return this.$root.undoState.canUndo

      return !!this.stack?.undo?.length
    },

    hostRedoable() {
      if (this.editHost)  return this.editHost.hostRedoable
      if (!this.docScope) return this.$root.undoState.canRedo

      return !!this.stack?.redo?.length
    },

    // What the buttons SAY, which is what they would do: a stack of "move notes"
    // and "quantize" is worth naming, and "Undo" alone is not
    hostUndoDesc() {
      return this.editHost ? this.editHost.hostUndoDesc
        : this.stack?.undo?.[this.stack.undo.length - 1]?.desc ?? ''
    },

    hostRedoDesc() {
      return this.editHost ? this.editHost.hostRedoDesc
        : this.stack?.redo?.[this.stack.redo.length - 1]?.desc ?? ''
    },

    undoTitle() {return this.stepTitle('Undo', this.hostUndoDesc)},
    redoTitle() {return this.stepTitle('Redo', this.hostRedoDesc)},


    // How deep the session stack goes.  A host whose edits are smaller than the
    // default suits says so (`histMax: 400` -- a piano roll's are notes).
    histMax() {return this.$options.histMax ?? HIST_MAX},
  },


  methods: {
    // What a step would do, for the button that takes it
    stepTitle(what, desc) {return desc ? `${what} ${desc}` : what},


    // The ONE entry that stands for the session so far
    docPush() {
      if (!this.dirty || this.editHost || !this.opened) return false

      try {
        const {patch, inverse} = this.docExit(this.opened)

        // Stamped HERE and nowhere else: an edit is applied through the worker
        // and arrives back as an echo, so the document is only settled once the
        // editing has stopped -- and the stamp is read on the next mount, which
        // is the only place it is needed.
        if (this.stack) this.stack.key = this.docStamp

        this.$root.command('edit', {id: this.compID, port: this.port, patch,
          inverse, desc: this.docDesc})

        return true

      } catch (e) {
        console.log(`${this.$options.name}: could not close the session ` +
          `(${e.message})`)
        return false
      }
    },


    // End the session HERE and begin another.  For a STRUCTURAL change, which is
    // the project's business and not this editor's: deleting a lane takes its
    // ports and wires with it (see Grid.delStrip) and rewrites the very lists a
    // session entry puts back, so the two must not interleave -- commit what has
    // been done, then let it through.
    //
    // The stack goes with it, for the reason a stale one is dropped on mount: its
    // entries describe a document that is about to stop existing in that shape.
    docCommit() {
      this.docPush()
      this.opened = null
      this.dirty  = false

      const s = this.stack
      if (s) s.undo.length = s.redo.length = 0
    },


    // The stack, laid down on first use.  Assigned rather than patched, for the
    // reasons above.
    docStack() {
      const d = this.docBag
      if (!d.history) d.history = {undo: [], redo: [], key: 0}

      return d.history
    },


    // Every change to the DOCUMENT comes through here.  It applies to the graph
    // -- the worker hears it, so it is audible as it is made -- and goes on this
    // editor's own stack rather than the project's.
    hostEdit(patch, inverse, desc) {
      if (this.editHost) return this.editHost.hostEdit(patch, inverse, desc)
      if (!this.docScope) return this.projEdit(patch, inverse, desc)

      // What this session undoes back TO, captured before its FIRST edit and not
      // on mount: a host may still be materializing the document when this
      // mounts -- an oscillator's is read from a file, which is a promise -- and
      // taken there `opened` would be the blank the view stands in with.
      this.opened ??= this.docOpen()

      const stack = this.docStack()
      if (this.docOps) [patch, inverse] = this.docOps(patch, inverse)

      this.docApply(patch, desc)

      stack.undo.push({patch: plain(patch), inverse: plain(inverse), desc})
      stack.redo.length = 0
      const max = this.histMax
      if (max < stack.undo.length) stack.undo.splice(0, max >> 2)

      this.dirty = true
    },


    // ...and a SETTING, applied and persisted with no undo entry at all.
    // Nothing about the document changed: which frame is on show, the snap an
    // edit lands on, the lane on show, whether the roll is folded.  A stack of
    // "set lane" between the edits you actually want to step is worse than
    // useless (Joseph, 2026-09-02).
    //
    // Not `dirty` either: that is what decides whether leaving pushes a session
    // entry, and clicking through the frames has nothing to undo.  `docApply`
    // still asks for the autosave, so where the selection was survives a reload.
    hostSet(patch, desc = 'set') {
      if (this.editHost) return this.editHost.hostSet(patch, desc)
      if (!this.docScope) return this.projSet(patch, desc)

      this.docApply(patch, desc)
    },


    // Applied to the graph and the worker, with nothing on the project's stack.
    // `begin-transient` is exactly what the app has for this, and it is also
    // what stops the project being stored -- so the autosave is asked for here.
    // The entry pushed on the way out is not transient, so it stores by itself
    // and is the backstop for this.
    docApply(patch, desc) {
      this.$root.command('begin-transient')
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse: [], desc})
      this.$root.command('end-transient')

      clearTimeout(this.store)
      this.store = setTimeout(() => {
        this.$root.modified = true
        this.$root.storeProject()
      }, STORE_MS)
    },


    hostUndo() {
      if (this.editHost) return this.editHost.hostUndo()
      if (!this.docScope) return this.$root.undo()

      this.docWalk(this.docStack().undo, this.docStack().redo,
        e => e.inverse)
    },


    hostRedo() {
      if (this.editHost) return this.editHost.hostRedo()
      if (!this.docScope) return this.$root.redo()

      this.docWalk(this.docStack().redo, this.docStack().undo,
        e => e.patch)
    },


    docWalk(from, to, side) {
      const e = from.pop()
      if (!e) return

      this.docApply(side(e), e.desc)
      to.push(e)
      this.dirty = true
      this.docStep?.()
    },
  },
}
