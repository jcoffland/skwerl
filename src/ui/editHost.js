// Where a view's edits GO.
//
// The project, normally: an `edit` command against the component the element
// belongs to, undone with everything else. But the same views also draw a
// document that is not in the graph at all -- a `.skwerl-wt` opened straight out
// of the library, which has no component and no project behind it (see
// components/WaveDocEditor.vue).
//
// So an editor that owns a document provides itself as `editHost`, and a view
// asks for one instead of naming `$root.command`. Whoever owns the scope owns
// the edits, which is the same rule Ctrl-Z already follows (see App.undo and
// docs/Wavetable_Editor.md, Undo).
//
// A host implements `hostEdit(patch, inverse, desc)`, `hostPreview(patch)`, and
// -- for a toolbar that steps the stack it owns -- `hostUndo`, `hostRedo`,
// `hostUndoable` and `hostRedoable`.  This mixin is the VIEW half: the first two
// are all a view needs, and it falls back to the project where nothing provides
// one (see ui/FrameEditor.vue, which is both halves at once).
export default {
  inject: {editHost: {default: null}},


  methods: {
    // A committed, undoable edit
    hostEdit(patch, inverse, desc) {
      if (this.editHost) return this.editHost.hostEdit(patch, inverse, desc)

      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    // ...and the live one a drag makes on its way, which leaves no undo entry.
    // In a patch that is the worker, so the sound follows the gesture; standing
    // alone there is no worker and it is the document itself, so the PICTURE
    // follows it instead.
    hostPreview(patch) {
      if (this.editHost) return this.editHost.hostPreview(patch)

      this.$root.engine?.previewEdit(this.compID, patch, this.port)
    },
  },
}
