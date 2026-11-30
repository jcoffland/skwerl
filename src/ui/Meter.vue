<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import LevelMeter from '../components/LevelMeter.vue'
import stateSub   from './stateSub.js'
import {layoutOf} from '../engine/layout.js'


export default {
  name:       'Meter',
  mixins:     [stateSub],
  components: {LevelMeter},


  props: {
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
    comp:   {type: Object},
  },


  computed: {
    // One segment per ~6px of the METER's own box, so the ladder reads at the
    // same density wherever it is put.  It used to be 16 per cell of the
    // component, which is a face measurement: a Console is five cells tall, so
    // its meters came out at eighty segments and a mixer strip in the panel was
    // a mush of hairlines.  The component's height is still the guess before
    // the first measurement arrives.
    segs() {
      return this.boxH ? Math.max(4, Math.round(this.boxH / 6))
        : 16 * layoutOf(this.comp).height
    }
  },


  data() {
    return {left: 0, right: 0, boxH: 0}
  },


  mounted() {
    // Its own, and the only one of these views that needs one: `segs` is a
    // question about the box rather than about the signal, so nothing else it
    // draws on would answer it (see segs)
    this.ro = new ResizeObserver(([e]) => this.boxH = e.contentRect.height)
    this.ro.observe(this.$el)
  },


  unmounted() {this.ro?.disconnect()},


  methods: {
    update(current, target) {
      target = Math.max(0, Math.min(1, target))
      const r = 0.05
      if (current < target + r) return target
      return current - r
    },


    onMessage(msg) {
      this.left  = this.update(this.left,  msg.data[0])
      this.right = this.update(this.right, msg.data[1])
    }
  }
}
</script>


<template lang="pug">
.meter-ui
  LevelMeter(:value="left",  :log="ui.log", :gap="ui.gap", :segs="segs")
  LevelMeter(:value="right", :log="ui.log", :gap="ui.gap", :segs="segs")
</template>


<style lang="stylus">
.meter-ui
  gap 1px
  background #000

  .level-meter
    flex 1
    min-height 0
    width 100%

    .percent
      display none
</style>