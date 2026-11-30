<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {Timeline, TIP} from '../ui/editor/timeline.js'
import {fitCanvas, Scene, rescaling} from '../ui/Canvas.js'
import {paintHead, paintCursor} from '../ui/editor/chrome.js'


// The song's timeline on a canvas of its own: the transport bar's.  Everything
// it draws and every gesture on it is ui/editor/timeline.js, which the Lanes draws at
// the top of its own canvas instead (see ui/lanes/LaneStack, `ruler`).
//
// It owns no state: the position, the loop and the view all come in as props
// and every gesture leaves as an event, so the host decides what a seek or a
// loop edit means.
export default {
  name: 'TimeRuler',
  mixins: [rescaling('resize')],


  props: {
    view:    {type: Object, required: true},   // {timed, bpm, beats, start, end}
    // The play head, in song units: null draws none
    pos:     {type: Number, default: 0},
    loop:    {type: Object, default: () => ({on: false, start: 0, end: 0})},
    hover:   {type: Number, default: null},    // another view's hover, to echo
    // Appended to the hover readout: whatever the host has under the cursor
    // that the timeline itself knows nothing about -- a lane's value
    hoverLabel: {type: String, default: ''},
    margins: {type: Object, default: () => ({l: 0, r: 0})},
    // What a seek or a loop edit lands on (see Timeline.snap)
    snap:    {type: Number, default: null},
    loopStrip: {type: Boolean, default: true},
  },


  emits: ['seek', 'loop', 'hover', 'commit', 'play'],


  // `cursor` is the only reactive thing here: what the pointer is over decides
  // it, and the canvas is painted by hand (see paint)
  data() {return {TIP, cursor: 'pointer'}},


  watch: {
    view:    {handler() {this.want('draw')}, deep: true},
    loop:    {handler() {this.want('draw')}, deep: true},
    margins: {handler() {this.want('draw')}, deep: true},
    pos()   {this.want('paint')},
    hover() {this.want('paint')},
    hoverLabel() {this.want('paint')},
  },


  // The picture between frames, and the canvas in CSS px and its bitmap's scale
  // (see resize)
  created() {
    this.scene = new Scene
    this.cw = this.ch = 0
    this.scale = 1
    this.tl = new Timeline((name, value) => this.$emit(name, value))
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(this.$refs.root)
    this.resize()
  },


  unmounted() {
    this.ro?.disconnect()
    cancelAnimationFrame(this.raf)
  },


  methods: {
    // The timeline as the props have it, over the whole canvas and its axis
    // inset by the host's margins
    timeline() {
      const l = this.margins.l

      return Object.assign(this.tl, {box: {x: 0, y: 0, w: this.cw, h: this.ch},
        span: {x: l, w: this.cw - l - this.margins.r}, view: this.view,
        loop: this.loop, snap: this.snap, strip: this.loopStrip})
    },


    ex(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (this.cw / r.width)
    },


    ey(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (this.ch / r.height)
    },


    // Drawn in CSS px, `cw` by `ch`, on a bitmap at the display's resolution
    // (see ui/Canvas.fitCanvas)
    resize() {
      const {w, h, scale} = fitCanvas(this.$refs.canvas)

      this.scale = scale
      this.cw    = w
      this.ch    = h
      this.draw()
    },


    onDown(e) {
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.timeline().down(this.ex(e), this.ey(e), e)
    },


    onDouble(e) {this.timeline().double(this.ex(e), this.ey(e), e)},


    onMove(e) {
      const cursor = this.timeline().move(this.ex(e), this.ey(e), e)
      if (cursor) this.cursor = cursor
    },


    onUp() {
      if (this.dragId != null)
        this.$refs.canvas.releasePointerCapture?.(this.dragId)
      this.dragId = null
      this.tl.up()
    },


    onLeave() {
      if (this.tl.leave()) this.cursor = 'pointer'
    },


    // A redraw, or a repaint of what moves, on the next frame -- which is when
    // a view of lanes draws theirs (see ui/lanes/LaneStack.queue)
    want(what) {
      if (this.wanted != 'draw') this.wanted = what
      this.raf ??= requestAnimationFrame(() => {
        const draw = this.wanted == 'draw'

        this.raf = this.wanted = null
        draw ? this.draw() : this.paint()
      })
    },


    draw() {
      const c = this.$refs.canvas
      if (!c || !c.width) return

      const {ctx} = this.scene.begin(c, this.scale)
      ctx.clearRect(0, 0, this.cw, this.ch)
      this.timeline().paint(ctx)
      this.paint()
    },


    // Blit the ruler, then the cursor, the head and the readout over it -- the
    // only parts that move every frame.  The lines are the ones the lanes draw
    // (see ui/editor/chrome.js).
    paint() {
      const c = this.$refs.canvas
      if (!c?.width || this.scene.el.width != c.width) return
      const ctx = c.getContext('2d')
      this.scene.blit(ctx)
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      const tl   = this.timeline()
      const top  = tl.top()
      const down = {y: top, h: this.ch - top}

      if (this.hover != null) {
        const x = tl.xAt(this.hover)
        paintCursor(ctx, down, x)
        tl.paintReadout(ctx, x, this.hover, this.hoverLabel)
      }

      if (this.pos == null) return

      const x = paintHead(ctx, down, tl.xAt(this.pos), 0, true, 0, true)
      tl.paintFlag(ctx, x)
    },
  },
}
</script>


<template lang="pug">
.time-ruler(ref="root")
  canvas(ref="canvas", :title="loopStrip ? TIP : ''", :style="{cursor}",
    @pointerdown="onDown",
    @dblclick="onDouble",
    @pointermove="onMove",
    @pointerup="onUp",
    @pointercancel="onUp",
    @pointerleave="onLeave",
    @lostpointercapture="onUp")
</template>


<style lang="stylus">
.time-ruler
  position relative
  width 100%
  height 100%

  canvas
    display block
    width 100%
    height 100%
    cursor pointer
</style>
