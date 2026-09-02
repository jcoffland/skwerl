<script>
import panel from './panelState.js'
import {isPrimary} from '../ui/pointer.js'

// How far in a divider may be dragged, as a fraction of its container: past
// this the smaller pane is a sliver nobody can use, and the way back is hard
// to grab
const MIN = 0.15


// A draggable divider.  Two lives, one widget:
//
//  - Bare (no `frac`): the grip between the graph and the bottom panel, which
//    is what it always was -- it drives the shared panel store directly, and
//    the caret arrows step the panel through its stops.
//  - With `frac`: a generic splitter.  The host owns the fraction -- the FIRST
//    pane's share of the container -- and this reports drags as `update:frac`
//    and a double-click as the even split.  `axis` says which way it divides:
//    'h' is a horizontal bar between stacked panes, 'v' a vertical one between
//    side-by-side panes (see ui/FrameEditor.vue).
export default {
  name: 'PanelDivider',


  props: {
    axis: {type: String, default: 'h'},
    frac: {type: Number, default: null},
  },


  emits: ['update:frac'],


  data() {return {panel}},


  created() {this.drag = null},


  computed: {
    own() {return this.frac != null},
  },


  methods: {
    // The container, measured once: it neither moves nor resizes during the
    // drag.  With the pointer's offset INSIDE the grip, so the split follows
    // where it was taken hold of -- measured against the grip's leading edge,
    // it jumped by however far in the 6px bar the press landed, and a drag
    // shorter than that went the wrong way.
    onDown(e) {
      // Left only: a right press started a resize AND popped the browser menu
      // on top of it, since the divider sits outside the grid's suppression
      if (!isPrimary(e)) return
      const own = this.$el.getBoundingClientRect()

      this.drag = {rect: this.$el.parentElement.getBoundingClientRect(),
        id: e.pointerId,
        off: this.axis == 'v' ? e.clientX - own.left : e.clientY - own.top}
      this.$el.setPointerCapture(e.pointerId)
    },


    onMove(e) {
      if (!this.drag) return
      const r = this.drag.rect

      // The bottom panel's fraction is measured from the bottom -- the panel is
      // what grows as the grip goes up
      if (!this.own) return panel.setFrac((r.bottom - e.clientY) / r.height, true)

      const at = (this.axis == 'v' ? e.clientX : e.clientY) - this.drag.off
      const f  = this.axis == 'v' ? (at - r.left) / r.width
        : (at - r.top) / r.height

      this.$emit('update:frac', Math.min(1 - MIN, Math.max(MIN, f)))
    },


    onUp() {
      if (!this.drag) return
      this.$el.releasePointerCapture?.(this.drag.id)
      this.drag = null
    },


    onDbl() {
      this.own ? this.$emit('update:frac', 0.5) : panel.reset()
    },
  },
}
</script>


<template lang="pug">
.panel-divider(:class="axis == 'v' ? 'pd-v' : 'pd-h'",
  @pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
  @pointercancel="onUp", @lostpointercapture="onUp", @dblclick="onDbl",
  title="Drag to resize; double-click to reset")
  .pd-arrows(v-if="!own", @pointerdown.stop="", @dblclick.stop="")
    .fa.fa-caret-up(title="Show more of the panel", @click="panel.up()")
    .fa.fa-caret-down(title="Show more of the graph", @click="panel.down()")
</template>


<style lang="stylus">
.panel-divider
  position relative
  flex none
  background #2a2a2a

  &.pd-h
    height 6px
    cursor ns-resize

  &.pd-v
    width 6px
    align-self stretch
    cursor ew-resize

  &:hover
    background #4a9eff

  // Over the grip rather than in it: the grip is 6px, which is nothing to aim
  // at, so the arrows hang above and below it in their own little box
  .pd-arrows
    position absolute
    right 8px
    bottom -3px
    display flex
    gap 2px
    padding 0 3px
    border-radius 3px
    background #2a2a2a
    color #888
    font-size 11px
    line-height 12px
    cursor pointer

    > .fa:hover
      color #fff
</style>
