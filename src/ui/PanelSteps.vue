<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// Undo and Redo, straight after Open and Save on every panel toolbar (Joseph,
// 2026-09-03).  What steps the work comes before the work itself, and it is the
// one pair that is there whatever is being edited (see ui/PanelFile.vue).
//
// The title SAYS what the button would step -- a stack of "move notes" and
// "quantize" is worth naming and "Undo" alone is not -- so a host hands over the
// DESCRIPTION and the wording is built here.  Every stack already keeps one
// (`hostUndoDesc` in ui/docEditor.js, `stat.undoDesc` in the wave editor), and
// four hosts were phrasing it four times.
//
// Dumb otherwise, as the file pair is: which stack these mean is decided by
// whoever owns the scope, and that is the host's answer to give (see
// ui/editHost.js).  Ctrl-Z reaches the same methods from the keyboard (see
// ui/editorKeys.js).
export default {
  name:  'PanelSteps',
  emits: ['undo', 'redo'],


  props: {
    undoable: {type: Boolean, default: false},
    redoable: {type: Boolean, default: false},
    undoDesc: {type: String,  default: ''},
    redoDesc: {type: String,  default: ''},
  },


  computed: {
    undoTitle() {return this.undoDesc ? `Undo ${this.undoDesc}` : 'Undo'},
    redoTitle() {return this.redoDesc ? `Redo ${this.redoDesc}` : 'Redo'},
  },
}
</script>


<template lang="pug">
//- ...and one for the step pair, for the same reason (see ui/PanelFile.vue)
button(v-help="'tool.undo'", :disabled="!undoable", :title="undoTitle",
  @click="$emit('undo')")
  i.fa.fa-undo
button(v-help="'tool.redo'", :disabled="!redoable", :title="redoTitle",
  @click="$emit('redo')")
  i.fa.fa-repeat
</template>
