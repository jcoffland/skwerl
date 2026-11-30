<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost from '../panelHost.js'
import PanelView from '../PanelView.vue'


// A Comment at panel size: the note, with the room to read it and to edit its
// source (see ui/Comment.vue, whose pencil this is what puts in reach).
//
// A file rather than the generic shape, because the generic shape is the
// clicked view over a bar of the component's controls and a Comment has none --
// the text IS the component.
export default {
  name:       'CommentPanel',
  components: {PanelView},
  mixins:     [panelHost],
  panelIcon:  'fa-comment-o',
}
</script>


<template lang="pug">
.comment-panel
  PanelView(name="note")
</template>


<style lang="stylus">
.comment-panel
  display flex
  flex 1
  min-height 0
  min-width 0
  padding 4px
</style>
