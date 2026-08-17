<script>
import BaseCtrl     from './BaseCtrl.vue'
import {voiceColor} from './voiceColor.js'


// Cap extent along the travel axis, in px.  The layout and the pointer maths
// have to agree on it, so it lives here rather than in the stylesheet.
const CAP = 13


// A mixer fader: a cap riding a groove, vertical or horizontal.  Orientation
// follows the element's own shape unless `orient` says otherwise, so an element
// dragged tall in the face editor becomes a vertical fader.  Absolute, unlike
// the knob: the cap goes to the press and follows the pointer from there, and
// its travel is the box less the cap, so the ends are min and max exactly.
export default {
  name:    'FaderCtrl',
  extends: BaseCtrl,


  data() {return {klass: 'fader-ctrl'}},


  computed: {
    vertical() {
      const {orient, l, r, t, b, w = 1, h = 1} = this.ui
      if (orient) return orient == 'v'

      // Stretched between both anchors on an axis: that axis is the long one.
      // Units don't matter -- both sides of the comparison are the element's.
      const across = l != undefined && r != undefined ? Infinity : w
      const along  = t != undefined && b != undefined ? Infinity : h

      return across < along
    },


    travel() {return `(100% - ${CAP}px)`},


    capStyle() {
      const pos = `calc(${this.percent} * ${this.travel})`
      return this.vertical
        ? {height: `${CAP}px`, bottom: pos} : {width: `${CAP}px`, left: pos}
    },


    // Up to the middle of the cap, so the fill meets it wherever it sits
    fillStyle() {
      const size = `calc(${this.percent} * ${this.travel} + ${CAP / 2}px)`
      return this.vertical ? {height: size} : {width: size}
    },


    // Along the travel, in the same terms the cap and the ticks use, so
    // everything on the fader agrees at the same value
    at() {
      return p => `calc(${Math.max(0, Math.min(1, p))} * ${this.travel} ` +
        `+ ${CAP / 2}px)`
    },


    // How far modulation may take this, drawn from where the fader is set to
    // where the depth reaches: the fader's answer to the knob's mod ring.  A
    // negative depth runs the other way, so the band starts at whichever end
    // is lower.
    modStyle() {
      const mod = this.modValue ?? 0
      if (!mod) return null

      const from = Math.max(0, Math.min(1, this.percent + Math.min(mod, 0)))
      const to   = Math.max(0, Math.min(1, this.percent + Math.max(mod, 0)))
      const len  = `calc(${to - from} * ${this.travel})`

      return this.vertical
        ? {bottom: this.at(from), height: len}
        : {left:   this.at(from), width:  len}
    },


    // The end of that range, so a depth still reads when the band is short
    modEdgeStyle() {
      const pos = this.at(this.percent + (this.modValue ?? 0))
      return this.vertical ? {bottom: pos} : {left: pos}
    },


    // While the depth is being dragged it is what the readout should say
    readout() {
      if (!this.mod) return this.display
      const pct = Math.round((this.modValue ?? 0) * 100)
      return `${0 < pct ? '+' : ''}${pct}%`
    },


    // Where the DSP actually is, one tick per voice, riding the same travel as
    // the cap so a tick and the cap agree at the same value
    voiceTicks() {
      return this.actualMarks.map(m => {
        const pos = `calc(${m.at} * ${this.travel} + ${CAP / 2}px - 1px)`

        return {vo: m.vo, style: {
          background: voiceColor(m.vo, m.live ? 1 : 0.55),
          ...(this.vertical ? {bottom: pos} : {left: pos}),
        }}
      })
    },
  },


  methods: {
    percentAt(e) {
      const box    = this.$el.getBoundingClientRect()
      const travel = Math.max(1, (this.vertical ? box.height : box.width) - CAP)

      const p = this.vertical
        ? 1 - (e.clientY - box.top  - CAP / 2) / travel
        :     (e.clientX - box.left - CAP / 2) / travel

      return Math.max(0, Math.min(1, p))
    },


    slideTo(e) {
      const value = this.getUnscaledValue(this.percentAt(e))
      if (value == this.value) return
      this.sendValue(this.value = value)
      this.config.value = value       // the live mirror, as the knob keeps
    },


    // Absolute, unlike the knob -- except while the depth is being dragged,
    // which is relative and belongs to BaseCtrl
    onPointerDown(e) {
      this.$super('onPointerDown', e)
      if (this.dragging && !this.mod) this.slideTo(e)
    },


    onPointerMove(e) {
      if (this.mod) return this.$super('onPointerMove', e)
      if (this.dragging) this.slideTo(e)
    },
  }
}
</script>


