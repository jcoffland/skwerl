<script>
export default {
  name:  'Breadcrumb',
  props: {
    stack:   {type: Array,   default: () => []},   // [{id, name}]
    uiEdit:  {type: Boolean, default: false},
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

  .spacer
  .ui-edit-toggle(v-if="stack.length", :class="{active: uiEdit}",
    @click="$emit('toggle-ui-edit')") Edit UI

  template(v-if="libEdit")
    .lib-btn.save(@click="$emit('save-lib')") Save
    .lib-btn(@click="$emit('discard-lib')") Discard
</template>


<style lang="stylus">
.breadcrumb
  display flex
  align-items center
  gap 6px
  // Fixed: what the bar holds changes with the depth -- the Edit UI toggle
  // appears once there is a component to be inside of, and it is taller than
  // the text -- so a bar sized to its content moves the whole graph down a few
  // px on the way in and back up on the way out.
  height 30px
  box-sizing border-box
  padding 0 12px
  background #0e0e0e
  border-bottom 1px solid #3a3a3a
  font-size 10pt
  flex-shrink 0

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

  .spacer
    flex 1

  .lib-tag
    font-size 8pt
    color #888
    text-transform uppercase

  .lib-btn
    cursor pointer
    padding 2px 10px
    border-radius 3px
    border 1px solid #3a3a3a
    color #ccc
    font-size 9pt

    &:hover
      color #fff
      border-color #666

    &.save
      background #2b6b3a
      border-color #3a8a4c
      color #fff

      &:hover
        background #37804a

  .ui-edit-toggle
    cursor pointer
    padding 2px 8px
    border-radius 3px
    border 1px solid #3a3a3a
    color #aaa
    font-size 9pt

    &:hover
      color #fff

    &.active
      background #4a9eff
      border-color #4a9eff
      color #fff
</style>
