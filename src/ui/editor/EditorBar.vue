<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PanelFile  from '../PanelFile.vue'
import PanelSteps from '../PanelSteps.vue'


// What every editor's bar opens with, in the order none of them chooses: back to
// whatever opened it, where something did; Open and Save; Undo and Redo -- then
// the editor's own (see base.styl `.panel-bar`, docs/Clip_Kinds.md).  Placed
// INSIDE an editor's own bar rather than being the bar, so the bar and its
// help are still the editor's (see help/vHelp.js).
//
// The steps are the editor's undo scope, read off the edit host it provides
// (see ui/docEditor.js) -- or handed in as `steps` by an editor with a stack
// of its own, the wave editor's on a library file.
export default {
  name:       'EditorBar',
  components: {PanelFile, PanelSteps},
  inject:     {editHost: {default: null}},


  props: {
    back:      {type: Boolean, default: false},
    open:      {type: Boolean, default: true},
    openTitle: {type: String},
    saveTitle: {type: String},
    openOff:   {type: Boolean, default: false},
    saveOff:   {type: Boolean, default: false},
    // {undoable, redoable, undoDesc, redoDesc}, where the editor keeps its own
    steps:     {type: Object, default: null},
  },

  emits: ['back', 'open', 'save', 'undo', 'redo'],


  computed: {
    own() {
      const h = this.editHost
      return this.steps ?? {undoable: h?.hostUndoable, redoable: h?.hostRedoable,
        undoDesc: h?.hostUndoDesc, redoDesc: h?.hostRedoDesc}
    },
  },


  methods: {
    undo() {this.steps ? this.$emit('undo') : this.editHost?.hostUndo()},
    redo() {this.steps ? this.$emit('redo') : this.editHost?.hostRedo()},
  },
}
</script>


<template lang="pug">
button(v-if="back", @click="$emit('back')", title="Back to the lanes")
  .fa.fa-chevron-left
PanelFile(:open="open", :openTitle="openTitle", :saveTitle="saveTitle",
  :openOff="openOff", :saveOff="saveOff", @open="$emit('open')",
  @save="$emit('save')")
PanelSteps(:undoable="!!own.undoable", :redoable="!!own.redoable",
  :undoDesc="own.undoDesc", :redoDesc="own.redoDesc", @undo="undo",
  @redo="redo")
.pb-rule
</template>
