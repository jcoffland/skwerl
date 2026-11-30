// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import editHost from './editHost.js'

// An editor that owns a document: its edits are steps of their own, undone
// from inside it one at a time and from outside as one (see engine/History.js
// and docs/Undo_and_Versions.md).
//
// Opening one is a VISIT in the document's history, over its scope -- the
// component's config from `docPath` down -- and Ctrl-Z while it has the
// keyboard undoes the latest step inside that scope (see ui/editorKeys.js).
// Closing the panel, picking another component and switching the panel's tab
// all end it, so nothing else has to be defined as "exit".
//
// It used to be a stack of its own, in `config.data.history`, bundled into ONE
// project entry on the way out.  That made every gesture that changed the
// document AND the grid pick one of two stacks -- a lane duplicated grows its
// box -- and a file carry every editor's session (Joseph, 2026-09-24).
//
// What a host supplies:
//
//   docPath       optional: where in the config its document is, where it is
//                 less than the whole of it -- a clip editor's clip
//   docDesc       what its visit is called in the history
//   docFlush()    optional: anything still in flight, committed on the way out
//   docStep()     optional: after an undo or redo (the roll drops its selection)
//
// An editor that is itself inside one that owns the scope -- the frame editor
// opened by the library's standalone document editor -- forwards everything
// outward instead, which is the `editHost` half (see ui/editHost.js).  So does
// one that is only SOMETIMES the editor, which is `docScope`.
//
// The edits themselves are `editHost`'s, which this brings in: a document's
// edit is an edit like any other, and only where Ctrl-Z reaches differs.


export default {
  mixins: [editHost],


  mounted() {
    if (this.editHost || !this.docScope) return
    this.visit = this.$root.enterVisit(this.undoScope, this.docDesc)
  },


  // What is still in flight is committed either way, to whoever owns the scope
  beforeUnmount() {
    if (!this.docScope) return

    this.docFlush?.()
    if (!this.editHost) this.$root.leaveVisit(this.visit)
  },


  computed: {
    // Whether this instance owns a scope at all.  An editor is an editor, so
    // this is usually yes -- but a view that is the editor in a panel and a
    // picture on a face is only the one of them where there is room for it (see
    // ui/kinds/sample/SampleFace.vue).  Where it is not, its steps are the grid's.
    docScope() {return true},

    // ...and where its document is: all of the component, unless it says less
    docPath() {return []},


    // What its Ctrl-Z reaches: its own document, or the grid's where it has none
    undoScope() {
      return this.docScope
        ? this.$root.scopeOf(this.editID, this.editPort, this.docPath ?? [])
        : this.$root.gridScope()
    },


    // What a step would reach, for the buttons that take one
    hostUndoable() {
      if (this.editHost) return this.editHost.hostUndoable
      this.$root.histRev
      return this.$root.docHistory().canUndo(this.undoScope)
    },

    hostRedoable() {
      if (this.editHost) return this.editHost.hostRedoable
      this.$root.histRev
      return this.$root.docHistory().canRedo(this.undoScope)
    },

    // What the buttons SAY, which is what they would do: a stack of "move notes"
    // and "quantize" is worth naming, and "Undo" alone is not
    hostUndoDesc() {
      if (this.editHost) return this.editHost.hostUndoDesc
      this.$root.histRev
      return this.$root.docHistory().undoDesc(this.undoScope)
    },

    hostRedoDesc() {
      if (this.editHost) return this.editHost.hostRedoDesc
      this.$root.histRev
      return this.$root.docHistory().redoDesc(this.undoScope)
    },

    undoTitle() {return this.stepTitle('Undo', this.hostUndoDesc)},
    redoTitle() {return this.stepTitle('Redo', this.hostRedoDesc)},
  },


  methods: {
    // What a step would do, for the button that takes it
    stepTitle(what, desc) {return desc ? `${what} ${desc}` : what},


    hostUndo() {
      if (this.editHost) return this.editHost.hostUndo()
      this.$root.undoIn(this.undoScope).then(done => done && this.docStep?.())
    },


    hostRedo() {
      if (this.editHost) return this.editHost.hostRedo()
      this.$root.redoIn(this.undoScope).then(done => done && this.docStep?.())
    },
  },
}
