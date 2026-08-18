<script>
import {sampleCurve, timeWarp, timeUnwarp} from '../algo/CurveShape.js'
import {voicePen} from './voiceColor.js'

// Default margins.  A host that stacks editors on one shared axis passes its
// own (see components/AutomationEditor.vue): the ruler and the readouts are the
// stack's, drawn once, so a lane in it keeps only the plot.
const MARGINS = {l: 34, r: 14, t: 12, b: 26}
const HR    = 5         // point handle radius (px), at `handles` 1
const CR    = 4         // curvature handle radius (px), likewise
const EPS   = 1e-4      // min t gap / flat-segment threshold
const TICKS = [0, 0.25, 0.5, 0.75, 1]   // labelled axis marks
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// Reusable breakpoint-curve editor.  Operates purely on a `points` array
// ([{t, v, c}], t/v in 0..1, c the curvature of the segment starting at each
// point); it owns no engine state.  Drag points to move, drag a segment's
// midpoint handle to bend it, click empty space to add, right-click/Del to
// remove.  Emits `preview` (working shape, live during a drag) and `change`
// (committed shape + previous) so a host can persist/undo however it likes.
export default {
  name: 'CurveEditor',


  props: {
    points:        {type: Array,   required: true},
    bipolar:       {type: Boolean, default: false},
    name:          {type: String,  default: 'curve'},
    scaleLabel:    {type: String,  default: ''},
    readonly:      {type: Boolean, default: false},
    // One `{value, vo, live}` per sounding voice (see voiceValues)
    playheads:     {type: Array,   default: () => []},
    defaultPoints: {type: Array,
      default: () => [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]},
    // Editor prefs; the host owns them (persists per component)
    logTime:       {type: Boolean, default: false},
    snap:          {type: Boolean, default: true},
    gridDiv:       {type: Number,  default: 16},

    // --- Stacked on a shared axis (see MARGINS) -----------------------------
    margins:   {type: Object,   default: () => MARGINS},
    bare:      {type: Boolean,  default: false},   // the host owns the toolbar
    // Vertical grid lines as [{t, major}], for an axis that is not fractions of
    // the span -- an Automation lane is on the song's bars
    gridLines: {type: Array,    default: null},
    // What the time axis snaps to, when it is not the value grid's divisions
    snapTo:    {type: Function, default: null},
    loop:      {type: Object,   default: null},    // {on, start, end}, in t
    hoverT:    {type: Number,   default: null},     // another lane's cursor
    // Handle radius, relative: a lane a few dozen px tall wants smaller dots
    // than a dialog-sized editor.  What can be GRABBED does not shrink with
    // them -- the reach stays the same whatever they are drawn at.
    handles:   {type: Number,   default: 1},
  },


  emits: ['preview', 'change', 'hover', 'update:logTime', 'update:snap',
    'update:gridDiv'],


  watch: {
    // The host has caught up, so the committed copy is no longer needed
    points: {handler() {this.pending = null; this.draw()}, deep: true},
    bipolar()    {this.draw()},
    logTime()    {this.draw()},
    scaleLabel() {this.draw()},
    snap()       {this.draw()},
    gridDiv()    {this.draw()},
    gridLines()  {this.draw()},
    margins:     {handler() {this.resize()}, deep: true},
    loop:        {handler() {this.draw()}, deep: true},
    playheads()  {this.paint()},   // per-frame: blit cache + playheads
    hoverT()     {this.paint()},
  },


  // Not reactive: the shape committed but not yet echoed back (see commit)
  created() {this.pending = null},


  mounted() {
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(this.$refs.root)
    this.resize()
  },


  unmounted() {this.ro?.disconnect()},


  computed: {
    // Handle radii as drawn.  What can be GRABBED is a separate, fixed reach
    // (see hitPoint): small dots must not be hard to catch.
    pointR() {return HR * this.handles},
    curveR() {return CR * this.handles},


    // Grid lines, minor and major.  The time axis takes the host's when it has
    // one -- an Automation lane is on the song's bars, not on fractions of its
    // own span -- while the value axis is always fractions of its range.
    vLines() {
      if (this.gridLines) return this.gridLines

      const out = []
      for (let i = 1; i < this.gridDiv; i++) out.push({t: i / this.gridDiv})
      for (const t of TICKS) out.push({t, major: true})

      return out
    },


    hLines() {
      const out = []
      for (let i = 1; i < this.gridDiv; i++) out.push({v: i / this.gridDiv})
      for (const v of TICKS) out.push({v, major: true})

      return out
    },
  },


  methods: {
    // The shape to render/hit-test: the live working copy while dragging, then
    // the one just committed until the host's `points` catches up with it.
    // A method (not a computed) so it re-reads the non-reactive drag state
    // every draw — a cached computed froze the curve mid-drag.
    shape() {return this.drag?.working ?? this.pending ?? this.points},


    // The plot rect within the canvas buffer
    rect() {
      const c = this.$refs.canvas
      const m = this.margins
      return {x: m.l, y: m.t, w: c.width - m.l - m.r, h: c.height - m.t - m.b}
    },


    // t (0..1) <-> normalized x (0..1), warped for log-time display only
    tNorm(t) {return this.logTime ? timeWarp(t) : t},
    normT(n) {return this.logTime ? timeUnwarp(n) : n},


    xOf(t) {const r = this.rect(); return r.x + this.tNorm(t) * r.w},
    yOf(v) {const r = this.rect(); return r.y + (1 - v) * r.h},
    tOf(x) {const r = this.rect(); return clamp(this.normT((x - r.x) / r.w), 0, 1)},
    vOf(y) {const r = this.rect(); return clamp(1 - (y - r.y) / r.h, 0, 1)},


    // Client -> canvas-buffer coords (rect may be CSS-scaled)
    ex(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    ey(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    clone(pts) {return pts.map(p => ({t: p.t, v: p.v, c: p.c || 0}))},


    // Value snaps to the grid's divisions; time to whatever the host says, which
    // is bars for a lane on the song's axis
    snapV(v) {return this.snap ? Math.round(v * this.gridDiv) / this.gridDiv : v},

    snapT(t) {
      if (!this.snap) return t
      return this.snapTo ? this.snapTo(t) : Math.round(t * this.gridDiv) / this.gridDiv
    },


    resize() {
      const c = this.$refs.canvas
      const w = this.$refs.root.clientWidth
      const h = this.$refs.root.clientHeight - (this.$refs.bar?.clientHeight ?? 0)
      if (c.width != w || c.height != h) {c.width = w; c.height = h}
      this.draw()
    },


    // Curvature handle sits at the segment's midpoint on the drawn curve
    segMidVisible(a, b) {return EPS < Math.abs(b.v - a.v)},


    hitPoint(x, y) {
      const pts = this.shape()
      for (let i = 0; i < pts.length; i++)
        if (Math.hypot(x - this.xOf(pts[i].t), y - this.yOf(pts[i].v)) < HR + 4)
          return i
      return -1
    },


    hitCurve(x, y) {
      const pts = this.shape()
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1]
        if (!this.segMidVisible(a, b)) continue
        const tm = (a.t + b.t) / 2
        const vm = sampleCurve(pts, tm)
        if (Math.hypot(x - this.xOf(tm), y - this.yOf(vm)) < CR + 4) return i
      }
      return -1
    },


    onDown(e) {
      this.$refs.root.focus()
      if (this.readonly || e.button == 2) return
      const x = this.ex(e), y = this.ey(e)
      let i    = this.hitPoint(x, y)

      if (0 <= i) return this.startDrag(e, 'move', i)

      const s = this.hitCurve(x, y)
      if (0 <= s) return this.startDrag(e, 'curve', s)

      // Empty space: insert a point and drag it (commit on release)
      const r = this.rect()
      if (x < r.x - HR || r.x + r.w + HR < x) return
      const working = this.clone(this.points)
      const p       = {t: this.snapT(this.tOf(x)), v: this.snapV(this.vOf(y)), c: 0}
      let k = working.findIndex(q => p.t < q.t)
      if (k < 0) k = working.length
      working.splice(k, 0, p)
      this.startDrag(e, 'move', k, working)
    },


    startDrag(e, mode, index, working) {
      this.selected = mode == 'move' ? index : null
      this.drag = {mode, index, orig: this.clone(this.points),
        working: working ?? this.clone(this.points)}
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.onMove(e)
    },


    onMove(e) {
      const x = this.ex(e), y = this.ey(e)
      this.hover = {t: this.tOf(x), v: this.vOf(y)}   // updates while dragging too
      this.$emit('hover', this.hover.t)

      if (!this.drag) return this.draw()

      const w = this.drag.working

      if (this.drag.mode == 'move') {
        const i    = this.drag.index
        const last = w.length - 1
        const p    = w[i]
        p.v = this.snapV(this.vOf(y))
        // Endpoints keep t; interior points stay ordered between neighbors
        if (i && i < last)
          p.t = clamp(this.snapT(this.tOf(x)), w[i - 1].t + EPS, w[i + 1].t - EPS)

      } else {
        const a = w[this.drag.index], b = w[this.drag.index + 1]
        const r = clamp((this.vOf(y) - a.v) / (b.v - a.v), 0.02, 0.98)
        a.c = clamp(Math.log((1 - r) / r) / 3, -1, 1)
      }

      this.$emit('preview', this.clone(w))
      this.draw()
    },


    onUp() {
      if (!this.drag) return
      this.commit(this.drag.working)
      this.endDrag()
    },


    endDrag() {
      if (this.dragId != null)
        this.$refs.canvas.releasePointerCapture?.(this.dragId)
      this.dragId = null
      this.drag   = null
      this.draw()
    },


    onLeave() {
      this.hover = null
      this.$emit('hover', null)
      this.draw()
    },


    // Esc: drop the drag and restore the host's audio to the committed shape
    cancel() {
      if (!this.drag) return
      this.$emit('preview', this.clone(this.points))
      this.endDrag()
    },


    // A commit goes to the host, which round-trips the edit through the worker,
    // so `points` still holds the OLD shape for a frame or more.  Letting the
    // draw that follows fall back to it flashes the point back to where it was
    // and then forward again, so what was committed is held until the prop
    // arrives (see shape).
    commit(working) {
      this.pending = this.clone(working)
      this.$emit('change', this.clone(working), this.clone(this.points))
    },


    onContext(e) {
      e.preventDefault()
      if (this.readonly) return
      const i = this.hitPoint(this.ex(e), this.ey(e))
      this.remove(i)
    },


    onDblClick(e) {
      if (this.readonly) return
      const s = this.hitCurve(this.ex(e), this.ey(e))
      if (s < 0) return
      const w = this.clone(this.points)
      w[s].c  = 0
      this.commit(w)
    },


    onKey(e) {
      if ((e.key == 'Delete' || e.key == 'Backspace') && this.selected != null) {
        e.preventDefault()
        this.remove(this.selected)
      }
      // Only swallow Esc while dragging; otherwise let the host close its dialog
      if (e.key == 'Escape' && this.drag) {
        this.cancel()
        e.stopPropagation()
      }
    },


    remove(i) {
      // Endpoints are permanent
      if (i <= 0 || i >= this.points.length - 1) return
      const w = this.clone(this.points)
      w.splice(i, 1)
      this.selected = null
      this.commit(w)
    },


    reset() {
      this.selected = null
      this.commit(this.clone(this.defaultPoints))
    },


    onSave() {
      const data = JSON.stringify({version: 1, points: this.clone(this.points)})
      const url  = URL.createObjectURL(new Blob([data], {type: 'application/json'}))
      const a    = document.createElement('a')
      a.href     = url
      a.download = this.name + '.curve.json'
      a.click()
      URL.revokeObjectURL(url)
    },


    onLoad() {
      const inp  = document.createElement('input')
      inp.type   = 'file'
      inp.accept = '.json'
      inp.onchange = () => {
        const file = inp.files[0]
        if (!file) return
        file.text().then(txt => {
          let pts
          try {pts = JSON.parse(txt).points} catch (e) {return}
          if (Array.isArray(pts) && pts.length) this.commit(this.normalize(pts))
        })
      }
      inp.click()
    },


    // Coerce a loaded array into a valid shape: sorted, endpoints at 0/1
    normalize(pts) {
      const out = pts
        .map(p => ({t: clamp(+p.t || 0, 0, 1), v: clamp(+p.v || 0, 0, 1),
          c: clamp(+p.c || 0, -1, 1)}))
        .sort((a, b) => a.t - b.t)
      out[0].t             = 0
      out[out.length - 1].t = 1
      return out
    },


    // Rebuild the cached plot, then paint it plus the playhead.  Runs only on
    // an actual change -- NOT on every playhead frame.
    draw() {
      const c = this.$refs.canvas
      if (!c || !c.width) return

      let s = this.scene
      if (!s) s = this.scene = document.createElement('canvas')
      if (s.width != c.width || s.height != c.height) {
        s.width  = c.width
        s.height = c.height
      }

      this.renderScene(s.getContext('2d'))
      this.paint()
    },


    // Blit the cached plot, then overlay the progress line.  Cheap enough to
    // run every update frame.
    paint() {
      const c = this.$refs.canvas
      if (!c || !this.scene) return
      const ctx = c.getContext('2d')
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.drawImage(this.scene, 0, 0)

      const r = this.rect()

      // The host's cursor, so a stack of lanes shows one line down all of them
      if (this.hoverT != null) {
        const x = Math.round(this.xOf(this.hoverT)) + 0.5
        ctx.strokeStyle = '#666'
        ctx.lineWidth   = 1
        ctx.beginPath()
        ctx.moveTo(x, r.y)
        ctx.lineTo(x, r.y + r.h)
        ctx.stroke()
      }

      // One line per voice: each runs the curve on its own gate, so a chord is
      // several notes at several points in it
      for (const m of this.playheads) {
        const x = Math.round(this.xOf(m.value)) + 0.5

        voicePen(ctx, m.vo, m.live)
        ctx.beginPath()
        ctx.moveTo(x, r.y)
        ctx.lineTo(x, r.y + r.h)
        ctx.stroke()
      }
    },


    renderScene(ctx) {
      const c   = this.$refs.canvas
      const r   = this.rect()
      const pts = this.shape()

      ctx.clearRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#161616'
      ctx.fillRect(r.x, r.y, r.w, r.h)

      // The looped region, the width of the plot -- what shows the alignment
      // when lanes are stacked under one ruler
      if (this.loop?.on && this.loop.start < this.loop.end) {
        const x0 = this.xOf(this.loop.start)
        ctx.fillStyle = 'rgba(255, 204, 51, 0.09)'
        ctx.fillRect(x0, r.y, this.xOf(this.loop.end) - x0, r.h)
      }

      // Grid: minor first, so the heavier lines land on top of it
      for (const major of [false, true]) {
        ctx.strokeStyle = major ? '#3a3a3a' : '#242424'
        ctx.lineWidth   = 1
        ctx.beginPath()

        for (const g of this.vLines)
          if (!!g.major == major) {
            const x = this.xOf(g.t)
            ctx.moveTo(x, r.y)
            ctx.lineTo(x, r.y + r.h)
          }

        for (const g of this.hLines)
          if (!!g.major == major) {
            const y = this.yOf(g.v)
            ctx.moveTo(r.x, y)
            ctx.lineTo(r.x + r.w, y)
          }

        ctx.stroke()
      }

      // Zero line (mid) emphasized in bipolar mode
      if (this.bipolar) {
        ctx.strokeStyle = '#556'
        ctx.beginPath()
        ctx.moveTo(r.x, this.yOf(0.5))
        ctx.lineTo(r.x + r.w, this.yOf(0.5))
        ctx.stroke()
      }

      // Filled area between the curve and zero (bottom, or centre if bipolar)
      const yBase = this.yOf(this.bipolar ? 0.5 : 0)
      ctx.beginPath()
      ctx.moveTo(r.x, yBase)
      for (let px = 0; px <= r.w; px++)
        ctx.lineTo(r.x + px, this.yOf(sampleCurve(pts, this.tOf(r.x + px))))
      ctx.lineTo(r.x + r.w, yBase)
      ctx.closePath()
      ctx.fillStyle = 'rgba(0, 204, 255, 0.18)'
      ctx.fill()

      // Curve (sampled across the buffer, so log-time display renders true)
      ctx.strokeStyle = '#00ccff'
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.beginPath()
      for (let px = 0; px <= r.w; px++) {
        const t = this.tOf(r.x + px)
        const y = this.yOf(sampleCurve(pts, t))
        if (px) ctx.lineTo(r.x + px, y)
        else ctx.moveTo(r.x + px, y)
      }
      ctx.stroke()

      // Curvature handles
      ctx.fillStyle = '#ffaa00'
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1]
        if (!this.segMidVisible(a, b)) continue
        const tm = (a.t + b.t) / 2
        ctx.beginPath()
        ctx.arc(this.xOf(tm), this.yOf(sampleCurve(pts, tm)), this.curveR, 0, 7)
        ctx.fill()
      }

      // Points
      for (let i = 0; i < pts.length; i++) {
        ctx.fillStyle = i === this.selected ? '#fff' : '#00ccff'
        ctx.beginPath()
        ctx.arc(this.xOf(pts[i].t), this.yOf(pts[i].v), this.pointR, 0, 7)
        ctx.fill()
      }

      // Axis tick labels, each only where there is a margin to put it in: a
      // lane in a stack has neither, and the host labels the shared axis once
      ctx.font      = '10px sans-serif'
      ctx.fillStyle = '#888'

      if (20 < this.margins.l) {
        ctx.textAlign = 'right'
        for (const v of TICKS) {
          const val = this.bipolar ? v * 2 - 1 : v
          ctx.fillText(val.toFixed(2), r.x - 4, this.yOf(v) + 3)
        }
      }

      if (this.margins.b < 14) return

      ctx.textAlign = 'center'
      for (const t of TICKS)
        ctx.fillText(t.toFixed(2), this.xOf(t), r.y + r.h + 12)

      // Time scale (bottom-left) and hover coords (bottom-right)
      if (this.scaleLabel) {
        ctx.fillStyle = '#aaa'
        ctx.textAlign = 'left'
        ctx.fillText(this.scaleLabel, 2, c.height - 4)
      }

      if (this.hover) {
        const dv = this.bipolar ? this.hover.v * 2 - 1 : this.hover.v
        ctx.fillStyle = '#888'
        ctx.textAlign = 'right'
        ctx.fillText(`t ${this.hover.t.toFixed(2)}  v ${dv.toFixed(2)}`,
          c.width - 2, c.height - 4)
      }

      ctx.textAlign = 'left'
    },
  },
}
</script>


