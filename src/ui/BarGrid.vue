<script>
import elBox   from './elBox.js'
import {isPrimary, isRemove} from './pointer.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// A bar per column, dragged with the mouse: the frame under the Voice Spread
// and the Chord Grid.  A Beat Seq lane is the same gesture over its own canvas,
// since a stack of lanes shares one frame rather than each carrying one (see
// ui/SeqRow.vue).
//
// One canvas, at whatever size it is given: a read-only preview in a grid cell,
// and the editor -- toolbar, drag, right-button erase -- wherever there is room
// for one (see elBox.js).  A face element and its panel are two INSTANCES of
// this, not two halves of one, so the face goes on showing the pattern at a
// glance while the panel is what it is edited in.
//
// What a column MEANS is the host's -- a step, a voice -- and so is where the
// values are kept: this draws through the host's `render` and hands back an
// array to commit.  Nothing here touches the command layer.
export default {
  name:   'BarGrid',
  mixins: [elBox],
  emits:  ['preview', 'commit', 'cancel'],


  props: {
    cols:  {type: Number, required: true},   // columns to draw and drag over
    vals:  {type: Array,  default: () => []},   // what a drag starts from
    fill:  {type: Number, default: 0},       // erase value, and hole filler
    range: {type: Array,  default: () => [0, 1]},   // bottom, top of the canvas
    // (ctx, w, h, drag) -- the scene, cached until something changes.  `drag`
    // is the live array while one is running, else null.
    render:  {type: Function, required: true},
    overlay: {type: Function},               // (ctx, w, h) over the cache
  },


  // Whether a drag sweeps across the columns it crosses.  Panel state, not the
  // document's: it decides what the next gesture writes, not what is stored.
  data() {return {sweep: false}},


  // Neither is reactive: nothing renders from them (the canvas is drawn
  // imperatively), and a reactive proxy of the drag's value array cannot be
  // postMessage'd to the worker.
  created() {
    this.drag  = null
    this.scene = null
  },


  watch: {
    cols()  {this.redraw()},
    vals()  {this.redraw()},
    range() {this.redraw()},

    // Only Escape-during-a-drag is ours to intercept, and only where there is
    // dragging to do.
    //
    // `immediate`, or this never runs at all: `roomy` is `!!panelHost`, which
    // is already true when a panel mounts one of these, so the watcher had
    // nothing to fire on and the window listener was never added.  Escape then
    // worked only through the focused canvas, and any path that took focus
    // away mid-drag lost the cancel.
    roomy: {immediate: true, handler(on) {
      if (on) window.addEventListener('keydown', this.onEscKey)
      else window.removeEventListener('keydown', this.onEscKey)
    }},
  },


  mounted() {this.redraw()},


  beforeUnmount() {window.removeEventListener('keydown', this.onEscKey)},


  methods: {
    noop() {},


    // Map client coords to canvas-buffer coords.  The grid may be CSS-scaled
    // (pan/zoom), so the displayed rect differs from the buffer.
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
      if (!isPrimary(e) && !isRemove(e)) return

      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$el.focus()

      // Holes filled, and whatever lies past the columns kept: shrinking is not
      // this editor's business to make destructive
      const vals = this.vals.slice()
      for (let i = 0; i < this.cols; i++) vals[i] ??= this.fill

      this.drag = {vals, erase: isRemove(e), start: this.colAt(this.px(e))}
      this.paintAt(this.px(e), this.py(e))
    },


    onPointerMove(e) {
      if (this.drag) this.paintAt(this.px(e), this.py(e))
    },


    // Set a column's value from the pointer.
    //
    // A drag stays on the column it STARTED on: setting one step's velocity is
    // a vertical gesture, and a hand that strays sideways doing it should not
    // rewrite the steps either side.  The sweep mode takes the lock off, which
    // is what draws a run or a slope across several columns.
    //
    // A MODE on the toolbar, not the Shift it used to be: Shift means "extend
    // the selection" everywhere else, and a modifier that silently changes
    // what a drag writes is invisible until it has done it (Joseph,
    // 2026-09-02; see docs/Mouse_Input.md).
    paintAt(x, y) {
      const d   = this.drag
      const col = this.sweep ? this.colAt(x) : d.start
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
      const el = this.$el
      if (!el) return
      if (this.dragId != null && el.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // Capture can be lost without a pointerup (e.g. element re-parented)
    onLostCapture() {this.cancelDrag()},


    // Double-click puts ONE column back to its default, as a double-click
    // resets a value everywhere (see docs/Mouse_Input.md).  Right-drag erases
    // a whole run; this is the single one, which had no gesture at all.
    onDblClick(e) {
      if (!this.roomy) return
      e.preventDefault()
      e.stopPropagation()

      const vals = this.vals.slice()
      for (let i = 0; i < this.cols; i++) vals[i] ??= this.fill
      vals[this.colAt(this.px(e))] = this.fill
      this.$emit('commit', vals)
    },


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


    // App closes the view on Escape; this only has to get in the way of that
    // while a drag is running, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      e.stopPropagation()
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
//- One root, dragged on only where there is room to drag: in a grid cell the
//- press goes on through, so the component still moves by it and a click on it
//- opens the panel (see Grid.openPanel).  The library pair sits at the
//- far end of the toolbar -- it acts on the whole thing, where the rest of the
//- bar is what is being edited.
.bar-grid.el-stack(:class="{'bg-big': roomy}", tabindex="0",
  @pointerdown="roomy && onPointerDown($event)",
  @pointermove="roomy && onPointerMove($event)",
  @pointerup="roomy && onPointerUp($event)",
  @pointercancel="roomy && onPointerUp($event)",
  @lostpointercapture="roomy && onLostCapture()",
  @contextmenu="roomy && onContextMenu($event)",
  @dblclick="onDblClick", @keydown="onKeyDown")
  //- Only where there is something in it: a host that puts the transforms on
  //- its own toolbar leaves both slots empty, and an empty 18px strip inside the
  //- grid is 18px of the editor gone (see panels/Distortion.vue)
  .bg-toolbar.panel-bar(v-if="roomy", @pointerdown.stop="noop",
    @wheel.stop="noop")
    //- The host's file pair leads, as it leads every panel toolbar (see
    //- ui/PanelFile.vue).  It used to sit at the far end as two bare icons.
    slot(name="tools")
    //- Only where there is a pair to fence off: three of the four hosts put
    //- nothing in that slot (see ui/ChordBars.vue, HarmBars, ChordGrid)
    span.pb-rule(v-if="$slots.tools")
    button.bg-sweep(:class="{on: sweep}", @click="sweep = !sweep",
      title="Draw across the columns a drag crosses, ramping any it skips")
      | sweep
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

  // With room it is the editor; the box around it does the rest
  &.bg-big
    width 100%
    height 100%

    canvas
      cursor ns-resize

  .bg-sweep
    flex none
    font-size 10px
    line-height 1
    padding 1px 5px
    color #ccc
    background #333
    border 1px solid #555
    border-radius 3px
    cursor pointer

    &:hover
      background #444

    &.on
      color #fff
      background #3a5a8a
      border-color #5a7aaa

  // The bar's look, at this bar's size: a grid's strip is 18px because that
  // height comes out of the editor under it, so the type and the padding stay
  // its own and only the colours are shared (see `.panel-bar`).
  .bg-toolbar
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

    select, input
      font-size 10px
      line-height 1
      color #ccc
      background #2e2e2e
      border 1px solid #444
      border-radius 3px

    button
      font-size 10px
      padding 1px 5px
      min-width 0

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
    height 100%
    width 100%
    display block
    cursor pointer
</style>
