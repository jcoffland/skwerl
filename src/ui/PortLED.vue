<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {marksOf} from './voiceValues.js'
import stateSub   from './stateSub.js'


// A lamp beside one port of a switch, lit while that port is the one on (see
// audio/InputSelect.js).  The element carries its own index and every one of
// them reads the same state, exactly as a Beat Seq lane reads the one playhead
// message: the component sends where each voice's switch is, once a block.
//
// Every sounding voice lights its own port, so a switch behind a keyboard shows
// all of them at once -- a chord on a four-way switch is four lamps, which is
// the thing worth seeing.
export default {
  name:   'PortLED',
  mixins: [stateSub],


  props: {
    comp:   {type: Object},
    config: {type: Object, default: {}},   // the state port it reads
    ui:     {type: Object, default: {}},
  },


  data() {return {at: null}},   // [current voice, ...positions]


  computed: {
    index() {return this.ui.index ?? 0},
    on()    {return marksOf(this.at).some(m => m.value == this.index)},
  },


  methods: {onMessage(msg) {this.at = msg.data}},
}
</script>


<template lang="pug">
.port-led
  .led-dot(:class="{on}")
</template>


<style lang="stylus">
// The lamp is round whatever box it is given: a grid cell is not square, so an
// element sized in cells is an oval unless the dot inside it takes the smaller
// side and centres on it (a port is squared off in the renderer instead, where
// its size decides where a wire lands -- see UIView.dims).
//
// `cqmin` is that smaller side.  No combination of width, height and
// aspect-ratio says it: whichever axis is made definite, a max on the other
// clamps it without feeding back, so the dot was round only where its box was
// wider than tall.
.port-led
  container-type size
  display flex
  align-items center
  justify-content center
  width 100%
  height 100%

  .led-dot
    width 100cqmin
    height 100cqmin
    border-radius 50%
    background #1c1c1c
    box-shadow inset 0 0 0 1px #000

    &.on
      background #3ddc6b
      box-shadow 0 0 4px rgba(61, 220, 107, 0.8)
</style>
