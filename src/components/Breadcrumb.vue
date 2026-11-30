<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name:  'Breadcrumb',

  // Explained with the bar it sits in: where you are is part of the status
  helpArea: 'StatusBar',

  // `Edit UI` used to live here, and so did a library edit's Save and Discard.
  // Both are on the mode bar over the grid now -- by way of the face panel,
  // which could be scrolled away from the mode it was announcing (see
  // FaceModeBar.vue).  What is left is what a breadcrumb is: where you are, and
  // the way back.  Clicking one leaves a level at a time, asking as it goes
  // (see App.leaveTo), so a jump to the top is not one silent decision about
  // three compounds.
  props: {
    stack:   {type: Array,   default: () => []},   // [{id, name}]
    libEdit: {type: Object,  default: null},       // {lib, name}
  },


  computed: {
    // A library edit has its own root: there's no project level to go back to
    // without deciding what to do with the changes.
    crumbs() {
      const out = this.libEdit
        ? [{label: `${this.libEdit.lib} / ${this.libEdit.name}`, depth: 1}]
        : [{label: 'Main', depth: 0}]

      for (let i = this.libEdit ? 1 : 0; i < this.stack.length; i++)
        out.push({label: this.stack[i].name, depth: i + 1})

      return out
    },
  },
}
</script>


<template lang="pug">
.breadcrumb(v-help="'part.breadcrumb'")
  span.lib-tag(v-if="libEdit") Library
  template(v-for="(c, i) in crumbs")
    span.sep(v-if="i") /
    span.crumb(:class="{current: i == crumbs.length - 1}",
      @click="$emit('jump', c.depth)") {{c.label}}
</template>


<style lang="stylus">
.breadcrumb
  display flex
  align-items center
  gap 6px
  flex none
  font-size 9pt
  white-space nowrap

  .sep
    color #555

  .crumb
    color #4a9eff
    cursor pointer

    &:hover
      text-decoration underline

    &.current
      color #ccc
      cursor default
      text-decoration none

  .lib-tag
    font-size 8pt
    color #888
    text-transform uppercase

</style>
