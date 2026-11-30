<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {cycle, binsOf, PRESETS, MAX_HARM} from '../algo/Harmonics.js'
import {soloColor, PHOSPHOR} from './voiceColor.js'
import {isPan, isRemove} from './pointer.js'
import {fitCanvas, rescaling} from './Canvas.js'

// Reusable harmonic bin editor: an amplitude row, a phase row, and the cycle
// they add up to.  Operates purely on `{amps, phases}` arrays and owns no engine
// state -- it emits `preview` while a drag is live and `change` when one is
// committed, so a host persists and undoes however it likes (see
// ui/kinds/curve/CurveCanvas.vue, the same split).
//
// Drag across either row to draw a run of bins, which is how a slope gets set
// without twenty separate clicks.  Right-click a bin to zero it.  Esc abandons
// a drag: the bins go back and `cancel` says so, for the host to put back what
// it auditioned.
//
// The cycle at the top is drawn from the same algo the DSP builds its table
// with, so it is the waveform that will actually sound -- including the
// peak-normalization, which is why adding a harmonic moves the whole shape.
//
// `wave` turns that pane off, for a host that already draws the shape above the
// rows and draws it differently: a frame document does not normalize, so this
// module's cycle would be a picture of a DIFFERENT waveform sitting under the
// real one (see ui/FrameHarm.vue).

const MARGIN = {l: 30, r: 10, t: 8, b: 18}
const GAP    = 10        // px between the three panes
const SHARE  = [0.44, 0.31, 0.25]   // cycle / amplitude / phase, of the height
const clamp  = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