<template lang="pug">
.fd-body(:class="{vert: vertical}")
  .fd-slot
    .fd-fill(:style="fillStyle")
  .fd-mod(v-if="modStyle", :style="modStyle")
  .fd-mod-edge(v-if="modStyle", :style="modEdgeStyle")
  .fd-tick(v-for="t in voiceTicks", :key="t.vo", :style="t.style")
  .fd-cap(:style="capStyle")
  .fd-read(v-if="dragging") {{readout}}
</template>


<style lang="stylus" scoped>
.fader-ctrl
  flex-direction column
  align-items center
  user-select none

  .fd-body
    flex 1
    align-self stretch
    position relative
    cursor ew-resize

    &.vert
      cursor ns-resize

    // The groove: a recess down the middle of the long axis
    .fd-slot
      position absolute
      top 50%
      left 0
      right 0
      height 5px
      margin-top -2.5px
      overflow hidden
      background #141414
      border 1px solid #333
      border-radius 3px

      .fd-fill
        position absolute
        left 0
        bottom 0
        height 100%
        background #cf0f76

    &.vert .fd-slot
      top 0
      bottom 0
      left 50%
      right auto
      width 5px
      height auto
      margin 0 0 0 -2.5px

      .fd-fill
        width 100%
        height auto

    // How far modulation may take it: a band beside the groove, so it never
    // fights the fill, with a line at the end of its reach
    .fd-mod
      position absolute
      top calc(50% + 5px)
      height 3px
      background rgba(#cf0f76, 0.45)
      border-radius 2px
      pointer-events none

    .fd-mod-edge
      position absolute
      top calc(50% + 4px)
      height 5px
      width 1px
      background #cf0f76
      pointer-events none

    &.vert
      .fd-mod
        top auto
        left calc(50% + 5px)
        width 3px
        height auto

      .fd-mod-edge
        top auto
        left calc(50% + 4px)
        width 5px
        height 1px

    // What the DSP actually used, per voice: a thin tick across the groove,
    // behind the cap so a modulated fader still reads as one control
    .fd-tick
      position absolute
      top 25%
      bottom 25%
      width 2px

    &.vert .fd-tick
      top auto
      left 25%
      right 25%
      width auto
      height 2px

    // The cap, across the groove
    .fd-cap
      position absolute
      top 0
      bottom 0
      background linear-gradient(to right, #f4f4f4, #d0d0d0)
      border 1px solid #222
      border-radius 2px
      box-shadow 0 1px 3px rgba(#000, 0.5)

      &:after
        content ''
        position absolute
        top 50%
        left 1px
        right 1px
        border-top 1px solid #888

    &.vert .fd-cap
      top auto
      left 0
      right 0
      background linear-gradient(to bottom, #f4f4f4, #d0d0d0)

      &:after
        top auto
        left 50%
        right auto
        bottom 1px
        top 1px
        border-top none
        border-left 1px solid #888

    // Only while moving, like a mixer's transient readout
    .fd-read
      position absolute
      left 50%
      top 50%
      transform translate(-50%, -50%)
      padding 0 3px
      font-size 8.5pt
      color #eee
      background rgba(#000, 0.75)
      border-radius 2px
      white-space nowrap
      pointer-events none
</style>
