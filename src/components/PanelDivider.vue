<script>
import panel from './panelState.js'


// The grip between the graph and the bottom panel.  Dragging it says how much of
// the column the panel takes; the arrows step it through collapsed, wherever it
// was last left, and the whole column.  Double-click puts back the default.
export default {
  name: 'PanelDivider',


  data() {return {panel}},


  created() {this.drag = null},


  methods: {
    // The column, measured once: it neither moves nor resizes during the drag
    onDown(e) {
      this.drag = {rect: this.$el.parentElement.getBoundingClientRect(),
        id: e.pointerId}
      this.$el.setPointerCapture(e.pointerId)
    },


    onMove(e) {
      if (!this.drag) return
      const r = this.drag.rect
      panel.setFrac((r.bottom - e.clientY) / r.height, true)
    },


    onUp() {
      if (!this.drag) return
      this.$el.releasePointerCapture?.(this.drag.id)
      this.drag = null
    },
  },
}
</script>


<template lang="pug">
.panel-divider(@pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
  @pointercancel="onUp", @lostpointercapture="onUp", @dblclick="panel.reset()",
  title="Drag to resize; double-click to reset")
  .pd-arrows(@pointerdown.stop="", @dblclick.stop="")
    .fa.fa-caret-up(title="Show more of the panel", @click="panel.up()")
    .fa.fa-caret-down(title="Show more of the graph", @click="panel.down()")
</template>


<style lang="stylus">
.panel-divider
  position relative
  height 6px
  flex none
  cursor ns-resize
  background #2a2a2a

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
