<script>
import Dialog from '../components/Dialog.vue'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// A bar per column, dragged with the mouse: the frame under both the step
// sequencer (see StepSeq.vue) and the Voice Spread.  Collapsed it is a
// read-only preview; clicking it opens the dialog, which is where the toolbar
// and all editing live.  The grid is teleported into the dialog rather than
// re-rendered there, so opening never rebuilds the canvas.
//
// What a column MEANS is the host's -- a step, a voice -- and so is where the
// values are kept: this draws through the host's `render` and hands back an
// array to commit.  Nothing here touches the command layer.
export default {
  name: 'BarGrid',
  components: {Dialog},
  inheritAttrs: false,                       // teleport root; forwarded below
  emits: ['preview', 'commit', 'cancel'],


  props: {
    cols:  {type: Number, required: true},   // columns to draw and drag over
    vals:  {type: Array,  default: () => []},   // what a drag starts from
    fill:  {type: Number, default: 0},       // erase value, and hole filler
    range: {type: Array,  default: () => [0, 1]},   // bottom, top of the canvas
    // (ctx, w, h, drag) -- the scene, cached until something changes.  `drag`
    // is the live array while one is running, else null.
    render:  {type: Function, required: true},
    overlay: {type: Function},               // (ctx, w, h) over the cache
    icon:    {type: String, default: 'th'},
    label:   {type: String, default: 'Edit'},
    dialogClass: {type: String, default: ''},
  },


  data() {
    return {
      expanded: false,                       // the editing dialog is open
      slot:     null,                        // the dialog body, once mounted
    }
  },


  // Drag state is deliberately not reactive: nothing renders from it (the
  // canvas is drawn imperatively) and a reactive proxy of its value array
  // cannot be postMessage'd to the worker.
  created() {this.drag = null},


  watch: {
    cols()  {this.redraw()},
    vals()  {this.redraw()},
    range() {this.redraw()},
  },


  mounted() {
    this.slot = this.$refs.slot             // teleport target, once it exists
    this.ro = new ResizeObserver(() => this.redraw())
    this.ro.observe(this.$refs.canvas)
    this.redraw()
  },


  unmounted() {
    this.ro?.disconnect()
    window.removeEventListener('keydown', this.onEscKey)
  },


  methods: {
    noop() {},


    // Map client coords to canvas-buffer coords.  The grid may be CSS-scaled
    // (pan/zoom), so the displayed rect differs from the drawing buffer.
    px(e) {
      const c = this.$refs.canvas
      const r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    py(e) {
      const c = this.$refs.canvas
      const r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    barW()    {return this.$refs.canvas.width / this.cols},
    colAt(x)  {return clamp(Math.floor(x / this.barW()), 0, this.cols - 1)},


    // The canvas height spans `range`, top first
    valAt(y) {
      const [lo, hi] = this.range
      return clamp(hi - (hi - lo) * y / this.$refs.canvas.height, lo, hi)
    },


    onPointerDown(e) {
      if (e.button && e.button != 2) return

      // Collapsed: a preview only.  The right button is the component's menu,
      // and Ctrl is the grid's copy drag -- neither is ours to eat.
      if (!this.expanded) {
        if (e.button || e.ctrlKey || e.metaKey) return
        e.preventDefault()
        e.stopPropagation()
        return this.open()
      }

      e.preventDefault()
      e.stopPropagation()
      this.$refs.root.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.root.focus()

      // Holes filled, and whatever lies past the columns kept: shrinking is not
      // this editor's business to make destructive
      const vals = this.vals.slice()
      for (let i = 0; i < this.cols; i++) vals[i] ??= this.fill

      this.drag = {vals, erase: e.button == 2, start: this.colAt(this.px(e))}
      this.paintAt(this.px(e), this.py(e), e.shiftKey)
    },


    onPointerMove(e) {
      if (this.drag) this.paintAt(this.px(e), this.py(e), e.shiftKey)
    },


    // Set a column's value from the pointer.
    //
    // A drag stays on the column it STARTED on: setting one step's velocity is
    // a vertical gesture, and a hand that strays sideways doing it should not
    // rewrite the steps either side.  Holding Shift takes the lock off, which
    // is what draws a run or a slope across several columns -- so the sweep is
    // still there, but only when it is asked for.
    //
    // Shift is read per move rather than sampled at the press, so it can be
    // taken hold of part way through a drag.  The ramp then runs from where the
    // drag began, since nothing outside that column has been touched yet.
    paintAt(x, y, shift) {
      const d   = this.drag
      const col = shift ? this.colAt(x) : d.start
      const val = d.erase ? this.fill : this.valAt(y)
      // Columns skipped by a fast drag are ramped from the last value, so a
      // diagonal gesture draws a slope rather than a row of gaps
      const n   = d.last == undefined ? 0 : Math.abs(col - d.last)

      if (!n) d.vals[col] = val
      else {
        const dir = Math.sign(col - d.last)
        for (let i = 1; i <= n; i++)
          d.vals[d.last + i * dir] = d.lastVal + (val - d.lastVal) * i / n
      }

      d.last    = col
      d.lastVal = val
      this.$emit('preview', d.vals)
      this.redraw()
    },


    onPointerUp() {
      if (!this.drag) return
      const {vals} = this.drag
      this.drag = null
      this.release()

      if (this.changed(vals)) this.$emit('commit', vals)
      else this.redraw()
    },


    changed(vals) {
      if (vals.length != this.vals.length) return true
      return vals.some((v, i) => v != (this.vals[i] ?? this.fill))
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      if (!this.drag) return
      this.drag = null
      this.release()
      this.$emit('cancel')
      this.redraw()
    },


    release() {
      const el = this.$refs.root
      if (!el) return
      if (this.dragId != null && el.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // Capture can be lost without a pointerup (e.g. element re-parented)
    onLostCapture() {this.cancelDrag()},


    // Collapsed the grid is inert, so the component's own menu should open
    onContextMenu(e) {
      if (!this.expanded) return
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu
    },


    onKeyDown(e) {
      if (e.key != 'Escape' || !this.drag) return   // else let it bubble
      e.preventDefault()
      e.stopPropagation()
      this.cancelDrag()
    },


    async open() {
      if (this.expanded) return
      this.expanded = true
      window.addEventListener('keydown', this.onEscKey)
      await this.$nextTick()                 // the grid has landed inside

      const closed = this.$refs.dialog.open()
      this.redraw()                          // the body has a size only now
      await closed

      window.removeEventListener('keydown', this.onEscKey)
      this.expanded = false
      this.$nextTick(() => this.redraw())
    },


    // The dialog closes itself on Escape; this only has to get in the way of
    // that while a drag is running, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    // Rebuild the cached scene, then paint it.  Runs when something changes --
    // NOT on every animation frame; that is what repaint() is for.
    redraw() {
      const el = this.$refs.canvas
      if (!el) return
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (el.width  != w) el.width  = w
      if (el.height != h) el.height = h

      let s = this.scene
      if (!s) s = this.scene = document.createElement('canvas')
      if (s.width  != w) s.width  = w
      if (s.height != h) s.height = h

      this.render(s.getContext('2d'), w, h, this.drag?.vals ?? null)
      this.repaint()
    },


    // Blit the cached scene and let the host draw what moves over it.  Cheap
    // enough to run every animation frame.
    repaint() {
      const el = this.$refs.canvas
      if (!el || !this.scene) return
      const ctx = el.getContext('2d')
      ctx.drawImage(this.scene, 0, 0)
      this.overlay?.(ctx, el.width, el.height)
    },
  },
}
</script>


<template lang="pug">
//- The editor is the shared frame (see Dialog.vue).  The grid is teleported
//- into it rather than re-rendered there, so opening never rebuilds the canvas.
//- The frame itself lives on the body: left inline it would be a second root,
//- and so a direct child of the UI cell, whose sizing rules are not meant for a
//- dialog.
teleport(to="body")
  Dialog.bg-dialog(ref="dialog", :class="dialogClass")
    template(#header)
      h2
        .fa(:class="`fa-${icon}`")
        span {{label}}
      .md-tools
        slot(name="tools")
    .bg-dialog-body(ref="slot")

teleport(:to="slot || 'body'", :disabled="!expanded")
  .bar-grid(
    v-bind="$attrs",
    ref="root",
    :class="{'bg-expanded': expanded}",
    tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown"
  )
    //- Editing is the dialog's; collapsed there is nothing for a toolbar to do
    .bg-toolbar(v-if="expanded", @pointerdown.stop="noop", @wheel.stop="noop")
      slot(name="toolbar")
    canvas(ref="canvas")
</template>


<style lang="stylus">
.bar-grid
  display flex
  flex-direction column
  flex 1
  min-height 0
  overflow hidden
  background #1e1e1e
  outline none
  touch-action none

  // Inside the dialog it just fills the body; the frame does the rest
  &.bg-expanded
    width 100%
    height 100%

    canvas
      cursor ns-resize

  .bg-toolbar
    display flex
    align-items center
    gap 2px
    height 18px
    padding 0 4px
    background #262626
    border-bottom 1px solid #111
    overflow-x auto
    font-size 10px
    color #ccc

    > *
      flex-shrink 0

    button, select, input
      font-size 10px
      line-height 1
      color #ccc
      background #333
      border 1px solid #555
      border-radius 3px

    button
      padding 1px 5px
      cursor pointer

      &:hover
        background #444

      // A toggle that is on, as everywhere else (see ui/Curve.vue)
      &.on
        background #00ccff
        border-color #00ccff
        color #000

    label
      display flex
      align-items center
      gap 3px

    .bg-sep
      width 1px
      height 12px
      margin 0 3px
      background #444

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
    cursor pointer


// The shared frame (see Dialog.vue), sized for an editor
.bg-dialog
  width 92vw
  max-width none
  height 50vh
  max-height none

  .dialog-content
    display flex
    padding 0
    overflow hidden

  .bg-dialog-body
    display flex
    flex 1
    min-width 0
</style>
