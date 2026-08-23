<script>
export default {
  name:  'Breadcrumb',
  // `Edit UI` used to live here.  It moved to the face panel's own corner: the
  // toggle only means anything when there is a face to edit, and it belongs
  // next to the thing it changes rather than at the top of the window.
  props: {
    stack:   {type: Array,   default: () => []},   // [{id, name}]
    libEdit: {type: Object,  default: null},       // {lib, name, dirty}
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
.breadcrumb
  span.lib-tag(v-if="libEdit") Library
  template(v-for="(c, i) in crumbs")
    span.sep(v-if="i") /
    span.crumb(:class="{current: i == crumbs.length - 1}",
      @click="$emit('jump', c.depth)") {{c.label}}

  template(v-if="libEdit")
    .lib-btn.save(@click="$emit('save-lib')") Save
    .lib-btn(@click="$emit('discard-lib')") Discard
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

  .lib-btn
    cursor pointer
    padding 0 8px
    border-radius 3px
    border 1px solid #3a3a3a
    color #ccc
    font-size 8pt

    &:hover
      color #fff
      border-color #666

    &.save
      background #2b6b3a
      border-color #3a8a4c
      color #fff

      &:hover
        background #37804a

</style>