export default {
  name: 'HarmonicsEditor',
  mixins: [rescaling('resize')],


  props: {
    amps:     {type: Array, default: () => [1]},
    phases:   {type: Array, default: () => []},
    readonly: {type: Boolean, default: false},
    bare:     {type: Boolean, default: false},   // the host owns the toolbar
    wave:     {type: Boolean, default: true},    // ...and the shape, if false
    // The phosphor the bins are drawn in, which is the HOST's (see voiceColor.js)
    hue:      {type: Number,  default: PHOSPHOR.cyan},
  },


  emits: ['preview', 'change', 'cancel'],


  // A frame editor's sweep toggle, where there is one: off, a drag holds to
  // the bin it started on, as the Chebyshev row's does (see BarGrid).  It
  // always swept before, and still does with nothing to say otherwise.
  inject: {barSweep: {default: null}},

  data() {return {hover: -1}},


  watch: {
    // A drag's own preview comes back through these too (see settled)
    amps:   {handler() {this.settled()}, deep: true},
    phases: {handler() {this.settled()}, deep: true},
    wave()  {this.wantDraw()},
  },


  // Not reactive: the working copy during a drag, and the frame a draw waits on
  created() {
    this.pending = null
    this.raf     = null
    this.drag    = null
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(this.$refs.root)
    this.resize()
  },


  unmounted() {
    this.ro?.disconnect()
    if (this.raf) cancelAnimationFrame(this.raf)
    this.unlisten()
  },


  computed: {
    presets() {return Object.keys(PRESETS)},

    // Cycle / amplitude / phase, of the height.  A zero share is a pane that is
    // not drawn and takes no gap either (see panes).
    shares() {return this.wave ? SHARE : [0, 0.56, 0.44]},
  },


  methods: {
    // What is drawn: the drag's working copy while one is live, else the props,
    // padded to MAX_HARM so a short stored bag draws as the zeros it means.
    // A method, not a computed, so it re-reads the non-reactive drag state
    // every draw -- a cached computed would freeze the bins mid-drag (the same
    // trap LaneStack.shape() documents).
    bins() {
      return this.pending ?? binsOf({amps: this.amps, phases: this.phases})
    },


    // --- geometry ---------------------------------------------------------
    // The three panes, top to bottom, each as {y, h}.  A share of zero is a pane
    // the host draws instead, and it costs neither height nor a gap.
    panes() {
      const shares = this.shares
      const gaps   = shares.filter(s => 0 < s).length - 1
      const avail  = this.h - MARGIN.t - MARGIN.b - gaps * GAP
      const out    = []
      let y = MARGIN.t

      for (const share of shares) {
        const h = share ? Math.max(1, Math.round(avail * share)) : 0
        out.push({y, h})
        if (h) y += h + GAP
      }

      return out
    },


    plotW() {return Math.max(1, this.w - MARGIN.l - MARGIN.r)},
    binW()  {return this.plotW() / MAX_HARM},


    // Which bin an x lands on, and which row a y lands in (1 = amplitude,
    // 2 = phase, -1 = neither)
    binAt(x) {
      return clamp(Math.floor((x - MARGIN.l) / this.binW()), 0, MAX_HARM - 1)
    },


    rowAt(y) {
      const p = this.panes()
      for (const row of [1, 2])
        if (p[row].y - GAP / 2 <= y && y <= p[row].y + p[row].h + GAP / 2)
          return row
      return -1
    },


    resize() {
      const c = this.$refs.canvas
      if (!c) return
      const {w, h, scale} = fitCanvas(c)
      if (!w || !h) return

      this.scale = scale
      this.w     = w
      this.h     = h
      this.draw()
    },


    wantDraw() {
      if (this.raf) return
      this.raf = requestAnimationFrame(() => {this.raf = null; this.draw()})
    },


    // --- editing ----------------------------------------------------------
    // A drag walks across bins, so every one it crosses is set -- drawing a
    // slope is one gesture.  The working copy is local until the pointer is
    // released; the host only sees `preview` until then.
    pos(e) {
      const r = this.$refs.canvas.getBoundingClientRect()
      return {x: e.clientX - r.left, y: e.clientY - r.top}
    },


    // A value from a y within a pane.  Amplitude is 0..1 from the bottom; phase
    // is 0..1 turns, drawn from the middle so 0 sits on the centre line and the
    // row reads as +/- half a cycle.
    valueAt(row, y) {
      const p = this.panes()[row]
      const t = clamp(1 - (y - p.y) / p.h, 0, 1)
      if (row == 1) return t
      const turns = t - 0.5
      return turns < 0 ? turns + 1 : turns
    },


    onDown(e) {
      if (this.readonly || isPan(e)) return
      const {x, y} = this.pos(e)
      const row = this.rowAt(y)
      if (row < 0) return

      e.stopPropagation()
      e.preventDefault()

      const b = binsOf({amps: this.amps, phases: this.phases})
      this.pending = {amps: Float32Array.from(b.amps),
        phases: Float32Array.from(b.phases)}
      // Right-click clears rather than draws: a bin is set far more often than
      // it is removed, so removal is the one that gets the modifier
      this.drag = {row, zero: isRemove(e), last: -1}
      this.paint(x, y)

      // Esc on the window, wherever the focus is: a drag owns it while it runs
      // (see ui/BarGrid.onEscKey)
      window.addEventListener('pointermove', this.onMove)
      window.addEventListener('pointerup', this.onUp)
      window.addEventListener('keydown', this.onEsc, true)
    },


    unlisten() {
      window.removeEventListener('pointermove', this.onMove)
      window.removeEventListener('pointerup', this.onUp)
      window.removeEventListener('keydown', this.onEsc, true)
    },


    onEsc(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      e.stopPropagation()

      this.unlisten()
      this.drag    = null
      this.pending = null
      this.$emit('cancel')
      this.wantDraw()
    },


    // The bins have changed under the view: the working copy goes, unless a
    // drag is still writing it -- its own preview arrives this way, and
    // dropping the copy then left the next move painting into null (Joseph,
    // 2026-10-01)
    settled() {
      if (!this.drag) this.pending = null
      this.wantDraw()
    },


    // Every bin between the last position and this one, so a fast drag does not
    // skip any -- the run is the gesture
    paint(x, y) {
      const d = this.drag
      const b = d.last < 0 || (this.barSweep?.() ?? true) ? this.binAt(x)
        : d.last
      const v = d.zero ? 0 : this.valueAt(d.row, y)
      const from = d.last < 0 ? b : d.last
      const step = b < from ? -1 : 1

      for (let h = from; ; h += step) {
        if (d.row == 1) this.pending.amps[h] = v
        else this.pending.phases[h] = v
        if (h == b) break
      }

      d.last = b
      this.$emit('preview', this.out())
      this.wantDraw()
    },


    onMove(e) {
      if (!this.drag) return
      const {x, y} = this.pos(e)
      this.paint(x, y)
    },


    onUp() {
      this.unlisten()
      if (!this.drag) return

      this.drag = null
      this.$emit('change', this.out(), 'edit harmonics')
    },


    onHover(e) {
      if (this.drag) return
      const {x, y} = this.pos(e)
      const h = this.rowAt(y) < 0 ? -1 : this.binAt(x)
      if (h == this.hover) return
      this.hover = h
      this.wantDraw()
    },


    // The working copy as plain arrays, which is what an `edit` patch carries
    out() {
      const b = this.pending ?? this.bins()
      return {amps: [...b.amps], phases: [...b.phases]}
    },


    preset(name) {
      if (this.readonly) return
      this.pending = null
      this.$emit('change', PRESETS[name](), `${name} harmonics`)
    },


    // --- drawing ----------------------------------------------------------
    frame(ctx, p, label) {
      ctx.fillStyle = '#0a0a0a'
      ctx.fillRect(MARGIN.l, p.y, this.plotW(), p.h)
      ctx.strokeStyle = '#2a2a2a'
      ctx.lineWidth   = 1
      ctx.strokeRect(MARGIN.l + 0.5, p.y + 0.5, this.plotW() - 1, p.h - 1)

      ctx.fillStyle = '#777'
      ctx.font      = '9px sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(label, MARGIN.l - 5, p.y + 9)
      ctx.textAlign = 'left'
    },


    // One cycle of the waveform the bins add up to
    drawCycle(ctx, p) {
      this.frame(ctx, p, 'wave')

      const mid = p.y + p.h / 2
      ctx.strokeStyle = '#2a2a2a'
      ctx.beginPath()
      ctx.moveTo(MARGIN.l, Math.round(mid) + 0.5)
      ctx.lineTo(MARGIN.l + this.plotW(), Math.round(mid) + 0.5)
      ctx.stroke()

      const b   = this.bins()
      const buf = cycle(b.amps, b.phases)
      const amp = p.h / 2 - 2
      const w   = this.plotW()

      ctx.beginPath()
      ctx.strokeStyle = soloColor(this.hue)
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'

      for (let px = 0; px <= w; px++) {
        const v = buf[Math.min(buf.length - 1, px / w * buf.length | 0)]
        const y = mid - v * amp
        if (px) ctx.lineTo(MARGIN.l + px, y)
        else ctx.moveTo(MARGIN.l + px, y)
      }

      ctx.stroke()
    },


    // One bin row.  Amplitude grows from the bottom; phase is drawn from the
    // centre line, so an unset bin is a tick at zero rather than an empty
    // column indistinguishable from a bin set to 0 turns.
    drawBins(ctx, p, row) {
      this.frame(ctx, p, row == 1 ? 'amp' : 'phase')

      const bw   = this.binW()
      const bins = this.bins()
      const vals = row == 1 ? bins.amps : bins.phases
      const base = row == 1 ? p.y + p.h : p.y + p.h / 2

      if (row == 2) {
        ctx.strokeStyle = '#2a2a2a'
        ctx.beginPath()
        ctx.moveTo(MARGIN.l, Math.round(base) + 0.5)
        ctx.lineTo(MARGIN.l + this.plotW(), Math.round(base) + 0.5)
        ctx.stroke()
      }

      for (let h = 0; h < MAX_HARM; h++) {
        const x  = MARGIN.l + h * bw
        const on = row == 1 ? 0 < vals[h] : 0 < bins.amps[h]

        // Odd harmonics brighter: they are the series a sub is built from, and
        // telling them apart at a glance is most of what the row is read for
        const bar = h & 1 ? '#5b6b78' : soloColor(this.hue)
        ctx.fillStyle = h == this.hover ? '#fff' : (on ? bar : '#333')

        if (row == 1) {
          const bh = Math.max(vals[h] ? 1 : 0, vals[h] * (p.h - 2))
          ctx.fillRect(x + 0.5, base - bh, Math.max(1, bw - 1.5), bh)

        } else {
          // Turns past a half read as negative, so the bar goes the short way
          const t  = vals[h] < 0.5 ? vals[h] : vals[h] - 1
          const bh = t * (p.h / 2 - 1)
          ctx.fillRect(x + 0.5, base - Math.max(bh, 0) - (bh ? 0 : 0.5),
            Math.max(1, bw - 1.5), Math.max(Math.abs(bh), 1))
        }
      }

      // Harmonic numbers, where there is room for them
      if (10 < bw) {
        ctx.fillStyle = '#666'
        ctx.font      = '8px sans-serif'
        ctx.textAlign = 'center'
        for (let h = 0; h < MAX_HARM; h++)
          if (!(h % 2)) ctx.fillText(h + 1, MARGIN.l + (h + 0.5) * bw,
            p.y + p.h + 9)
        ctx.textAlign = 'left'
      }
    },


    draw() {
      const c = this.$refs.canvas
      if (!c || !this.w) return
      const ctx = c.getContext('2d')
      const p   = this.panes()
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      ctx.clearRect(0, 0, this.w, this.h)
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, this.w, this.h)

      if (this.wave) this.drawCycle(ctx, p[0])
      this.drawBins(ctx, p[1], 1)
      this.drawBins(ctx, p[2], 2)

      // Readout for the bin under the pointer
      if (0 <= this.hover) {
        const b = this.bins()
        const t = b.phases[this.hover]
        const deg = Math.round((t < 0.5 ? t : t - 1) * 360)
        ctx.fillStyle = soloColor(this.hue)
        ctx.font      = '10px monospace'
        ctx.fillText(`h${this.hover + 1}  ${
          b.amps[this.hover].toFixed(3)}  ${deg}°`, MARGIN.l + 4,
        this.h - 5)
      }
    },
  },
}
</script>


<template lang="pug">
.harmonics-editor(ref="root")
  .he-bar(v-if="!bare")
    button(v-for="p in presets", :key="p", @click="preset(p)") {{p}}
    span.he-hint drag to draw, right-drag to clear
  canvas(ref="canvas", @pointerdown="onDown", @pointermove="onHover",
    @contextmenu.prevent)
</template>


<style lang="stylus">
.harmonics-editor
  display flex
  flex-direction column
  flex 1
  min-height 0
  width 100%
  height 100%
  background #000

  canvas
    flex 1
    min-height 0
    width 100%
    display block
    cursor crosshair

  .he-bar
    display flex
    align-items center
    gap 6px
    padding 5px 8px
    background #111
    border-bottom 1px solid #333

    button
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 2px 8px
      font-size 11px
      cursor pointer

      &:hover
        background #3a3a3a

    .he-hint
      margin-left auto
      color #666
      font-size 10px
</style>
