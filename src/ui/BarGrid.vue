<script>
import panelView from './panelView.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// A bar per column, dragged with the mouse: the frame under the Voice Spread
// and the Chord Grid.  A Beat Seq lane is the same gesture over its own canvas,
// since a stack of lanes shares one frame rather than each carrying one (see
// ui/SeqRow.vue).
//
// It draws in TWO places and always both: a read-only preview on the
// component's own face, and -- while it is open -- the editor in the bottom
// panel, which is where the toolbar and all editing live (see panelView.js).
// The face is where the pattern is read at a glance, so it keeps showing it
// while it is being edited rather than going blank.
//
// What a column MEANS is the host's -- a step, a voice -- and so is where the
// values are kept: this draws through the host's `render` and hands back an
// array to commit.  Nothing here touches the command layer.
export default {
  name: 'BarGrid',
  mixins: [panelView],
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
  },


  // Neither is reactive: nothing renders from them (the canvas is drawn
  // imperatively), and a reactive proxy of the drag's value array cannot be
  // postMessage'd to the worker.  One scene cache per canvas -- the preview and
  // the editor are different sizes.
  created() {
    this.drag   = null
    this.scenes = new Map
    this.editCv = null
  },


  computed: {
    viewLabel() {return this.label},
    viewIcon()  {return `fa-${this.icon}`},
  },


  watch: {
    cols()  {this.redraw()},
    vals()  {this.redraw()},
    range() {this.redraw()},

    // The editor comes and goes; only Escape-during-a-drag is ours to intercept
    // while it is there
    expanded(on) {
      if (on) window.addEventListener('keydown', this.onEscKey)
      else {
        window.removeEventListener('keydown', this.onEscKey)
        this.drop(this.editCv)
        this.editCv = null
      }

      this.$nextTick(() => {
        if (on) this.ro.observe(this.editCv = this.$refs.editCanvas)
        this.redraw()
      })
    },
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.redraw())
    this.ro.observe(this.$refs.canvas)
    this.redraw()
  },


  beforeUnmount() {
    this.ro?.disconnect()
    window.removeEventListener('keydown', this.onEscKey)
  },


  methods: {
    noop() {},


    // A press on the face opens the editor, whether or not it is already open --
    // it brings its tab back to the front.  The right button is the component's
    // menu and Ctrl is the grid's copy drag; neither is ours to eat.
    onPreviewDown(e) {
      if (e.button || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      this.open()
    },


    // Map client coords to editor-canvas-buffer coords.  The grid may be
    // CSS-scaled (pan/zoom), so the displayed rect differs from the buffer.
    // Only the editor is dragged on -- the face stays a preview.
    px(e) {
      const c = this.$refs.editCanvas
      const r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    py(e) {
      const c = this.$refs.editCanvas
      const r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    barW()    {return this.$refs.editCanvas.width / this.cols},
    colAt(x)  {return clamp(Math.floor(x / this.barW()), 0, this.cols - 1)},


    // The canvas height spans `range`, top first
    valAt(y) {
      const [lo, hi] = this.range
      return clamp(hi - (hi - lo) * y / this.$refs.editCanvas.height, lo, hi)
    },


    onPointerDown(e) {
      if (e.button && e.button != 2) return

      e.preventDefault()
      e.stopPropagation()
      this.$refs.editRoot.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.editRoot.focus()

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
      const el = this.$refs.editRoot
      if (!el) return
      if (this.dragId != null && el.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // Capture can be lost without a pointerup (e.g. element re-parented)
    onLostCapture() {this.cancelDrag()},


    // The right button erases in the editor, so it must not also open the
    // component's menu.  On the face it still should, which is why this is only
    // on the editor's root.
    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()
    },


    onKeyDown(e) {
      if (e.key != 'Escape' || !this.drag) return   // else let it bubble
      e.preventDefault()
      e.stopPropagation()
      this.cancelDrag()
    },


    open() {this.openView()},


    // App closes the view on Escape; this only has to get in the way of that
    // while a drag is running, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      e.stopPropagation()
      this.cancelDrag()
    },


    // Every canvas this grid draws on: the face's preview, and the editor's
    // while it is open.  Both always show the same thing.
    canvases() {
      return [this.$refs.canvas, this.$refs.editCanvas].filter(Boolean)
    },


    // Rebuild the cached scene, then paint it.  Runs when something changes --
    // NOT on every animation frame; that is what repaint() is for.
    redraw() {for (const el of this.canvases()) this.redrawOn(el)},


    redrawOn(el) {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (el.width  != w) el.width  = w
      if (el.height != h) el.height = h

      let s = this.scenes.get(el)
      if (!s) this.scenes.set(el, s = document.createElement('canvas'))
      if (s.width  != w) s.width  = w
      if (s.height != h) s.height = h

      this.render(s.getContext('2d'), w, h, this.drag?.vals ?? null)
      this.paintOn(el)
    },


    // Blit the cached scene and let the host draw what moves over it.  Cheap
    // enough to run every animation frame.
    repaint() {for (const el of this.canvases()) this.paintOn(el)},


    paintOn(el) {
      const s = this.scenes.get(el)
      if (!s) return
      const ctx = el.getContext('2d')
      ctx.drawImage(s, 0, 0)
      this.overlay?.(ctx, el.width, el.height)
    },


    // A canvas that has gone away takes its cache and its observer with it
    drop(el) {
      if (!el) return
      this.ro?.unobserve(el)
      this.scenes.delete(el)
    },
  },
}
</script>


<template lang="pug">
//- The preview on the component's face.  It stays there while the editor is
//- open -- a face gone blank hides the very thing being edited -- and a press on
//- it opens the editor, or brings its tab back to the front.
.bar-grid(v-bind="$attrs", @pointerdown="onPreviewDown")
  canvas(ref="canvas")

//- ...and the editor, in the bottom panel, which is where the toolbar and all
//- editing live (see panelView.js).  The library pair sits at the far end of the
//- toolbar -- it acts on the whole thing, where the rest of the bar is what is
//- being edited.
teleport(v-if="expanded", :to="viewSlot")
  .bar-grid.bg-expanded(
    ref="editRoot",
    tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown"
  )
    .bg-toolbar(@pointerdown.stop="noop", @wheel.stop="noop")
      slot(name="toolbar")
      .bg-tools
        slot(name="tools")
    canvas(ref="editCanvas")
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

  // In the panel it just fills the tab; the panel does the rest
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

    // The library pair, pushed to the far end (see the tools slot)
    .bg-tools
      display flex
      gap 8px
      margin-left auto
      padding-left 8px

      i
        color #9cf
        cursor pointer

        &:hover
          color #fff

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
    cursor pointer
</style>
