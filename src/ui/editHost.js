// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Where a view's edits GO.
//
// The project, normally: an `edit` command against the component the element
// belongs to, undone with everything else. But the same views also draw a
// document that is not in the graph at all -- a `.skwerl-wt` opened straight out
// of the library, which has no component and no project behind it (see
// components/WaveDocEditor.vue) -- and one opened in an editor with an undo
// scope of its own (see ui/docEditor.js).
//
// So an editor that owns a document provides itself as `editHost`, and a view
// asks for one instead of naming `$root.command`. Whoever owns the scope owns
// the edits, which is the same rule Ctrl-Z already follows (see App.undo and
// docs/Wavetable_Editor.md, Undo).
//
// A host implements `hostEdit(patch, inverse, desc)`, `hostSet(patch, desc)`,
// `hostPreview(patch)`, and -- for a toolbar that steps the stack it owns --
// `hostUndo`, `hostRedo`, `hostUndoable` and `hostRedoable`.  This mixin is the
// VIEW half: it falls back to the project where nothing provides one (see
// ui/FrameEditor.vue, which is both halves at once).
//
// THREE kinds of write, and every view has to pick one:
//
//  - `hostEdit`    a change to what is being edited.  Undoable.
//  - `hostSet`     a change to the EDITOR: which lane is on show, how tall the
//                  lanes are, whether the grid snaps.  Applied and persisted,
//                  and NOT undoable -- a stack of "set lane" between the edits
//                  you actually want to step is worse than useless (Joseph,
//                  2026-09-02).  Five views had five copies of this decision and
//                  four of them made it the other way.
//  - `hostPreview` the live shape a drag makes on its way.  Leaves nothing
//                  anywhere; the commit on release is what lands.
//
// The autosave is debounced because an edit reaches the graph as a worker ECHO:
// storing synchronously would serialize the value as it was a moment ago.
const STORE_MS = 250

export default {
  inject: {editHost: {default: null}},


  computed: {
    // Which component an edit NAMES, and by which of its elements.  A view is
    // handed `compID`, a panel `id` (see ui/panelHost.js); a host that means
    // something else overrides these.
    editID()   {return this.compID ?? this.id ?? ''},
    editPort() {return this.port},
  },


  methods: {
    // A committed, undoable edit, and what undoes it: the state the gesture
    // STARTED at, as a knob remembers its value on the first move -- by the
    // commit an audition may have moved everything else.  A whole snapshot of
    // what it touched is fine; only what differs is kept (see Patch.lean).
    hostEdit(patch, inverse, desc) {
      if (this.editHost) return this.editHost.hostEdit(patch, inverse, desc)

      this.projEdit(patch, inverse, desc)
    },


    // ...a setting of the editor's own, applied and persisted with no undo
    // entry.  `begin-transient` is what the app already has for that (see
    // CompGraphHistory), and it is also what stops the project being stored, so
    // the autosave is asked for here.
    hostSet(patch, desc = 'set') {
      if (this.editHost) return this.editHost.hostSet(patch, desc)

      this.projSet(patch, desc)
    },


    // The two of them against the PROJECT's stack, which is where they go when
    // nothing else has claimed the scope.  Named, because a host that owns a
    // scope only some of the time falls back to exactly these (see
    // ui/docEditor.js, docScope).
    projEdit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.editID, port: this.editPort, patch, inverse, desc})
    },


    projSet(patch, desc = 'set') {
      this.$root.command('begin-transient')
      this.$root.command('edit',
        {id: this.editID, port: this.editPort, patch, inverse: [], desc})
      this.$root.command('end-transient')

      clearTimeout(this._hostStore)
      this._hostStore = setTimeout(() => {
        this.$root.modified = true
        this.$root.storeProject()
      }, STORE_MS)
    },


    // ...and the live one a drag makes on its way, which leaves no undo entry.
    // In a patch that is the worker, so the sound follows the gesture; standing
    // alone there is no worker and it is the document itself, so the PICTURE
    // follows it instead.
    hostPreview(patch) {
      if (this.editHost) return this.editHost.hostPreview(patch)

      this.$root.engine?.previewEdit(this.editID, patch, this.editPort)
    },


    // ...and a gesture abandoned: the view has sent back what it believes was
    // there, which is right where only the worker moved.  A host that applies
    // its previews to the document itself has moved that too, and puts it back
    // from before the gesture (see ui/FrameEditor.hostCancel).
    hostCancel() {this.editHost?.hostCancel?.()},


    // One value at one path, which is what almost every caller of the two above
    // wants.  Where that path is stays the view's business (see
    // uiElement.elDataPath); nothing is written when it is already what it was.
    hostEditAt(at, value, was, desc) {
      if (value === was) return
      this.hostEdit([['set', at, value]], [['set', at, was]], desc)
    },


    hostSetAt(at, value, was, desc) {
      if (value === was) return
      this.hostSet([['set', at, value]], desc)
    },
  },


  beforeUnmount() {
    // A pending autosave must not be dropped on the way out: nothing else is
    // going to ask for it (see hostSet)
    if (!this._hostStore) return
    clearTimeout(this._hostStore)
    this.$root.modified = true
    this.$root.storeProject()
  },
}
