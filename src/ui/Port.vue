<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
export default {
  name: 'Port',


  props: {
    port:   {type: String, default:  ''},
    config: {type: Object, required: true},
    ui:     {type: Object, required: true},
  },
}
</script>


<template lang="pug">
.port-ui(:style="{'border-color': ui.color ?? '#888'}")
</template>


<style lang="stylus">
.port-ui
  width 100%
  height 100%
  box-sizing border-box
  border-radius 50%
  border 2px solid #000
  cursor pointer
  opacity 0.7
  background #111

  &:hover
    opacity 1

  &.highlight
    opacity 1
    background #ffd700
    transform scale(1.3)
    box-shadow 0 0 8px #ffd700
</style>
