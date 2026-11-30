<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// Open and Save, the first two buttons on every panel toolbar (Joseph,
// 2026-09-03).  Where the work comes from and where it goes are the same two
// questions in every editor, so they are in the same place and look the same in
// every one of them -- ahead of Undo and Redo, which are about the work rather
// than about the file (see ui/PanelSteps.vue).
//
// It was three shapes: a real button in the wave editor, a bare `<i>` with no
// chrome in the Automation, Beat Seq, EQ, Convolution Reverb and Wavetable
// panels, and a `PanelTools` descriptor for the views that publish their own
// pair.  Two of the three did not look pressable, and none of them agreed on
// where the pair went.
//
// Dumb on purpose: what Open and Save MEAN differs -- a library gallery, a file
// dialog, a save-as prompt -- so this owns the buttons and the host owns the
// actions.  A panel with only one of the two says so.
//
// The look is the bar's, which is one look for all of them (see `.panel-bar` in
// src/base.styl).  The piano roll keeps its own bar, deliberately.
export default {
  name:  'PanelFile',
  emits: ['open', 'save'],


  props: {
    // A panel that only loads, or only saves, leaves the other out entirely
    // rather than showing a dead button
    open: {type: Boolean, default: true},
    save: {type: Boolean, default: true},

    openTitle: {type: String, default: 'Open from the library'},
    saveTitle: {type: String, default: 'Save to the library'},

    // Present but not available yet -- nothing loaded to save, a job running
    openOff: {type: Boolean, default: false},
    saveOff: {type: Boolean, default: false},
  },
}
</script>


<template lang="pug">
//- One file explains this pair for every panel bar in the app, since one pair
//- is what they all have (see help/vHelp.js)
button(v-if="open", v-help="'tool.open'", :disabled="openOff",
  :title="openTitle", @click="$emit('open')")
  i.fa.fa-folder-open
button(v-if="save", v-help="'tool.save'", :disabled="saveOff",
  :title="saveTitle", @click="$emit('save')")
  i.fa.fa-floppy-o
</template>
