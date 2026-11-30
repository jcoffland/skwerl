<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'Toggle',
  props: ['modelValue'],
  emits: ['update:modelValue'],


  methods: {
    update(e) {
      this.$emit('update:modelValue', !this.modelValue)
    }
  }
}
</script>


<template lang="pug">
.toggle(:class="{active: modelValue}", @click="update")
  .toggle-icon
    .toggle-slider(:class="{active: modelValue}")

</template>


<style lang="stylus">
.toggle
  display flex
  align-items center
  gap 8px
  cursor pointer
  transition background 0.2s

  .toggle-icon
    width 36px
    height 20px
    background #444
    border-radius 10px
    position relative
    transition background 0.3s

    .toggle-slider
      position absolute
      width 16px
      height 16px
      background #999
      border-radius 50%
      top 2px
      left 2px
      transition all 0.3s

  &.active
    .toggle-slider
      left 18px
      background #5ccacb

    .toggle-icon
      background #306a6a
</style>
