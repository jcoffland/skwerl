<script>
export default {
  name:  'Breadcrumb',
  props: {
    stack:  {type: Array,   default: () => []},   // [{id, name}]
    uiEdit: {type: Boolean, default: false},
  },
}
</script>


<template lang="pug">
.breadcrumb
  span.crumb(:class="{current: !stack.length}", @click="$emit('jump', 0)") Main
  template(v-for="(c, i) in stack")
    span.sep /
    span.crumb(:class="{current: i == stack.length - 1}",
      @click="$emit('jump', i + 1)") {{c.name}}

  .spacer
  .ui-edit-toggle(v-if="stack.length", :class="{active: uiEdit}",
    @click="$emit('toggle-ui-edit')") Edit UI
</template>


<style lang="stylus">
.breadcrumb
  display flex
  align-items center
  gap 6px
  padding 4px 12px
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
