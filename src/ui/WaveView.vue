<script>
import Canvas               from './Canvas.js'
import {clock, clampView}   from './waveSource.js'
import {curveAt}            from '../algo/waveParams.js'
import {wheelAct, wheelPx, NOTCH, ctrlKey, isPan, extend}
  from './pointer.js'

// The one wave display.  The library's editor and a component's own plot are
// this with different things bound to it (see WaveEditor, WaveformPlot).
//
// It owns nothing: the samples, the selected range and the view window all
// belong to the host and every gesture leaves as an event -- so what a
// selection MEANS is the host's business too.  A range to export in one; the
// Sampler's start and end in the other, which is what makes marking a region
// there the same act as moving those markers.

const RULER = 16      // px of time scale above the lanes
const GRAB  = 10      // how near the pointer has to land to take an edge
const SLOP  = 3       // ...and how far a press travels before it is a drag
const TAB_W = 9       // the handle drawn at the top of an edge
const TAB_H = 7

// The play region's own colour.  Not either of the selection's: the two are
// different things and reading them apart at a glance is the whole point of
// having two (see the `loop` prop).
const LOOP = '#ffb000'
// The same handles the curve editor draws, so a curve is a curve wherever it
// is: a point is a cyan dot, the thing that bends it an amber one
const KNOB  = 5       // point handle radius
const BEND  = 4       // ...and the one that bends the curve
const FADE  = '#e8c15c'
const DOT   = '#00ccff'
const BENDC = '#ffaa00'
const GUTTER = 38     // px of scale down the left, when a tool wants one

const STEPS = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30,
  60, 120, 300, 600]

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// One wheel notch: how much of the window it scrolls, and how much it zooms
const PAN  = 0.2
const ZOOM = 0.002


