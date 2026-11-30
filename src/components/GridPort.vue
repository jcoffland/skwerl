<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'GridPort',


  props: {
    id:     {type: String, default:  ''},
    config: {type: Object, required: true},
    active: {type: Boolean}
  },


  computed: {
    color() {
      if (this.config.color) return this.config.color

      switch (this.config.type) {
      case 'audio':   return '#4ade80'
      case 'control': return '#fbbf24'
      case 'phase':   return '#f87171'
      case 'gate':    return '#a78bfa'
      case 'note':    return '#f0abfc'
      default:        return '#888'
      }
    }
  },
}
</script>


<template lang="pug">
.grid-port(:class="{active}", :title="id", :style="{'border-color': color}")
</template>


<style lang="stylus">
.grid-port
  width 8px
  height 8px
  border-radius 50%
  border 2px solid #000
  cursor pointer
  opacity 0.7
  background #111

  &:hover
    opacity 1

  &.active
    opacity 1
    background #ffd700
    transform scale(1.3)
    box-shadow 0 0 8px #ffd700
</style>