<template lang="pug">
.curve-editor(ref="root", tabindex="0", @keydown="onKey")
  .ce-bar(v-if="!bare", ref="bar")
    button(:class="{on: logTime}",
      @click="$emit('update:logTime', !logTime)",
      title="Logarithmic time display") log
    button(:class="{on: snap}", @click="$emit('update:snap', !snap)",
      title="Snap to grid") snap
    select.ce-sel(:value="gridDiv",
      @change="$emit('update:gridDiv', +$event.target.value)", title="Grid size")
      option(v-for="d in [4, 8, 16, 32, 64, 128]", :value="d") 1/{{d}}
    span.ce-sep
    button(@click="reset", title="Reset to default curve") Reset
  canvas(ref="canvas",
    @pointerdown="onDown",
    @pointermove="onMove",
    @pointerup="onUp",
    @pointercancel="onUp",
    @pointerleave="onLeave",
    @lostpointercapture="onUp",
    @dblclick="onDblClick",
    @contextmenu="onContext")
</template>


<style lang="stylus">
.curve-editor
  display flex
  flex-direction column
  flex 1
  min-height 0
  outline none
  background #000

  .ce-bar
    display flex
    align-items center
    gap 4px
    padding 4px
    background #111
    border-bottom 1px solid #333

    button
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 2px 8px
      font-size 12px
      cursor pointer

      &:hover
        background #3a3a3a

      &.on
        background #00ccff
        color #000
        border-color #00ccff

    .ce-sel
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 2px 4px
      font-size 12px

    .ce-sep
      flex 1

  canvas
    flex 1
    min-height 0
    width 100%
    display block
</style>
