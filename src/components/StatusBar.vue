<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panel from './panelState.js'
import {errorCount} from '../engine/projectErrors.js'

// The message on the left, the breadcrumb on the right (see App.vue).  The
// breadcrumb is where you are, which belongs with the status rather than in a
// bar of its own between the toolbar and the graph.
export default {
  name: 'StatusBar',


  props: {
    message: {type: String, default: 'Ready'}
  },


  computed: {
    // A message lasts three seconds (see App.message); this condition lasts as
    // long as the project has it, so it needs somewhere that is not a message.
    // Clicking it goes where it can be fixed.
    errors() {return errorCount()},
  },


  methods: {
    showErrors() {panel.setTab('errors')},
  },
}
</script>


<template lang="pug">
.status-bar(v-help)
  .status-message(v-help="'part.message'") {{ message }}
  .status-errors(v-if="errors", v-help="'part.errors'", @click="showErrors")
    .fa.fa-exclamation-triangle
    span {{errors}} missing {{errors == 1 ? 'file' : 'files'}}
  slot
</template>


<style lang="stylus">
.status-bar
  height 24px
  background #2e2e2e
  border-top 1px solid #3a3a3a
  display flex
  align-items center
  padding 0 12px
  font-size 12px
  color #aaa

  .status-message
    flex 1
    overflow hidden
    white-space nowrap
    text-overflow ellipsis

  .status-errors
    flex none
    display flex
    align-items center
    gap 6px
    margin 0 12px
    color #e0a030
    cursor pointer

    &:hover
      color #f0c060
</style>
