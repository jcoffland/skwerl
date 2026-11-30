<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import CtrlMatrix from './CtrlMatrix.vue'


// Everything driving this project from outside it: MIDI down the left and the
// gamepad down the right, each its own matrix of controls, targets and the
// wires between them (see CtrlMatrix.vue).
//
// Two halves rather than one list, because a control id means nothing across
// the two -- a CC and an axis are ordered, labelled and read differently, and
// interleaving them would sort a stick in among the encoders.
export default {
  name:       'CtrlMapPanel',
  components: {CtrlMatrix},
}
</script>


<template lang="pug">
.ctrl-map(v-help)
  CtrlMatrix.cm-half(src="midi")
  CtrlMatrix.cm-half(src="pad")
</template>


<style lang="stylus">
.ctrl-map
  flex 1
  display flex
  min-height 0
  min-width 0

  .cm-half + .cm-half
    border-left 1px solid #333
</style>