export default {
  name: 'WaveView',

  props: {
    source: {type: Object, default: null},    // see waveSource.js
    sel:    {type: Object, default: null},    // {start, end} in samples

    // ...and the PLAY REGION, which is a different thing entirely: the
    // selection is what an edit acts on and is thrown away after, the loop is
    // what the host plays and is part of what it holds.  One pair of markers
    // doing both meant every edit you marked out moved what plays (Joseph,
    // 2026-09-21).  Null where the host has no such thing.
    loop:   {type: Object, default: null},
    view:   {type: Object, default: null},    // ...or null for the whole thing
    // Read-only overlays -- a playhead, a voice's position: {at, color, width}
    marks:  {type: Array,  default: () => []},
    layout: {type: String, default: 'stack'}, // or 'overlap'
    edges:  {type: Array,  default: () => ['#00f7ff', '#00f7ff']},
    ruler:  {type: Boolean, default: false},
    grid:   {type: Boolean, default: false},

    // ...and a TIME grid: `[{at, label}]`, positions in samples and what to
    // call the ones worth naming.  Worked out by the host, which is the side
    // that knows what a division is worth in frames -- this only draws where it
    // is told (see WaveEditor.gridAt).
    //
    // The RULER draws these too where they are given.  It counted seconds of
    // its own before, so there were two grids over one wave and neither lined
    // up with the other (Joseph, 2026-09-21).
    gridAt: {type: Array, default: null},
    zoom:   {type: Boolean, default: false},
    interactive: {type: Boolean, default: false},
    // A tool takes the drag over: instead of marking a range out, the pointer
    // is adjusting whatever the host has armed, and `shape` is what that looks
    // like before it is committed -- a multiplier per sample, which is drawn
    // into the envelope so a fade IS the curve you are dragging
    tool:   {type: String,   default: ''},
    shape:  {type: Function, default: null},
    // The two fades, in samples: {in: {len, curve}, out: {len, curve}}.  Drawn
    // whenever they are given; grabbable only while `fadeGrab` is on, so the
    // curve stays visible when the tool is put away.
    fades:  {type: Object,   default: null},
    fadeGrab: {type: Boolean, default: false},
    // A scale down the left with the armed tool's value on it: {value, min,
    // max, unit, label}.  Null keeps the wave over the full width.
    gutter: {type: Object, default: null},
    // The wave drawn as a stretch would leave it, without doing the stretch:
    // at 2x every sample is twice as far along, so the same view window shows
    // half as much of the buffer
    timeScale: {type: Number, default: 1},
  },

  emits: ['update:sel', 'sel-done', 'update:loop', 'loop-done', 'update:view',
    'click', 'dblclick', 'tool-move', 'tool-done', 'fade-drag', 'fade-done',
    'cancel'],


  watch: {
    source() {this.draw()},
    sel:    {handler() {this.draw()}, deep: true},
    loop:   {handler() {this.draw()}, deep: true},
    hoverLoop() {this.draw()},
    view:   {handler() {this.draw()}, deep: true},
    marks:  {handler() {this.draw()}, deep: true},
    layout() {this.draw()},
    shape() {this.draw()},
    hover() {this.draw()},
    onFade() {this.draw()},
    fades:  {handler() {this.draw()}, deep: true},
    fadeGrab() {this.draw()},
    gutter: {handler() {this.draw()}, deep: true},
    timeScale() {this.draw()},
    tool() {this.draw()},
    gridAt: {handler() {this.draw()}, deep: true},
  },


  computed: {
    // What is on screen: the whole source unless the host is holding a window
    span() {
      return this.view ?? {start: 0, end: this.source?.length ?? 0}
    },


    // What the pointer is about to do, said in the cursor
    classes() {
      return {
        live:     this.interactive,
        tool:     !!this.tool,
        sideways: this.tool == 'stretch',
        grab:     ((this.hover || this.hoverLoop) && !this.tool) ||
          !!this.onFade,
      }
    },
  },


  data() {
    return {
      hover: '',                     // the edge the pointer is over, if any
      hoverLoop: '',                 // ...and the play region's, which wins
      onFade: '',                    // ...or the fade handle: in-end, out-mid
    }
  },


  mounted() {
    this.drag   = null               // not reactive: drag bookkeeping only
    this.dragId = null               // ...nor the pointer it captured
    this.buf    = null               // ...nor the peak scratch buffer

    this.observer = new ResizeObserver(() => this.draw())
    this.observer.observe(this.$refs.canvas)
    this.$refs.canvas.addEventListener('wheel', this.onWheel, {passive: false})
    // On the window, not the canvas: the canvas is not focusable and the press
    // that starts a drag preventDefaults, so a keydown would never arrive.  A
    // stretch or a pitch shift is the dearest gesture in the app and was the
    // one that could not be abandoned (see docs/Mouse_Input.md, Escape).
    window.addEventListener('keydown', this.onEscKey)
    this.draw()
  },


  beforeUnmount() {
    this.observer?.disconnect()
    this.$refs.canvas?.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('keydown', this.onEscKey)
  },


  methods: {
    // --- Geometry -----------------------------------------------------------
    // The wave starts after the gutter, so everything that maps samples to the
    // canvas has to know where it begins and how much is left
    left()  {return this.gutter ? GUTTER : 0},
    plotW() {
      return Math.max(1, (this.$refs.canvas?.width ?? 1) - this.left())
    },


    sampleToX(s) {
      const {start, end} = this.span
      return this.left() + (s - start) / (end - start) * this.plotW()
    },


    xToSample(x) {
      const {start, end} = this.span
      return start + (x - this.left()) / this.plotW() * (end - start)
    },


    localX(e) {
      const el = this.$refs.canvas
      return (e.clientX - el.getBoundingClientRect().left) *
        (el.width / el.clientWidth)
    },


    // --- Drawing ------------------------------------------------------------
    draw() {
      const el = this.$refs.canvas
      if (!el) return

      const c = new Canvas(el)
      // A panel that hides this reports the 0x0 before it unmounts, and every
      // geometry helper divides by it
      if (!c.w || !c.h) return

      c.clear('#111')

      const src   = this.source
      const top   = this.ruler ? RULER : 0
      const over  = this.layout == 'overlap'
      const lanes = over || !src?.length ? 1 : src.channels
      const lane  = (c.h - top) / lanes

      // One grid per lane, so its centre row IS that channel's zero and its
      // columns divide the wave rather than the gutter (see drawChannel)
      if (this.grid)
        for (let i = 0; i < lanes; i++)
          c.drawGrid(lanes > 1 ? 3 : 7, 7, '#444',
            {x: this.left(), y: top + i * lane, w: this.plotW(), h: lane})

      if (!src?.length) return this.drawGutter(c)

      this.drawTimeGrid(c, top, c.h - top)
      this.drawRuler(c)
      this.drawSelFill(c, top, c.h - top)

      for (let ch = 0; ch < src.channels; ch++)
        this.drawChannel(c, ch, top + (over ? 0 : ch * lane), lane)

      // Over the wave, all three: they are what is aimed at
      this.drawFades(c, top, c.h - top)
      this.drawSel(c, top, c.h - top)
      this.drawLoop(c, top, c.h - top)
      this.drawMarks(c)
      this.drawGutter(c)
    },


    drawChannel(c, ch, y, lane) {
      const {ctx} = c
      const ts   = this.timeScale || 1
      const x0   = this.left()
      const w    = this.plotW()
      // A stretch preview reads further into the buffer for the same window:
      // the sample now at p came from p / ts
      const start = this.span.start / ts
      const end   = this.span.end / ts
      const mid  = y + lane / 2
      const amp  = lane / 2 - 2
      const spp  = (end - start) / w
      // The samples themselves, where the source has them in hand.  A paged
      // clip only does when the window happens to sit inside a page it has
      // read, so this is asked for per draw rather than held (see PagedSource)
      const win  = spp < 1 ? this.source.window(ch, start, end) : null

      ctx.strokeStyle = '#333'
      ctx.lineWidth   = 1
      ctx.beginPath()
      ctx.moveTo(x0, mid)
      ctx.lineTo(c.w, mid)
      ctx.stroke()

      const hue = 300 + ch * 60

      ctx.fillStyle   = `hsla(${hue}, 70%, 60%, 0.28)`
      ctx.strokeStyle = `hsl(${hue}, 75%, 68%)`
      ctx.lineWidth   = 1

      // Past one sample per pixel the envelope collapses, so trace the samples
      // themselves rather than drawing a column of nothing
      if (win) {
        const at = x => x0 + x + 0.5
        const yOf = x => mid - clamp(
          win.data[Math.round(start + x * spp) - win.at] ?? 0, -1, 1) * amp

        // The area under the trace, then the trace itself over it: filled
        // alone it is a block, and a line alone is hard to read against the
        // markers and the fades drawn over it
        ctx.beginPath()
        ctx.moveTo(at(0), mid)
        for (let x = 0; x < w; x++) ctx.lineTo(at(x), yOf(x))
        ctx.lineTo(at(w - 1), mid)
        ctx.closePath()
        ctx.fill()

        ctx.beginPath()
        for (let x = 0; x < w; x++)
          x ? ctx.lineTo(at(x), yOf(x)) : ctx.moveTo(at(x), yOf(x))

        ctx.lineWidth = 1.5
        ctx.stroke()

        return
      }

      if (!this.buf || this.buf.length < w * 2)
        this.buf = new Float32Array(w * 2)

      this.source.peaks(ch, start, end, w, this.buf)

      const gain = x => this.shape ? this.shape((start + x * spp) * ts) : 1
      const hi = x => mid - clamp(this.buf[x * 2 + 1] * gain(x), -1, 1) * amp
      const lo = x => mid - clamp(this.buf[x * 2] * gain(x), -1, 1) * amp

      // Out along the top and back along the bottom, so a band is one shape
      const band = (top, bot) => {
        ctx.beginPath()
        ctx.moveTo(x0 + 0.5, top(0))
        for (let x = 1; x < w; x++) ctx.lineTo(x0 + x + 0.5, top(x))
        for (let x = w - 1; 0 <= x; x--) ctx.lineTo(x0 + x + 0.5, bot(x))
        ctx.closePath()
      }

      // The fill reaches zero wherever the peaks do not, so a one-sided run
      // hangs off the zero line instead of floating clear of it -- the same
      // curtain the trace draws when there is a sample per pixel (see above).
      // The outline stays on the peaks themselves, which that clamp flattens
      band(x => Math.min(hi(x), mid), x => Math.max(lo(x), mid))
      ctx.fill()

      band(hi, lo)
      ctx.stroke()
    },


    // Only where a source counts in seconds: an envelope counts in buckets and
    // has no idea how long it is (see EnvelopeSource)
    drawRuler(c) {
      const rate = this.source.rate
      if (!this.ruler || !rate) return

      const {ctx} = c
      const spp   = (this.span.end - this.span.start) / c.w
      const step  = STEPS.find(s => 60 <= s * rate / spp) ??
        STEPS[STEPS.length - 1]

      ctx.fillStyle   = '#181818'
      ctx.fillRect(this.left(), 0, c.w, RULER)

      // The SAME grid the wave is ruled with, where there is one: two scales
      // over one picture, neither agreeing with the other, is worse than either
      if (this.gridAt?.length) return this.drawGridRuler(c)

      // Ticks the loop below would never advance past
      if (step * rate / spp < 1) return

      ctx.strokeStyle  = '#444'
      ctx.fillStyle    = '#888'
      ctx.lineWidth    = 1
      ctx.font         = '9px monospace'
      ctx.textBaseline = 'top'

      for (let i = Math.ceil(this.span.start / rate / step); ; i++) {
        const x = this.sampleToX(i * step * rate)
        if (c.w < x) break
        if (x < this.left()) continue

        ctx.beginPath()
        ctx.moveTo(x + 0.5, 0)
        ctx.lineTo(x + 0.5, RULER)
        ctx.stroke()
        ctx.fillText(clock(i * step, step < 1), x + 3, 3)
      }
    },


    // The grid the markers land on, behind everything: what a snap is is the
    // host's to say, and being able to SEE it is most of what makes one useful
    drawTimeGrid(c, top, h) {
      const at = this.gridAt
      if (!at?.length) return

      const {ctx} = c
      const x1 = this.left() + this.plotW()

      ctx.save()
      ctx.strokeStyle = '#3a3a3a'
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (const g of at) {
        const x = Math.round(this.sampleToX(g.at)) + 0.5
        if (x < this.left() || x1 < x) continue

        ctx.moveTo(x, top)
        ctx.lineTo(x, top + h)
      }

      ctx.stroke()
      ctx.restore()
    },


    // The WASH, which goes behind the wave: a tint over the samples reads as
    // part of the picture, and one over the top of them mutes it
    drawSelFill(c, top, h) {
      if (!this.sel) return

      const x0 = this.sampleToX(this.sel.start)

      c.ctx.fillStyle = 'rgba(0, 247, 255, 0.12)'
      c.ctx.fillRect(x0, top, this.sampleToX(this.sel.end) - x0, h)
    },


    // ...and the MARKERS, which go in front of it.  They are what is aimed at,
    // and a line hidden behind the wave it marks cannot be (Joseph, 2026-09-21).
    drawSel(c, top, h) {
      if (!this.sel) return

      const {ctx} = c
      const x0 = this.sampleToX(this.sel.start)
      const x1 = this.sampleToX(this.sel.end)

      // Drawn just inside the edge, so a marker sitting on the very start or
      // the very end of the clip is a line you can see rather than half a line
      // off the side.  Only the drawing moves -- what the pointer grabs is
      // still the marker's real position.
      const inset = x => clamp(x, 1, c.w - 1)
      const xs = [inset(x0), inset(x1)]

      ctx.lineWidth = 1

      for (let i = 0; i < xs.length; i++) {
        const x  = xs[i]
        const on = this.hover == (i ? 'end' : 'start')
        // The one under the pointer says so: without it there is no telling
        // where the line stops being grabbable
        const w  = on ? TAB_W * 1.6 : TAB_W

        ctx.strokeStyle = ctx.fillStyle = this.edges[i]
        ctx.lineWidth   = on ? 3 : 1
        ctx.beginPath()
        ctx.moveTo(x + 0.5, top)
        ctx.lineTo(x + 0.5, top + h)
        ctx.stroke()
        ctx.lineWidth   = 1

        // A tab at each end, so what can be dragged looks like it can
        if (!this.interactive) continue

        for (const y of [top, top + h])
          for (const dir of [y == top ? 1 : -1]) {
            ctx.beginPath()
            ctx.moveTo(x - w / 2, y)
            ctx.lineTo(x + w / 2, y)
            ctx.lineTo(x, y + dir * (on ? TAB_H * 1.6 : TAB_H))
            ctx.closePath()
            ctx.fill()
          }
      }
    },


    // The grid's own scale, for the host that supplies one: a tick on every
    // line and a name on the ones that carry one
    drawGridRuler(c) {
      const {ctx} = c
      const x1 = this.left() + this.plotW()

      ctx.strokeStyle  = '#444'
      ctx.lineWidth    = 1
      ctx.font         = '9px monospace'
      ctx.textBaseline = 'top'

      for (const g of this.gridAt) {
        const x = Math.round(this.sampleToX(g.at)) + 0.5
        if (x < this.left() || x1 < x) continue

        ctx.strokeStyle = g.label ? '#666' : '#3a3a3a'
        ctx.beginPath()
        ctx.moveTo(x, g.label ? 0 : RULER - 4)
        ctx.lineTo(x, RULER)
        ctx.stroke()

        if (!g.label) continue

        ctx.fillStyle = '#888'
        ctx.fillText(g.label, x + 3, 3)
      }
    },


    // The PLAY REGION: two flags and the line between them, in a colour of
    // their own so there is no mistaking them for the selection.  Along the top
    // rather than full height -- what plays is a property of the clip, and a
    // line down the middle of the wave would read as something to edit.
    drawLoop(c, top, h) {
      if (!this.loop) return

      const {ctx} = c
      const inset = x => clamp(x, 1, c.w - 1)
      const xs    = [inset(this.sampleToX(this.loop.start)),
        inset(this.sampleToX(this.loop.end))]

      ctx.save()
      ctx.strokeStyle = LOOP
      ctx.fillStyle   = LOOP
      ctx.lineWidth   = 1

      // The span, as a bar across the top
      ctx.globalAlpha = 0.5
      ctx.fillRect(xs[0], top, xs[1] - xs[0], 2)
      ctx.globalAlpha = 1

      for (let i = 0; i < xs.length; i++) {
        const x  = xs[i]
        const on = this.hoverLoop == (i ? 'end' : 'start')

        ctx.lineWidth = on ? 3 : 1
        ctx.beginPath()
        ctx.moveTo(x + 0.5, top)
        ctx.lineTo(x + 0.5, top + h)
        ctx.stroke()
        ctx.lineWidth = 1

        if (!this.interactive) continue

        // A flag at the top, pointing INTO the region, so which end is which is
        // readable without measuring
        const w = (on ? TAB_W * 1.6 : TAB_W) * (i ? -1 : 1)

        ctx.beginPath()
        ctx.moveTo(x, top)
        ctx.lineTo(x + w, top)
        ctx.lineTo(x, top + (on ? TAB_H * 1.6 : TAB_H))
        ctx.closePath()
        ctx.fill()
      }

      ctx.restore()
    },


    drawMarks(c) {
      const {ctx} = c

      for (const mark of this.marks) {
        const x = this.sampleToX(mark.at)
        if (!isFinite(x) || x < 0 || c.w < x) continue

        ctx.strokeStyle = mark.color ?? '#fff'
        ctx.lineWidth   = mark.width ?? 1
        ctx.beginPath()
        ctx.moveTo(x + 0.5, 0)
        ctx.lineTo(x + 0.5, c.h)
        ctx.stroke()
      }
    },


    // Where a fade's line sits: silence on the wave's own centre line, full
    // gain at the top.  The wave is drawn either side of that centre, so the
    // curve rides the top half of it and reads as the envelope it is.
    fadeY(top, h, g) {return top + h / 2 * (1 - g)},


    // Both fades as {key, x0, x1, curve}: the span each one covers, left to
    // right, whichever end it belongs to
    fadeSpans() {
      const len = this.source?.length ?? 0
      const out = []
      if (!this.fades || !len) return out

      const a = this.fades.in
      const b = this.fades.out

      // With the tool armed, a fade of no length still gets its handle -- it
      // sits on the very end of the clip, and dragging it inward is how a fade
      // comes to exist at all
      if (0 < a?.len || this.fadeGrab)
        out.push({key: 'in', from: 0, to: Math.min(a?.len ?? 0, len),
          curve: a?.curve ?? 1, flip: false})

      if (0 < b?.len || this.fadeGrab)
        out.push({key: 'out', from: Math.max(0, len - (b?.len ?? 0)), to: len,
          curve: b?.curve ?? 1, flip: true})

      return out
    },


    // The end and the middle of each curve, in pixels
    fadeKnobs(top, h) {
      const out = []

      for (const f of this.fadeSpans()) {
        // The end is the one at full gain: the far end of a fade in, the near
        // end of a fade out
        const endAt = f.flip ? f.from : f.to
        const midAt = (f.from + f.to) / 2

        out.push({id: `${f.key}-end`, x: this.sampleToX(endAt),
          y: this.fadeY(top, h, 1)})

        if (f.from < f.to) out.push({id: `${f.key}-mid`,
          x: this.sampleToX(midAt),
          y: this.fadeY(top, h, curveAt(0.5, f.curve))})
      }

      return out
    },


    drawFades(c, top, h) {
      const spans = this.fadeSpans()
      if (!spans.length) return

      const {ctx} = c

      for (const f of spans) {
        if (f.to <= f.from) continue

        const x0 = this.sampleToX(f.from)
        const x1 = this.sampleToX(f.to)
        const n  = Math.max(2, Math.min(400, Math.abs(x1 - x0)))

        ctx.strokeStyle = FADE
        ctx.lineWidth   = 2
        ctx.beginPath()

        for (let i = 0; i <= n; i++) {
          const t = i / n
          const g = curveAt(f.flip ? 1 - t : t, f.curve)
          const x = x0 + (x1 - x0) * t
          const y = this.fadeY(top, h, g)

          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        ctx.stroke()
        ctx.lineWidth = 1
      }

      if (!this.fadeGrab) return

      // A box at each end and each middle: the ends move the fade, the middles
      // bend it
      for (const k of this.fadeKnobs(top, h)) {
        const on   = this.onFade == k.id
        const bend = k.id.endsWith('mid')

        ctx.fillStyle = on ? '#fff' : bend ? BENDC : DOT
        ctx.beginPath()
        ctx.arc(k.x, k.y, bend ? BEND : KNOB, 0, 7)
        ctx.fill()
      }
    },


    // The armed tool's value on a scale of its own, so a gain or a shift is a
    // thing you can see the size of rather than a number that flashes past
    drawGutter(c) {
      const g = this.gutter
      if (!g) return

      const {ctx} = c
      const top   = this.ruler ? RULER : 0
      const h     = c.h - top
      const at    = v => top + h * (1 - (v - g.min) / (g.max - g.min))

      ctx.fillStyle = '#191919'
      ctx.fillRect(0, 0, GUTTER, c.h)
      ctx.strokeStyle = '#333'
      ctx.beginPath()
      ctx.moveTo(GUTTER - 0.5, 0)
      ctx.lineTo(GUTTER - 0.5, c.h)
      ctx.stroke()

      ctx.font         = '9px monospace'
      ctx.textBaseline = 'middle'
      ctx.textAlign    = 'right'

      // A few ticks, and zero marked where the scale crosses it
      for (const v of g.ticks ?? []) {
        const y = at(v)

        ctx.strokeStyle = v ? '#2c2c2c' : '#444'
        ctx.beginPath()
        ctx.moveTo(GUTTER - 6, y + 0.5)
        ctx.lineTo(GUTTER, y + 0.5)
        ctx.stroke()

        ctx.fillStyle = '#666'
        ctx.fillText(String(v), GUTTER - 8, y)
      }

      // Where it is set, across the whole gutter and out over the wave
      const y = at(clamp(g.value, g.min, g.max))

      ctx.strokeStyle = FADE
      ctx.lineWidth   = 2
      ctx.beginPath()
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(GUTTER, y + 0.5)
      ctx.stroke()
      ctx.lineWidth   = 1

      ctx.fillStyle = FADE
      ctx.textAlign = 'left'
      ctx.fillText(`${g.value.toFixed(g.places ?? 1)}${g.unit ?? ''}`, 2,
        clamp(y - 9, 8, c.h - 8))

      if (!g.label) return
      ctx.fillStyle = '#666'
      ctx.fillText(g.label, 2, c.h - 7)
    },


    // Which handle the pointer is on, if any
    fadeAt(x, y) {
      if (!this.fadeGrab) return ''

      const top = this.ruler ? RULER : 0
      const h   = this.$refs.canvas.height - top
      const near = KNOB + 6

      for (const k of this.fadeKnobs(top, h))
        if (Math.abs(x - k.x) <= near && Math.abs(y - k.y) <= near) return k.id

      return ''
    },


    localY(e) {
      const el = this.$refs.canvas
      return (e.clientY - el.getBoundingClientRect().top) *
        (el.height / el.clientHeight)
    },


    // What the pointer is worth to a fade: where it is in the clip, and how far
    // up the lanes it is -- the gain its curve should pass through
    fadeInfo(e) {
      const top = this.ruler ? RULER : 0
      const h   = this.$refs.canvas.height - top

      return {at: clamp(this.xToSample(this.localX(e)), 0, this.source.length),
        gain: clamp(1 - (this.localY(e) - top) / h, 0, 1)}
    },


    // --- Pointer ------------------------------------------------------------
    // Which end of the selection the pointer is on, if either
    edgeAt(x) {return this.nearEdge(x, this.sel)},

    // ...and the play region's, which WINS where the two sit on top of each
    // other: the loop is the thing you came to move, and a selection can always
    // be marked out again from anywhere
    loopAt(x) {return this.nearEdge(x, this.loop)},

    nearEdge(x, r) {
      if (!r) return null

      const d0 = Math.abs(x - this.sampleToX(r.start))
      const d1 = Math.abs(x - this.sampleToX(r.end))
      if (GRAB < Math.min(d0, d1)) return null

      return d0 <= d1 ? 'start' : 'end'
    },


    // Ctrl is the grid's copy drag, which a component's face sits inside:
    // leave the press alone so it gets there (see WaveformPlot.onToolDown)
    onPointerDown(e) {
      if (!this.interactive || ctrlKey(e)) return
      e.stopPropagation()

      const x = this.localX(e)
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId          // so Escape can give the capture back

      // A fade handle wins over everything: it is a small target sitting on top
      // of the wave, and anything else would take the press off it
      const knob = this.source?.length ? this.fadeAt(x, this.localY(e)) : ''

      if (knob) {
        this.drag = {x, knob, moved: false}

        return this.$emit('fade-drag', {knob, ...this.fadeInfo(e)})
      }

      // With nothing to draw there is nothing to drag either, but a press must
      // still count as a click -- it is what opens the enlarged view, and a
      // component whose worker has not spoken yet is exactly when you want it
      // The play region's markers are grabbed before anything else that is not
      // a fade knob: they are the small target, and marking out a selection can
      // start anywhere
      const lo = this.tool ? null : this.loopAt(x)

      this.drag = {
        x,
        y:     e.clientY,
        at:    this.xToSample(x),
        loop:  lo,
        was:   lo && {...this.loop},
        edge:  lo ? null : this.edgeAt(x),
        from:  this.sel && {...this.sel},
        // A pan still gets through with a tool armed: it is how you look at
        // what you are about to change
        pan:   this.zoom && (isPan(e) || extend(e)),
        view:  {...this.span},
        moved: false,
      }
    },


    onPointerMove(e) {
      const drag = this.drag
      if (drag && !this.source?.length) return

      // Not dragging: just say what is under the pointer
      if (!drag) {
        const live = this.interactive && this.source?.length

        const x = this.localX(e)

        this.onFade   = live ? this.fadeAt(x, this.localY(e)) : ''
        this.hoverLoop = live && !this.onFade && !this.tool
          ? this.loopAt(x) ?? '' : ''
        this.hover    = live && !this.onFade && !this.tool && !this.hoverLoop
          ? this.edgeAt(x) ?? '' : ''

        return
      }

      const x = this.localX(e)

      if (drag.knob)
        return this.$emit('fade-drag', {knob: drag.knob, ...this.fadeInfo(e)})

      // A tool counts travel either way: gain and pitch are dragged straight up
      // and down, and a sideways-only test leaves them dead until the pointer
      // happens to wander.  Marking a range out stays horizontal, so a press
      // that only wobbles vertically is still a click.
      const far = this.tool
        ? Math.max(Math.abs(x - drag.x), Math.abs(e.clientY - drag.y))
        : Math.abs(x - drag.x)

      if (SLOP < far) drag.moved = true
      if (!drag.moved) return

      if (drag.pan) {
        const span = drag.view.end - drag.view.start
        const by   = (drag.x - x) / this.$refs.canvas.width * span

        return this.$emit('update:view',
          clampView(drag.view.start + by, drag.view.end + by, this.source))
      }

      // With a tool armed the drag is not a range: it is that tool's own
      // parameter, in pixels from where the press landed
      if (this.tool)
        return this.$emit('tool-move', {dx: x - drag.x, dy: e.clientY - drag.y,
          at: clamp(this.xToSample(x), 0, this.source.length)})

      // With a tool armed nothing here marks a range out -- the pointer belongs
      // to that tool, and a fade whose handle was missed must not turn into a
      // selection drag
      if (this.tool) return

      const at = clamp(this.xToSample(x), 0, this.source.length)

      // `free` is the host's to act on: what a snap is is its business, and
      // Alt saying "not this time" is a modifier on the gesture, so it travels
      // with the gesture rather than being read out of the air afterwards
      const meta = {free: e.altKey}

      // The play region's marker, if that is what was taken.  One end moves and
      // the other stays; they may not cross.  `hold` NAMES the one that stays,
      // so the host snaps the moving marker only -- a marker deliberately
      // placed off the grid must not be pulled onto it by the other one
      // (Joseph, 2026-09-22).
      if (drag.loop) {
        const o = drag.loop == 'start' ? drag.was.end : drag.was.start

        return this.$emit('update:loop', drag.loop == 'start'
          ? {start: Math.min(at, o), end: o} : {start: o, end: Math.max(at, o)},
          {...meta, hold: drag.loop == 'start' ? 'end' : 'start'})
      }

      // An edge drag moves that end of what is already there and pivots on the
      // other; anything else draws a new range from where the press landed
      // ...and the pivot is held, exactly as a loop marker's is.  Named after
      // ORDERING, because an edge dragged past the other one changes which side
      // of the range it is.  A range drawn from nothing pins nothing: both ends
      // are this gesture's own.
      const fixed = !drag.edge ? drag.at
        : drag.edge == 'start' ? drag.from.end : drag.from.start

      this.$emit('update:sel',
        {start: Math.min(fixed, at), end: Math.max(fixed, at)},
        drag.edge ? {...meta, hold: fixed <= at ? 'start' : 'end'} : meta)
    },


    // Back out of whatever is in flight, putting back what the drag has
    // already changed: the view for a pan, the range for a selection, and --
    // for a tool or a fade, whose values live on the host and are already
    // audible -- a `cancel` for it to undo (see WaveEditor.onCancel).
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      const drag = this.drag
      this.drag  = null
      e.preventDefault()
      e.stopPropagation()

      if (this.dragId != null &&
          this.$refs.canvas?.hasPointerCapture?.(this.dragId))
        this.$refs.canvas.releasePointerCapture(this.dragId)
      this.dragId = null

      if (drag.knob || (drag.moved && this.tool)) return this.$emit('cancel')
      if (!drag.moved) return
      if (drag.pan) return this.$emit('update:view', drag.view)
      if (drag.from) this.$emit('update:sel', drag.from)
    },


    onPointerUp() {
      const drag = this.drag
      if (!drag) return
      this.drag = null

      if (drag.knob) return this.$emit('fade-done')

      if (!drag.moved)
        return this.$emit('click',
          clamp(drag.at || 0, 0, this.source?.length ?? 0))

      if (drag.pan) return
      if (this.tool) return this.$emit('tool-done')
      if (drag.loop) return this.$emit('loop-done', {loop: this.loop,
        from: drag.was})

      this.$emit('sel-done', {sel: this.sel, from: drag.from})
    },


    onDblClick(e) {
      if (!this.interactive || !this.source?.length) return
      if (ctrlKey(e)) return


      this.$emit('dblclick',
        clamp(this.xToSample(this.localX(e)), 0, this.source.length))
    },


    onLeave() {this.hover = this.hoverLoop = this.onFade = ''},


    // The wheel SCROLLS the window along time and Ctrl zooms it, as everywhere
    // (see docs/Mouse_Input.md).  It was the other way round -- a bare wheel
    // zoomed and Shift panned -- which is the opposite of the piano roll's
    // reading of the same gesture over the same kind of picture.
    onWheel(e) {
      if (!this.zoom || !this.source?.length) return
      const act = wheelAct(e)
      if (act == 'value') return              // Alt is not ours

      e.preventDefault()

      const {start, end} = this.span
      const span = end - start

      if (act == 'scroll' || act == 'scrollX') {
        const by = wheelPx(e) / NOTCH * PAN * span
        return this.$emit('update:view',
          clampView(start + by, end + by, this.source))
      }

      const at   = this.xToSample(this.localX(e))
      const next = span * Math.exp(wheelPx(e) * ZOOM)
      const frac = (at - start) / span

      this.$emit('update:view',
        clampView(at - frac * next, at + (1 - frac) * next, this.source))
    },
  },
}
</script>


<template lang="pug">
canvas.wave-view(ref="canvas", :class="classes",
  @pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="onPointerUp", @pointercancel="onPointerUp",
  @pointerleave="onLeave", @dblclick="onDblClick", @contextmenu.prevent)
</template>


<style lang="stylus">
.wave-view
  display block
  width 100%
  height 100%
  min-height 0
  background #111
  touch-action none

  &.live
    cursor text

  // A tool is not marking anything out, so it does not say it is -- and it
  // says which way it moves
  &.tool
    cursor ns-resize

  &.sideways
    cursor ew-resize

  // Over an edge, where a press would take it rather than start a new range
  &.grab
    cursor col-resize
</style>
