<script>
import {SEQ_MODES} from '../engine/seqData.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// One lane of a beat: a bar per step, dragged with the mouse.
//
// The row is drawn over a SPAN rather than over its own length -- the span
// being the longest lane in the stack -- so every lane puts a step of the same
// size in the same place and the beats line up down the whole component.  A
// lane shorter than the span simply stops: past its last step there is nothing
// to draw and nothing to drag on.
//
// Where the values live is the host's business (see components/BeatSeqEditor.
// vue): this hands back an array to commit and touches no command layer.  It is
// the same view on the face and in the editor, at whatever size it is given --
// the face just does not let go of `edit`.
export default {
  name: 'SeqRow',
  emits: ['preview', 'commit', 'cancel'],


  props: {
    seq:  {type: Object, required: true},   // {steps, vels, lens}
    span: {type: Number, default: 0},       // columns across the width
    mode: {type: String, default: 'vels'},  // the value array being edited
    head: {type: Number, default: -1},      // play position in steps, or -1
    perBeat: {type: Number, default: 4},    // steps to a beat
    perBar:  {type: Number, default: 16},   // ...and to a bar
    edit: {type: Boolean, default: false},
  },


  // Neither is reactive: the canvas is drawn imperatively, and a reactive proxy
  // of the drag's value array cannot be postMessage'd to the worker
  created() {
    this.drag  = null
    this.scene = null
  },


  computed: {
    steps() {return Math.max(1, Math.round(this.seq.steps || 1))},
    cols()  {return Math.max(this.steps, Math.round(this.span) || 0)},
    lane()  {return SEQ_MODES.find(m => m.key == this.mode) ?? SEQ_MODES[0]},
    vals()  {return this.seq[this.mode] ?? []},
  },


  watch: {
    seq:  {handler() {this.redraw()}, deep: true},
    mode()  {this.redraw()},
    cols()  {this.redraw()},
    head()  {this.paint()},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.redraw())
    this.ro.observe(this.$refs.canvas)
    this.redraw()
  },


  beforeUnmount() {this.ro?.disconnect()},


  methods: {
    // Client coords to canvas-buffer coords: the grid may be CSS-scaled by the
    // pan/zoom, so the displayed rect is not the buffer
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


    barW()   {return this.$refs.canvas.width / this.cols},
    colAt(x) {return clamp(Math.floor(x / this.barW()), 0, this.steps - 1)},
    valAt(y) {return clamp(1 - y / this.$refs.canvas.height, 0, 1)},


    onDown(e) {
      if (!this.edit || (e.button && e.button != 2)) return
      e.preventDefault()
      e.stopPropagation()

      const el = this.$refs.canvas
      el.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId

      // Holes filled, and whatever lies past the steps kept: shrinking a
      // pattern is not this editor's business to make destructive
      const vals = this.vals.slice()
      for (let i = 0; i < this.steps; i++) vals[i] ??= this.lane.default

      this.drag = {vals, erase: e.button == 2,
        start: this.colAt(this.px(e))}
      this.paintAt(e)
    },


    onMove(e) {if (this.drag) this.paintAt(e)},


    // Set a column's value from the pointer.
    //
    // A drag stays on the column it STARTED on: setting one step's velocity is
    // a vertical gesture, and a hand that strays sideways doing it should not
    // rewrite the steps either side.  Holding Shift takes the lock off, which
    // is what draws a run or a slope across several columns.
    //
    // Shift is read per move rather than sampled at the press, so it can be
    // taken hold of part way through a drag.  The ramp then runs from where the
    // drag began, since nothing outside that column has been touched yet.
    paintAt(e) {
      const d   = this.drag
      const col = e.shiftKey ? this.colAt(this.px(e)) : d.start
      const val = d.erase ? this.lane.default : this.valAt(this.py(e))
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


    onUp() {
      if (!this.drag) return
      const {vals} = this.drag
      this.drag = null
      this.release()

      if (this.changed(vals)) this.$emit('commit', vals)
      else this.redraw()
    },


    changed(vals) {
      const cur = this.vals
      if (vals.length != cur.length) return true
      return vals.some((v, i) => v != (cur[i] ?? this.lane.default))
    },


    // Abandoned without committing (Escape, or lost capture)
    cancel() {
      if (!this.drag) return
      this.drag = null
      this.release()
      this.$emit('cancel')
      this.redraw()
    },


    release() {
      const el = this.$refs.canvas
      if (this.dragId != null && el?.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // The right button erases here, so it must not also open the component's
    // menu.  Only while this row is editable: on the face the menu still wins.
    onMenu(e) {
      if (!this.edit) return
      e.preventDefault()
      e.stopPropagation()
    },


    onKey(e) {
      if (e.key != 'Escape' || !this.drag) return   // else let it bubble
      e.preventDefault()
      e.stopPropagation()
      this.cancel()
    },


    // Rebuild the cached scene, then paint it.  Runs when something changes --
    // NOT on every playhead frame; that is what paint() is for.
    redraw() {
      const el = this.$refs.canvas
      if (!el) return
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      if (el.width != w)  el.width  = w
      if (el.height != h) el.height = h

      let s = this.scene
      if (!s) s = this.scene = document.createElement('canvas')
      if (s.width != w)  s.width  = w
      if (s.height != h) s.height = h

      this.render(s.getContext('2d'), w, h)
      this.paint()
    },


    paint() {
      const el = this.$refs.canvas
      if (!el || !this.scene) return
      const ctx = el.getContext('2d')
      ctx.drawImage(this.scene, 0, 0)

      const at = this.head
      if (at < 0) return

      // The step under the head, then the head itself: which step is sounding
      // is what reads at a lane's height, and the line is what reads across
      // the stack
      const bw = this.barW()
      const x  = at * bw

      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.fillRect(Math.floor(at) * bw, 0, Math.max(1, bw), el.height)
      ctx.strokeStyle = '#fff'
      this.line(ctx, x, 0, x, el.height)
    },


    render(ctx, w, h) {
      const bw   = w / this.cols
      const gate = SEQ_MODES[0]              // the lane that says what sounds
      const end  = this.steps * bw           // where this lane runs out

      ctx.fillStyle = '#1e1e1e'
      ctx.fillRect(0, 0, w, h)

      // Past the last step: the row is drawn to the span so the beats line up,
      // and what is beyond this lane has to read as not being part of it
      if (end < w) {
        ctx.fillStyle = '#141414'
        ctx.fillRect(end, 0, w - end, h)
      }

      // Alternate bars, so the beat reads at any step count or zoom
      ctx.fillStyle = '#262626'
      for (let i = 0; i < this.steps; i += this.perBar * 2)
        ctx.fillRect(i * bw, 0, Math.min(this.perBar, this.steps - i) * bw, h)

      // A divider per step, and a brighter one per beat, each once the steps
      // are wide enough to tell apart
      if (4 <= bw) this.divisions(ctx, h, bw, 1, 1, '#4d4d4d')
      if (2 <= bw * this.perBeat)
        this.divisions(ctx, h, bw, this.perBeat, this.perBeat, '#6a6a6a')

      // The value being edited, over a ghost of the gate lane -- which steps
      // sound at all is context every other value is read against
      if (this.mode == gate.key) this.bars(ctx, h, bw, gate, 1, null)
      else {
        this.bars(ctx, h, bw, gate, 0.3, null)
        this.bars(ctx, h, bw, this.lane, 1, this.valsOf(gate.key))
      }

      ctx.strokeStyle = '#444'                // floor, so rests still read
      this.line(ctx, 0, h - 0.5, w, h - 0.5)
    },


    // The values to draw for one of a lane's arrays: the live drag copy while
    // it is the one being dragged, else what is committed
    valsOf(key) {
      return this.drag && key == this.mode ? this.drag.vals
        : this.seq[key] ?? []
    },


    // One bar per step, height = value.  `sounds`, when given, is the gate
    // lane's values: a step that rests has nothing to show here.
    bars(ctx, h, bw, lane, alpha, sounds) {
      const pad  = 3 <= bw ? 1 : 0
      const barW = Math.max(1, bw - pad * 2)
      const vals = this.valsOf(lane.key)

      ctx.globalAlpha = alpha

      for (let i = 0; i < this.steps; i++) {
        const v = vals[i] ?? lane.default
        if (!v || (sounds && !sounds[i])) continue
        const x  = i * bw + pad
        const bh = Math.max(1, v * (h - 2))
        ctx.fillStyle = lane.color
        ctx.fillRect(x, h - bh, barW, bh)
        ctx.fillStyle = lane.cap
        ctx.fillRect(x, h - bh, barW, Math.min(2, bh))   // cap, for readability
      }

      ctx.globalAlpha = 1
    },


    // Step dividers from `from`, every `every` steps, in one path
    divisions(ctx, h, bw, from, every, color) {
      ctx.strokeStyle = color
      ctx.beginPath()

      for (let i = from; i < this.steps; i += every) {
        const x = Math.round(i * bw) + 0.5   // crisp, whatever the step width
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }

      ctx.stroke()
    },


    line(ctx, x0, y0, x1, y1) {
      ctx.beginPath()
      ctx.moveTo(x0, y0)
      ctx.lineTo(x1, y1)
      ctx.stroke()
    },
  },
}
</script>


<template lang="pug">
canvas.seq-row(ref="canvas", tabindex="-1", :class="{editable: edit}",
  @pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
  @pointercancel="onUp", @lostpointercapture="cancel",
  @contextmenu="onMenu", @keydown="onKey")
</template>


<style lang="stylus">
.seq-row
  display block
  width 100%
  height 100%
  background #1e1e1e
  outline none
  touch-action none
  cursor pointer

  &.editable
    cursor ns-resize
</style>
