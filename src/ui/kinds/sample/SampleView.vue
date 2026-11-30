<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}               from '../../Canvas.js'
import {clock}      from './samplePeaks.js'
import {curveAt, fadeGain}  from '../../../algo/sampleParams.js'
import {ctrlKey, isRemove} from '../../pointer.js'
import {SAMPLE_VALUE, SAMPLE_GRIP} from './sampleTools.js'
import {PHOSPHOR}   from '../../voiceColor.js'
import T from '../../theme.js'
import {paintEdge, edgeAt, GRAB, TAB_W, TAB_H} from '../../editor/loopPaint.js'
import editorBase, {noCross, RULER_H} from '../../editor/editorBase.js'
import {paintRuler} from '../../editor/chrome.js'
import {paintEnvelope} from './SampleUI.js'
import {Axis, PAD}  from '../../editor/Axis.js'
import {SB}         from '../../editor/ScrollBars.js'

// The one wave display.  The library's editor and a component's own plot are
// this with different things bound to it (see SampleEditor, SampleFace).
//
// It owns nothing: the samples, the selected range and the view window all
// belong to the host and every gesture leaves as an event -- so what a
// selection MEANS is the host's business too.  A range to export in one; the
// Sampler's start and end in the other, which is what makes marking a region
// there the same act as moving those markers.
//
// In an EDITOR (`editing`) its view is every editor's (see
// ui/editor/editorBase.js): the bar ruler on top with the loop's edges in it,
// the wheel, the middle button's pan and a drawn scrollbar -- time in frames,
// and nothing down, the channels being fitted to the height.  The seconds are
// in a gutter under the wave.

// Where a region reads at document position `pos`, and what it is multiplied by
// there.  The same two answers SampleSource gives the audio thread, in the same
// units, so the picture and the sound cannot disagree about either (see
// engine/SampleSource.fileAt/gain).
const fileAt = (r, pos) => {
  const into = (pos - r.d0) * r.step

  return r.rev ? r.to - 1 - into : r.from + into
}

const levelAt = (r, pos) => r.fade
  ? r.level * fadeGain(pos - r.d0, r.d1 - r.d0, r.fade) : r.level


// How much further out than the document the view may be taken.  Twice: past
// the end there is somewhere to drag to, and dragging there grows the document,
// which gives the next drag somewhere again.
const ROOM  = 2

// The SECONDS, in a gutter under the wave: the bars are the ruler's on top,
// as in every editor (Joseph, 2026-10-01).  Two scales and not one alternating
// between them: which one a single ruler showed depended on whether the grid
// happened to fit, so the numbers changed meaning as you zoomed (Joseph,
// 2026-09-22).
const SECS = 13
const SLOP  = 3       // ...and how far a press travels before it is a drag
const BAR   = 11      // a region's header, the same as a clip's (CLIP_BAR)
// The same handles the curve editor draws, so a curve is a curve wherever it
// is: a point is a cyan dot, the thing that bends it an amber one
const KNOB  = 5       // point handle radius
const BEND  = 4       // ...and the one that bends the curve
// A fade's end handle: a flag pointing the way the fade runs, so that two of
// them meeting on one edge point apart instead of landing on the same pixel
const FLAG_W = 9
const FLAG_H = 11
// ...and half the width of a transient notch, which hangs from the top of a
// region's header at the place it marks
const CUE = 3
const HUE    = PHOSPHOR.cyan  // the family the wave is drawn in
const GUTTER = 38     // px of scale down the left, when a tool wants one

// The playhead is the one every editor draws.  The line that says where the
// POINTER is -- where a cut lands, where a paste goes -- is fainter: it is not
// the playhead and must not be read as one (Joseph, 2026-09-22).
const HEAD  = T.head
const HOVER = T.cursor

const STEPS = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30,
  60, 120, 300, 600]

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))


export default {
  name: 'SampleView',
  mixins: [rescaling(), editorBase, noCross],

  props: {
    source: {type: Object, default: null},    // see samplePeaks.js

    // The REGIONS on show, in document frames, or null for a view that is one
    // contiguous buffer (see engine/SampleSource.regionsOf).
    //
    // With these the axis is the DOCUMENT's and not the file's: a region says
    // where it sits, what stretch of the file it reads and what is done to it,
    // and two of them may read the same audio at two different places.  So the
    // wave is drawn a region at a time, through each one's own mapping, and
    // what is between them is nothing -- which is what it plays.
    regions: {type: Array, default: null},
    // Which one leads the selection, and every one in it -- by the region's
    // own ID, never by its place in the list.  The list is in time order, so
    // anything that moves one past its neighbour renumbers both (see
    // engine/sampleDoc.js, and SampleEditor.picks).
    pick:    {type: Number, default: 0},
    picks:   {type: Array,  default: null},

    // How long what is SHOWN is, in frames.  The source's own length unless a
    // host says otherwise -- which a document does the moment a region is
    // dragged past the end of the file it reads, since what is on the axis is
    // the document and not the file (see ui/kinds/sample/SampleEditor.docLen).
    extent: {type: Number, default: 0},
    // Where a click would LAND, in frames, or null when the pointer is not over
    // the wave.  The HOST's number and not this view's: what a snap is worth is
    // its business, so the line and the readout cannot disagree about where the
    // next gesture goes (see SampleEditor.pointAt).
    point:  {type: Number, default: null},
    // Where the attacks are, in document frames, or null.  Drawn as a small
    // notch in each region's header: they are what a chop can be aimed at, so
    // they belong in the band you aim at and not over the wave (see
    // SampleEditor.cueAt).
    cues:   {type: Array, default: null},
    sel:    {type: Object, default: null},    // {start, end} in samples

    // ...and the PLAY REGION, which is a different thing entirely: the
    // selection is what an edit acts on and is thrown away after, the loop is
    // what the host plays and is part of what it holds.  One pair of markers
    // doing both meant every edit you marked out moved what plays (Joseph,
    // 2026-09-21).  Null where the host has no such thing.  {start, end} in
    // frames; the editor base has it as `loop`, {from, to}.
    playLoop: {type: Object, default: null},
    // ...where an edge dragged in the ruler lands: the host's snap, given a
    // frame and `{free}` (see SampleEditor.snapPoint)
    snapAt: {type: Function, default: null},
    // ...and what a bar is worth, in frames and in beats, for the ruler
    barFrames: {type: Number, default: 0},
    barBeats:  {type: Number, default: 4},
    view:   {type: Object, default: null},    // ...or null for the whole thing
    // Read-only overlays -- a playhead, a voice's position: {at, color, width},
    // and `edge: 'start'|'end'` for one that bounds a region and is flagged
    marks:  {type: Array,  default: () => []},
    layout: {type: String, default: 'stack'}, // or 'overlap'
    edges:  {type: Array,  default: () => [T.rangeEdge, T.rangeEdge]},
    ruler:  {type: Boolean, default: false},
    grid:   {type: Boolean, default: false},

    // ...and a TIME grid: `[{at}]`, positions in samples.  Worked out by the
    // host, which is the side that knows what a division is worth in frames --
    // this only draws where it is told (see SampleEditor.gridAt).  On the song's
    // grid, as the bar ruler above it is, so the two line up: the ruler counted
    // seconds of its own once, and neither grid lined up with the other
    // (Joseph, 2026-09-21).
    gridAt: {type: Array, default: null},
    // An EDITOR, with every editor's view (see editorBase), rather than a
    // picture on a face
    editing: {type: Boolean, default: false},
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
    // max, unit, label}.  Null draws the AMPLITUDE scale instead, one per
    // channel lane.
    gutter: {type: Object, default: null},
    // Whether there is a gutter AT ALL.  On, the band is always there and
    // always the same width, so the wave does not shift sideways when a tool is
    // picked up and put down (Joseph, 2026-09-22).  Off for a plot on a
    // component's face, which is a hundred pixels wide and has none to spare.
    scale:  {type: Boolean, default: false},
    // The wave drawn as a stretch would leave it, without doing the stretch:
    // at 2x every sample is twice as far along, so the same view window shows
    // half as much of the buffer
    timeScale: {type: Number, default: 1},
  },

  emits: ['pick', 'picks', 'menu', 'region-move', 'region-trim', 'region-done',
    'update:sel', 'sel-done', 'update:loop', 'loop-done', 'update:view',
    'click', 'dblclick', 'tool-move', 'tool-done', 'fade-drag', 'fade-done',
    'cancel', 'cut', 'hover', 'fit'],


  watch: {
    source() {this.draw()},
    // The document, and how it is selected.  A gesture on a region rebuilds
    // this list -- the host folds the drag into it and hands over a new one
    // every move -- so watching the array's IDENTITY is what redraws a move, a
    // trim, a fade and a pick (see ui/kinds/sample/SampleEditor.liveDoc).
    //
    // Without these nothing repainted until something else that is watched
    // changed, which in practice was the NEXT CLICK: a region moved under the
    // pointer and stayed where it was on screen (Joseph, 2026-09-22).
    regions() {this.draw()},
    pick()    {this.draw()},
    picks()   {this.draw()},
    extent()  {this.draw()},
    sel:    {handler() {this.draw()}, deep: true},
    // ...the loop come back from the host: what was held until it did is let
    // go (see editorBase.pendLoop)
    playLoop: {handler() {this.pendLoop = null; this.draw()}, deep: true},
    band:   {handler() {this.draw()}, deep: true},
    // ...and the window, likewise (see `win`)
    view:   {handler() {this.win = null; this.draw()}, deep: true},
    marks:  {handler() {this.draw()}, deep: true},
    layout() {this.draw()},
    shape() {this.draw()},
    hover() {this.draw()},
    onFade() {this.draw()},
    fades:  {handler() {this.draw()}, deep: true},
    fadeGrab() {this.draw()},
    gutter: {handler() {this.draw()}, deep: true},
    scale() {this.draw()},
    timeScale() {this.draw()},
    tool() {this.draw()},
    gridAt: {handler() {this.draw()}, deep: true},
    barFrames() {this.draw()},
    point() {this.draw()},
    cues:   {handler() {this.draw()}, deep: true},
  },


  computed: {
    // How far the axis runs.  Everything that asks "where does this end" asks
    // this, and only what needs SAMPLES asks the source.
    len() {return this.extent || this.source?.length || 0},

    // How far the view may be zoomed or panned OUT to, which is further than
    // the document runs: a region cannot be dragged past the end of the axis,
    // so an axis that stops at the last region is one nothing can be moved past
    // (Joseph, 2026-09-22).  Room on the end and none before the start -- there
    // is no such thing as before zero.
    // ...and never less than what is already SHOWN: an edit can shrink the
    // document under a window that is wider than the new room, and an axis that
    // did not cover the window made the next wheel notch jerk it back in
    // (Joseph, 2026-09-23).
    max() {
      return this.regions
        ? Math.max(this.len * ROOM, this.view?.end ?? 0) : this.len
    },

    // Where the region HEADERS sit, and where the wave starts under them.
    //
    // A band of its own, not a strip laid over the top of the wave: a clip on a
    // lane puts its header in the row gap for exactly this reason -- over the
    // plot it shares its pixels with what is drawn there, and a grip that has
    // to be aimed between them is not a grip (see ui/lanes/lanePaint.paintClip).
    headY() {return this.rulerH},
    plotY() {return this.headY + (this.regions ? BAR : 0)},

    // ...and where the wave STOPS, which is above the seconds gutter where
    // there is one.  It does not come and go with what is in view: a band that
    // vanished when no line fell inside the window grew the wave by thirteen
    // pixels under the pointer (Joseph, 2026-09-22).
    footY() {return this.ruler ? SECS : 0},

    // What is on screen: a window this has just moved, until the host hands it
    // back; the host's own; else the whole of it
    span() {
      return this.win ?? this.view ?? {start: 0, end: this.len}
    },

    // --- what the editor base asks (see ui/editor/editorBase.js) ------------
    rulerH()  {return this.ruler ? RULER_H : 0},
    gutterW() {return this.scale || this.gutter ? GUTTER : 0},
    loop() {
      const l = this.playLoop
      return l && {from: l.start, to: l.end}
    },


    // --- what the armed tool makes of a drag --------------------------------
    // Three answers and not a boolean (see ui/kinds/sample/sampleTools.SAMPLE_VALUE): a VALUE
    // tool owns the whole drag for its own parameter, RANGE marks a stretch of
    // time out, and the rest leave it to the regions.
    valueTool() {return SAMPLE_VALUE.has(this.tool)},
    ranging()   {return this.tool == 'range'},
    cutting()   {return this.tool == 'cut'},

    // ...and whether a region can be grabbed, which the stretch tool does too
    // -- it means something else by the same grips (see onPointerDown)
    gripping()  {return !!this.regions && SAMPLE_GRIP.has(this.tool)},


    // What the pointer is about to do, said in the cursor.  A stretch does NOT
    // put the whole canvas on `ew-resize`: it means one thing on a region's
    // edge and another in its middle, so what it is over has to say which
    // (Joseph, 2026-09-22).
    classes() {
      return {
        live:     this.interactive,
        tool:     this.valueTool && this.tool != 'stretch',
        cut:      this.cutting,
        range:    this.ranging,
        // The stretch tool slides the audio under a region's BODY.  Its header
        // still moves the region, like every other tool's, so it still says so
        sideways: this.onBar == 'move' && !this.onHead &&
          this.tool == 'stretch',
        grab:     ((this.hover || this.onBar == 'at' ||
          this.onBar == 'end') && !this.valueTool) ||
          this.onFade.endsWith('end') ||
          (this.tool == 'stretch' &&
            (this.onBar == 'at' || this.onBar == 'end')),
        // The one that BENDS a fade moves both ways -- along for where the
        // curve passes, up for how hard it bends -- and says so.  The one that
        // sets its LENGTH slides along the wave like every other edge.
        bend:     this.onFade.endsWith('mid'),
        shift:    this.onBar == 'move' && (this.onHead ||
          this.tool != 'stretch'),
      }
    },
  },


  data() {
    return {
      hover: '',                     // the edge the pointer is over, if any
      onBar: '',                     // ...a region's strip: 'move', 'at', 'end'
      onHead: false,                 // ...and whether that strip is the HEADER
      onFade: '',                    // ...or the fade handle: in-end, out-mid
      // A rubber band being dragged out over the regions, in frames.  The
      // POINTER tool's way of taking several at once, which is what a drag on
      // empty space means everywhere else in the app (Joseph, 2026-09-22).
      band:   null,
      // A window this view has just moved to, which the host has not yet handed
      // back as `view`: a second wheel notch in the same frame starts from
      // here, not from where the first one started
      win:    null,
    }
  },


  mounted() {
    this.drag   = null               // not reactive: drag bookkeeping only
    this.dragId = null               // ...nor the pointer it captured
    this.buf    = null               // ...nor the peak scratch buffer

    this.observer = new ResizeObserver(() => this.draw())
    this.observer.observe(this.$refs.canvas)
    this.$refs.canvas.addEventListener('wheel', this.onWheelEv, {passive: false})
    // On the window, not the canvas: the canvas is not focusable and the press
    // that starts a drag preventDefaults, so a keydown would never arrive.  A
    // stretch or a pitch shift is the dearest gesture in the app and was the
    // one that could not be abandoned (see docs/Mouse_Input.md, Escape).
    window.addEventListener('keydown', this.onEscKey)
    this.draw()
  },


  beforeUnmount() {
    this.observer?.disconnect()
    this.$refs.canvas?.removeEventListener('wheel', this.onWheelEv)
    window.removeEventListener('keydown', this.onEscKey)
  },


  methods: {
    // --- Geometry -----------------------------------------------------------
    // The wave starts after the gutter, so everything that maps samples to the
    // canvas has to know where it begins and how much is left
    left()  {return this.gutterW},

    // How tall the wave is, which is what everything drawn OVER it is measured
    // against -- the fades, the markers, the region frames.  Said once, so a
    // handle is drawn where it is grabbed.
    plotH() {
      return (this.$refs.canvas?.clientHeight ?? 0) - this.plotY - this.footY -
        (this.editing ? SB : 0)
    },
    plotW() {
      return Math.max(1, (this.$refs.canvas?.clientWidth ?? 1) - this.left())
    },


    sampleToX(s) {
      const {start, end} = this.span
      return this.left() + (s - start) / (end - start) * this.plotW()
    },


    xToSample(x) {
      const {start, end} = this.span
      return start + (x - this.left()) / this.plotW() * (end - start)
    },


    // The pointer in the CSS px everything is drawn in (see Canvas.fitCanvas)
    localX(e) {
      const el = this.$refs.canvas, r = el.getBoundingClientRect()
      return (e.clientX - r.left) * (el.clientWidth / r.width)
    },


    // --- Drawing ------------------------------------------------------------
    draw() {
      const el = this.$refs.canvas
      if (!el) return

      const c = new Canvas(el)
      // A panel that hides this reports the 0x0 before it unmounts, and every
      // geometry helper divides by it
      if (!c.w || !c.h) return

      c.clear(T.plot)

      // The view less the scrollbar along the bottom, which only an editor
      // has (see editorBase.paintBars)
      this.vw = c.w
      this.vh = this.editing ? c.h - SB : c.h

      const src   = this.source
      const top   = this.plotY
      const bot   = this.plotY + this.plotH()
      const over  = this.layout == 'overlap'
      const lanes = over || !src?.length ? 1 : src.channels
      const lane  = (bot - top) / lanes

      // One grid per lane, so its centre row IS that channel's zero and its
      // columns divide the wave rather than the gutter (see drawChannel)
      if (this.grid)
        for (let i = 0; i < lanes; i++)
          c.drawGrid(lanes > 1 ? 3 : 7, 7, T.gridMajor,
            {x: this.left(), y: top + i * lane, w: this.plotW(), h: lane})

      if (!src?.length) {
        this.drawGutter(c)
        return this.drawBars(c)
      }

      this.drawTimeGrid(c, top, bot - top)
      this.drawRuler(c.ctx, c.w)
      this.drawSeconds(c, bot)
      this.drawSelFill(c, top, bot - top)

      for (let ch = 0; ch < src.channels; ch++)
        this.drawChannel(c, ch, top + (over ? 0 : ch * lane), lane)

      // ...and what the pieces of it ARE: a header in the band above, and a
      // frame around the wave under it
      if (this.regions) this.drawRegions(c, this.headY, bot - this.headY)

      // Over the wave, all three: they are what is aimed at
      this.drawBand(c, this.headY, bot - this.headY)
      this.drawFades(c, top, bot - top)
      this.drawSel(c, top, bot - top)
      // The play loop, its flags in the ruler (see editorBase.drawLoop)
      if (this.editing) this.drawLoop(c.ctx, c.w, bot)
      this.drawMarks(c)
      this.drawGutter(c)
      this.drawBars(c)
    },


    // ...and the scrollbar, last, over the strip it leaves along the bottom
    drawBars(c) {if (this.editing) this.paintBars(c.ctx, c.w, c.h)},


    drawChannel(c, ch, y, lane) {
      if (this.regions) return this.drawParts(c, ch, y, lane)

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

      ctx.strokeStyle = T.zero
      ctx.lineWidth   = 1
      ctx.beginPath()
      ctx.moveTo(x0, mid)
      ctx.lineTo(c.w, mid)
      ctx.stroke()

      ctx.fillStyle   = T.waveFill(HUE)
      ctx.strokeStyle = T.wave(HUE)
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

      paintEnvelope(ctx, x0, w, mid, hi, lo, HUE)
    },


    // --- a document's regions ------------------------------------------------
    // One channel, a REGION at a time.  Each is drawn from the file it reads,
    // at the place on the document it sits, under its own level -- so a chopped
    // sample looks like what it plays, and what is between two of them is the
    // silence that is actually there.
    //
    // The peaks come back in FILE order, so a reversed region is drawn by
    // walking them the other way.  Everything else is the same band the whole
    // buffer is drawn as (see drawChannel), which is why the two share their
    // colours and their shape.
    drawParts(c, ch, y, lane) {
      const {ctx} = c
      const mid = y + lane / 2
      const amp = lane / 2 - 2

      ctx.strokeStyle = T.zero
      ctx.lineWidth   = 1
      ctx.beginPath()
      ctx.moveTo(this.left(), mid)
      ctx.lineTo(c.w, mid)
      ctx.stroke()

      for (const r of this.regions) {
        const a = Math.max(this.span.start, r.d0)
        const b = Math.min(this.span.end, r.d1)
        if (b <= a) continue

        const xa = Math.floor(this.sampleToX(a))
        const xb = Math.ceil(this.sampleToX(b))
        const w  = Math.max(1, xb - xa)

        if (!this.buf || this.buf.length < w * 2) this.buf = new Float32Array(w * 2)

        // What this stretch of the document reads, which is a range of the FILE
        // and not of the view: a stretched region covers more document than it
        // reads, and a reversed one reads it end first
        const f0 = fileAt(r, a), f1 = fileAt(r, b)

        this.source.peaks(ch, Math.min(f0, f1), Math.max(f0, f1), w, this.buf)

        const spp = (b - a) / w
        const at  = x => levelAt(r, a + x * spp)
        const col = x => r.rev ? w - 1 - x : x
        const hi  = x => mid - clamp(this.buf[col(x) * 2 + 1] * at(x), -1, 1) * amp
        const lo  = x => mid - clamp(this.buf[col(x) * 2] * at(x), -1, 1) * amp

        paintEnvelope(ctx, xa, w, mid, hi, lo, HUE)
      }
    },


    // ...and what each of them IS: a frame around it and a HEADER along its top,
    // which is what a clip on a lane has and for the same reasons.  The frame
    // says where one stops and the next starts, which a wave that happens to be
    // continuous across the join does not; the header is what the region is
    // called and the strip it is dragged by, up out of the pixels the wave and
    // the fades are drawn in (see ui/lanes/lanePaint.paintClip, which this matches).
    drawRegions(c, top, h) {
      const {ctx} = c

      ctx.save()
      ctx.beginPath()
      ctx.rect(this.left(), top, this.plotW(), h)
      ctx.clip()

      for (const r of this.regions) {
        const xa = this.sampleToX(r.d0), xb = this.sampleToX(r.d1)
        if (xb < this.left() || c.w < xa) continue

        const on = this.picks ? this.picks.includes(r.id) : r.id == this.pick
        const w  = Math.max(1, xb - xa)

        ctx.fillStyle = on ? T.clipHeadOn : T.clipHead
        ctx.fillRect(xa, top, w, BAR)

        // Whatever it is CALLED, and nothing where it is called nothing.  It
        // used to carry its number, which is its place in the list -- a thing
        // that changes whenever a region is moved and that nothing in here is
        // addressed by anyway (Joseph, 2026-09-22).
        const name = r.name || ''

        if (name && 24 < w) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(xa + 2, top, w - 4, BAR)
          ctx.clip()
          ctx.fillStyle    = T.clipName
          ctx.font         = '9px sans-serif'
          ctx.textBaseline = 'middle'
          ctx.fillText(name, xa + 3, top + BAR / 2 + 0.5)
          ctx.restore()
        }

        ctx.lineWidth   = 1
        ctx.strokeStyle = on ? T.clipEdgeOn : T.clipEdge
        ctx.strokeRect(Math.round(xa) + 0.5, Math.round(top) + 0.5,
          Math.round(w) - 1, Math.round(h) - 1)
      }

      this.drawCues(c, top)
      ctx.restore()
    },


    // The transients, as a notch hanging from the top of the header: small, so
    // a hundred of them over a break still read as marks rather than as a band,
    // and pointing DOWN at the place they mark
    drawCues(c, top) {
      if (!this.cues?.length) return

      const {ctx} = c

      ctx.fillStyle = T.cue

      for (const at of this.cues) {
        const x = this.sampleToX(at)
        if (x < this.left() || c.w < x) continue

        ctx.beginPath()
        ctx.moveTo(x - CUE, top)
        ctx.lineTo(x + CUE, top)
        ctx.lineTo(x, top + CUE * 1.6)
        ctx.closePath()
        ctx.fill()
      }
    },


    // What a press in a region's TOP STRIP has hold of: its edge, or the region
    // itself.  The strip and not the body, for the same reason a clip's header
    // is in the row gap: the body is where a range is marked out, and a grip
    // that has to be aimed between the things drawn over it is not a grip (see
    // ui/lanes/lanePaint.paintClip).
    // The HEADER is for selecting a region and dragging it where it goes, and
    // for nothing else: no edge is grabbable there, whatever tool is in hand.
    // The BODY is where an edge is taken, and -- for a tool that asks, which is
    // the stretch -- where its middle means something of its own.
    //
    // Two bands and not one rule with exceptions: a grip you have to aim
    // between two meanings is not a grip, and an edge that could be taken from
    // the header made the header unreliable for the one thing it is for
    // (Joseph, 2026-09-22).
    barAt(x, y, anywhere = false) {
      if (!this.regions || y < this.headY) return null

      const head = y <= this.headY + BAR

      for (const r of this.regions) {
        const xa = this.sampleToX(r.d0), xb = this.sampleToX(r.d1)
        if (x < xa - GRAB || xb + GRAB < x) continue

        if (head) {
          if (xa <= x && x <= xb) return {id: r.id, edge: '', head: true}
          continue
        }

        if (Math.abs(x - xa) <= GRAB) return {id: r.id, edge: 'at'}
        if (Math.abs(x - xb) <= GRAB) return {id: r.id, edge: 'end'}
        if (anywhere && xa <= x && x <= xb)
          return {id: r.id, edge: '', head: false}
      }

      return null
    },


    // Every region the rubber band touches, by id.  TOUCHES and not covers: a
    // band dragged across the middle of a row of regions is aimed at all of
    // them, which is what a band means on the grid and on a lane.
    inBand() {
      const b = this.band
      if (!b) return []

      return this.regions.filter(r => r.d0 < b.to && b.from < r.d1)
        .map(r => r.id)
    },


    // Which region a press landed in, by id, or 0 for none.  Backwards, so the
    // one drawn last -- the one on top where two overlap in a crossfade -- is
    // the one a press takes.
    regionAt(x) {
      const at = this.xToSample(x)

      for (let i = this.regions.length - 1; 0 <= i; i--)
        if (this.regions[i].d0 <= at && at < this.regions[i].d1)
          return this.regions[i].id

      return 0
    },


    // The numbered bars across the top, as every editor has them -- in frames
    // here, a beat being `barFrames / barBeats` of them (see
    // editor/chrome.paintRuler)
    drawRuler(ctx, w) {
      if (!this.rulerH) return

      const fpb = this.barFrames / (this.barBeats || 4)
      if (!(0 < fpb)) {
        ctx.fillStyle = T.ruler
        return ctx.fillRect(0, 0, w, this.rulerH)
      }

      paintRuler(ctx, {w, h: this.rulerH, x0: this.left(),
        bar: this.barBeats || 4, start: this.span.start / fpb,
        end: this.span.end / fpb, xOf: b => this.sampleToX(b * fpb)})
    },


    // ...and the SECONDS, in a gutter under the wave.  Only where a source
    // counts in seconds: an envelope counts in buckets and has no idea how long
    // it is (see EnvelopeSource).
    drawSeconds(c, top) {
      if (!this.footY) return

      const {ctx} = c
      const x1    = this.left() + this.plotW()

      // The band is drawn even with no tick in it, so it does not appear and
      // disappear as the view is scrolled
      ctx.fillStyle = T.ruler
      ctx.fillRect(this.left(), top, this.plotW(), SECS)

      const rate = this.source.rate
      const spp  = (this.span.end - this.span.start) / this.plotW()
      const step = STEPS.find(s => 60 <= s * rate / spp) ??
        STEPS[STEPS.length - 1]

      // Ticks the loop below would never advance past
      if (!rate || step * rate / spp < 1) return

      ctx.strokeStyle  = T.rulerBar
      ctx.fillStyle    = T.rulerText
      ctx.lineWidth    = 1
      ctx.font         = '9px monospace'
      ctx.textBaseline = 'top'

      for (let i = Math.max(0, Math.ceil(this.span.start / rate / step)); ; i++) {
        const x = Math.round(this.sampleToX(i * step * rate)) + 0.5
        if (x1 < x) break
        if (x < this.left()) continue

        ctx.beginPath()
        ctx.moveTo(x, top)
        ctx.lineTo(x, top + SECS)
        ctx.stroke()
        ctx.fillText(clock(i * step, step < 1), x + 3, top + 2)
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
      ctx.strokeStyle = T.gridMajor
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


    // The rubber band, over everything it is about to take
    drawBand(c, top, h) {
      const b = this.band
      if (!b) return

      const {ctx} = c
      const x0 = this.sampleToX(b.from)
      const w  = this.sampleToX(b.to) - x0

      ctx.fillStyle   = T.band(HUE)
      ctx.strokeStyle = T.bandEdge(HUE)
      ctx.fillRect(x0, top, w, h)
      ctx.lineWidth = 1
      ctx.strokeRect(Math.round(x0) + 0.5, Math.round(top) + 0.5,
        Math.round(w), Math.round(h) - 1)
    },


    // The WASH, which goes behind the wave: a tint over the samples reads as
    // part of the picture, and one over the top of them mutes it
    drawSelFill(c, top, h) {
      if (!this.sel) return

      const x0 = this.sampleToX(this.sel.start)

      c.ctx.fillStyle = T.range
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


    drawMarks(c) {
      const {ctx} = c

      // Where the POINTER would land, drawn first and faintly, so the playhead
      // crosses over it rather than under
      if (this.point != null) this.drawHead(c, this.point, HOVER, 1)

      for (const mark of this.marks)
        if (mark.edge) this.drawEdge(c, mark)
        else this.drawHead(c, mark.at, mark.color ?? HEAD, mark.width ?? 1)
    },


    // An edge, flagged as the loop's are, and held a pixel inside the canvas:
    // one ON the end of the audio fell just past it and was not seen
    drawEdge(c, mark) {
      const x = this.sampleToX(mark.at)
      if (!isFinite(x) || x < -1 || c.w + 1 < x) return

      paintEdge(c.ctx, clamp(x, 1, c.w - 1), {top: 0, h: c.h,
        color: mark.color ?? HEAD, end: mark.edge == 'end'})
    },


    drawHead(c, at, color, width) {
      const x = this.sampleToX(at)
      if (!isFinite(x) || x < 0 || c.w < x) return

      c.ctx.strokeStyle = color
      c.ctx.lineWidth   = width
      c.ctx.beginPath()
      c.ctx.moveTo(x + 0.5, 0)
      c.ctx.lineTo(x + 0.5, c.h)
      c.ctx.stroke()
      c.ctx.lineWidth   = 1
    },


    // Where a fade's line sits: silence on the wave's own centre line, full
    // gain at the top.  The wave is drawn either side of that centre, so the
    // curve rides the top half of it and reads as the envelope it is.
    fadeY(top, h, g) {return top + h / 2 * (1 - g)},


    // Both fades as {key, from, to, curve}: the span each one covers, left to
    // right, whichever end it belongs to.
    //
    // PER REGION where there are regions.  A fade belongs to a region and sits
    // at that region's own edges -- one pair over the whole view would be a
    // fade on nothing, and dragging it would set a value on a region it was
    // nowhere near (Joseph, 2026-09-22).  The key carries the region, so a
    // handle says which one it moves.
    fadeSpans() {
      if (this.regions) return this.regions.flatMap(r => this.fadesOf(r,
        r.fade?.fadeIn, r.fade?.fadeOut, r.d0, r.d1, `${r.id}:`))

      return this.fadesOf(null, this.fades?.in, this.fades?.out, 0, this.len)
    },


    // One pair, between `d0` and `d1`.  With the tool armed a fade of no length
    // still gets its handle -- it sits on the very end, and dragging it inward
    // is how a fade comes to exist at all.
    fadesOf(r, a, b, d0, d1, tag = '') {
      const out = []
      if (d1 <= d0 || (!r && !this.fades)) return out

      if (0 < a?.len || this.fadeGrab)
        out.push({key: `${tag}in`, from: d0,
          to: Math.min(d0 + (a?.len ?? 0), d1), curve: a?.curve ?? 1,
          flip: false})

      if (0 < b?.len || this.fadeGrab)
        out.push({key: `${tag}out`, from: Math.max(d0, d1 - (b?.len ?? 0)),
          to: d1, curve: b?.curve ?? 1, flip: true})

      return out
    },


    // The end and the middle of each curve, in pixels.
    //
    // `dir` is which way the end handle points, which is INTO its own region: a
    // fade in rises rightwards, a fade out falls leftwards.  Two regions butted
    // together put their two end handles on the same pixel -- both fades are
    // zero long and both sit on the shared edge -- and there was no way to take
    // hold of either (Joseph, 2026-09-22).  Pointing them apart separates them
    // and says which is which without measuring.
    fadeKnobs(top, h) {
      const out = []

      for (const f of this.fadeSpans()) {
        // The end is the one at full gain: the far end of a fade in, the near
        // end of a fade out
        const endAt = f.flip ? f.from : f.to
        const midAt = (f.from + f.to) / 2

        out.push({id: `${f.key}-end`, x: this.sampleToX(endAt),
          y: this.fadeY(top, h, 1), dir: f.flip ? -1 : 1})

        if (f.from < f.to) out.push({id: `${f.key}-mid`,
          x: this.sampleToX(midAt), dir: 0,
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

        ctx.strokeStyle = T.fade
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

      // A FLAG at each end and a dot at each middle: the ends move the fade and
      // point the way it runs, the middles bend it
      for (const k of this.fadeKnobs(top, h)) {
        const on = this.onFade == k.id

        ctx.fillStyle = on ? T.dotOn : k.dir ? T.point(HUE) : T.bend(HUE)

        if (!k.dir) {
          ctx.beginPath()
          ctx.arc(k.x, k.y, BEND, 0, 7)
          ctx.fill()
          continue
        }

        const w = (on ? FLAG_W * 1.4 : FLAG_W) * k.dir
        const t = on ? FLAG_H * 1.4 : FLAG_H

        ctx.beginPath()
        ctx.moveTo(k.x, k.y - t / 2)
        ctx.lineTo(k.x + w, k.y)
        ctx.lineTo(k.x, k.y + t / 2)
        ctx.closePath()
        ctx.fill()
      }
    },


    // The armed tool's value on a scale of its own, so a gain or a shift is a
    // thing you can see the size of rather than a number that flashes past --
    // and the AMPLITUDE the rest of the time, so the band is never empty and
    // never changes width.
    drawGutter(c) {
      if (!this.left()) return

      const g = this.gutter
      const {ctx} = c
      const top   = this.plotY
      const h     = this.plotH()

      ctx.fillStyle = T.scaleBg
      ctx.fillRect(0, 0, GUTTER, c.h)
      ctx.strokeStyle = T.scaleEdge
      ctx.beginPath()
      ctx.moveTo(GUTTER - 0.5, 0)
      ctx.lineTo(GUTTER - 0.5, c.h)
      ctx.stroke()

      if (!g) return this.drawAmps(c, top, h)

      const at = v => top + h * (1 - (v - g.min) / (g.max - g.min))

      ctx.font         = '9px monospace'
      ctx.textBaseline = 'middle'
      ctx.textAlign    = 'right'

      // A few ticks, and zero marked where the scale crosses it
      for (const v of g.ticks ?? []) {
        const y = at(v)

        ctx.strokeStyle = v ? T.scaleTickDim : T.scaleTick
        ctx.beginPath()
        ctx.moveTo(GUTTER - 6, y + 0.5)
        ctx.lineTo(GUTTER, y + 0.5)
        ctx.stroke()

        ctx.fillStyle = T.scaleInk
        ctx.fillText(String(v), GUTTER - 8, y)
      }

      // Where it is set, across the whole gutter and out over the wave
      const y = at(clamp(g.value, g.min, g.max))

      ctx.strokeStyle = T.fade
      ctx.lineWidth   = 2
      ctx.beginPath()
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(GUTTER, y + 0.5)
      ctx.stroke()
      ctx.lineWidth   = 1

      ctx.fillStyle = T.fade
      ctx.textAlign = 'left'
      ctx.fillText(`${g.value.toFixed(g.places ?? 1)}${g.unit ?? ''}`, 2,
        clamp(y - 9, 8, c.h - 8))

      if (!g.label) return
      ctx.fillStyle = T.scaleInk
      ctx.fillText(g.label, 2, c.h - 7)
    },


    // ...and what the wave itself is measured in, ONE SCALE PER LANE: a channel
    // is drawn about its own centre line, so a single -1..1 down the whole
    // height would put every tick beside the wrong wave (Joseph, 2026-09-22).
    drawAmps(c, top, h) {
      const {ctx} = c
      const over  = this.layout == 'overlap'
      const lanes = over || !this.source?.length ? 1 : this.source.channels
      const lane  = h / lanes

      ctx.font         = '9px monospace'
      ctx.textBaseline = 'middle'
      ctx.textAlign    = 'right'

      // Two ticks a lane where there is no room for five: a scale nobody can
      // read is a scale in the way
      const ticks = lane < 44 ? [1, 0, -1] : [1, 0.5, 0, -0.5, -1]

      for (let i = 0; i < lanes; i++) {
        const mid = top + i * lane + lane / 2

        for (const v of ticks) {
          const y = mid - v * (lane / 2 - 2)

          ctx.strokeStyle = v ? T.scaleTickDim : T.scaleTick
          ctx.beginPath()
          ctx.moveTo(GUTTER - 6, y + 0.5)
          ctx.lineTo(GUTTER, y + 0.5)
          ctx.stroke()

          ctx.fillStyle = v ? T.scaleInkDim : T.scaleInkOn
          ctx.fillText(v.toFixed(v == Math.round(v) ? 0 : 1), GUTTER - 8, y)
        }
      }
    },


    // Which handle the pointer is on, if any.  A flag is only grabbable on the
    // side it POINTS, which is what keeps two of them on one edge apart: the
    // pointer is either inside one region or inside the other.
    fadeAt(x, y) {
      if (!this.fadeGrab) return ''

      const top = this.plotY
      const h   = this.plotH()

      for (const k of this.fadeKnobs(top, h)) {
        if (Math.abs(y - k.y) > KNOB + 6) continue

        const d = (x - k.x) * (k.dir || 1)

        if (k.dir ? -2 <= d && d <= FLAG_W + 4
          : Math.abs(x - k.x) <= BEND + 6) return k.id
      }

      return ''
    },


    localY(e) {
      const el = this.$refs.canvas, r = el.getBoundingClientRect()
      return (e.clientY - r.top) * (el.clientHeight / r.height)
    },


    // What the pointer is worth to a fade: where it is in the clip, and how far
    // up the lanes it is -- the gain its curve should pass through
    fadeInfo(e) {
      const top = this.plotY
      const h   = this.plotH()

      return {at: clamp(this.xToSample(this.localX(e)), 0, this.len),
        gain: clamp(1 - (this.localY(e) - top) / h, 0, 1)}
    },


    // --- the view, as every editor keeps one (see ui/editor/editorBase.js) ---
    // Frames across, from the window the host holds
    timeAxis() {
      const {start, end} = this.span
      return new Axis(this.plotW() / Math.max(1e-9, end - start), start)
    },


    // ...and a new one, held to what may be shown, and held HERE until the host
    // hands it back as `view` (see `win`)
    setTime(a) {
      const w = this.plotW()
      const t = a.clamp(w, {from: 0, to: this.max, pad: PAD,
        least: this.timeBounds(w)[0]})
      const win = {start: t.start, end: t.start + t.span(w)}
      const was = this.span

      if (Math.abs(win.start - was.start) < 1e-6 &&
          Math.abs(win.end - was.end) < 1e-6) return

      this.win = win
      this.$emit('update:view', win)
      this.draw()
    },


    // Out to the whole of the room past the document; in to the fewest frames
    // the source can show across the width (see samplePeaks.minSpan)
    timeBounds(gw = this.plotW()) {
      return [Axis.least(gw, 0, this.max, PAD),
        gw / Math.max(1, this.source?.minSpan ?? 1)]
    },

    timeRoom()   {return [0, this.max]},
    xOfTime(u)   {return this.sampleToX(u)},
    timeOfX(x)   {return this.xToSample(x)},
    crossH(h)    {return h - this.footY},
    px(e)        {return this.localX(e)},
    py(e)        {return this.localY(e)},
    cursorTo(c)  {if (this.$refs.canvas) this.$refs.canvas.style.cursor = c},


    // The loop's edges, dragged in the ruler: snapped by the host, and handed
    // back to it already snapped, with what plays committed on the release
    snapTo(at, e) {return this.snapAt ? this.snapAt(at, {free: !!e?.altKey}) : at},
    loopMin()     {return 1},

    setLoop(loop) {
      this.pendLoop = loop
      this.$emit('update:loop', {start: loop.from, end: loop.to}, {free: true})
      this.$emit('loop-done')
    },


    // The wheel is the editor's (see editorBase.onWheel).  On a face there is no
    // window to move, and it is left to whatever is underneath.
    onWheelEv(e) {if (this.editing && this.source?.length) this.onWheel(e)},


    // --- Pointer ------------------------------------------------------------
    // Which end of the selection the pointer is on, if either
    edgeAt(x) {
      const r = this.sel
      return r ? edgeAt(x, [this.sampleToX(r.start), this.sampleToX(r.end)])
        : null
    },


    // Ctrl is the grid's copy drag, which a component's face sits inside:
    // leave the press alone so it gets there (see SampleFace.onToolDown)
    onPointerDown(e) {
      // Ctrl is the grid's copy drag, which a component's face sits inside:
      // leave the press alone so it gets there (see SampleFace.onToolDown).
      // Except over REGIONS, where it means the same thing about them -- copy
      // what is selected, or add one to the selection -- and there is no grid
      // behind this view to hand it to (Joseph, 2026-09-22).
      if (!this.interactive || (ctrlKey(e) && !this.regions)) return

      // The RIGHT button opens the menu and does nothing else.  It was starting
      // a drag like any other press -- taking the pointer capture, and moving
      // the playhead on the release -- which is a gesture nobody asked for
      // underneath the one they did (Joseph, 2026-09-22).
      if (isRemove(e)) return

      e.stopPropagation()

      const x = this.localX(e)
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId          // so Escape can give the capture back
      this.drag   = null

      // The view's own first: the scrollbar, the middle button's pan, and the
      // ruler -- a loop edge there, else a zoom (see editorBase.viewDown)
      if (this.editing && this.viewDown(e, x, this.localY(e))) return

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
      // The CUT tool is a click and nothing else: it splits where the pointer
      // is, and the host decides what the snap makes of that (see
      // SampleEditor.onCut).  Nothing is dragged, so nothing is captured.
      if (this.cutting) {
        this.drag = null

        return this.$emit('cut', clamp(this.xToSample(x), 0, this.max),
          {free: e.altKey})
      }

      // A press names the region it landed in, and goes on to do whatever it
      // was going to do: picking is not a mode, and a range still starts here
      // SHIFT adds to the selection on the press.  CTRL waits for the release:
      // a Ctrl DRAG is a copy, and toggling the selection under it would leave
      // the copy selected out of whatever was being dragged.
      //
      // Not with the RANGE tool in hand: there the drag is the range, and a
      // press that also moved the selection would mean two things at once
      // (Joseph, 2026-09-22).
      const copy = ctrlKey(e)

      if (this.gripping && !copy)
        this.$emit('pick', this.regionAt(x), e.shiftKey)

      // ...and in the strip along its top it MOVES it, or drags an edge.
      //
      // The STRETCH tool takes the same grips and means something else by
      // them -- an edge stretches instead of trimming, the middle slides the
      // audio under the region -- so it gets them ANYWHERE in the region, which
      // is where a tool is dragged.  What they mean is the host's to decide
      // (see SampleEditor.onRegionTrim).
      const bar = !this.gripping ? null
        : this.barAt(x, this.localY(e), this.tool == 'stretch')

      if (bar) {
        if (!copy) this.$emit('pick', bar.id, e.shiftKey)

        this.drag = {x, y: e.clientY, at: this.xToSample(x), bar, copy,
          pick: copy ? bar.id : 0, tool: this.tool,
          was: this.regions.find(r => r.id == bar.id), moved: false}

        return
      }

      // A Ctrl press ON A REGION is the selection's, on release, and it marks
      // nothing out in the meantime.  On empty space it is a BAND, like Shift
      // -- which is the grid's rule and the one every surface here follows.
      if (copy && this.gripping && this.regionAt(x)) {
        this.drag = {x, y: e.clientY, at: this.xToSample(x), moved: false,
          pick: this.regionAt(x), copy}

        return
      }

      // An edge of the RANGE is only grabbable where the range is the thing in
      // hand: in every other mode it is a mark, not a control.  `band` is what
      // a drag on empty space means with the POINTER in hand -- a rubber band
      // over the regions.
      this.drag = {
        band: this.gripping && this.tool != 'stretch',
        // How the band joins what is already selected: Shift ADDS and Ctrl
        // TOGGLES, exactly as a click does (see components/GridSelection.vue)
        add:  e.shiftKey, flip: ctrlKey(e),
        x,
        y:     e.clientY,
        at:    this.xToSample(x),
        edge:  !this.ranging ? null : this.edgeAt(x),
        from:  this.sel && {...this.sel},
        moved: false,
      }
    },


    onPointerMove(e) {
      const drag = this.drag

      // The view's own drag -- a bar, a pan, the ruler's zoom or a loop edge
      if (drag?.mode) {
        const x = this.localX(e)
        const y = this.localY(e)
        const far = Math.max(Math.abs(x - this.pressX), Math.abs(y - this.pressY))
        if (SLOP < far) drag.moved = true

        return this.viewMove(drag, x, y, e)
      }

      if (drag && !this.source?.length) return

      // Not dragging: just say what is under the pointer
      if (!drag) {
        const live = this.interactive && this.source?.length

        const x = this.localX(e)

        // ...and over the ruler, what a press there does (see
        // editorBase.hoverRuler): a loop edge lit, else a zoom
        const ruler = this.editing ? this.hoverRuler(x, this.localY(e)) : null
        this.cursorTo(ruler?.cursor ?? '')
        this.$refs.canvas.title = ruler?.tip ?? ''

        if (ruler) {
          this.onHead = false
          this.onFade = this.hover = this.onBar = ''
          return this.$emit('hover', null)
        }

        // Where it IS.  Reported raw: the host puts the snap on it and hands
        // back where a click would land, which is what gets drawn (see `point`)
        this.$emit('hover',
          live ? clamp(this.xToSample(x), 0, this.max) : null)

        this.onFade   = live ? this.fadeAt(x, this.localY(e)) : ''
        // ...and the RANGE's own edges, which are only there to take hold of
        // while the range tool is in hand.  The test read `!ranging`, so they
        // were grabbable in exactly the modes that do not show them (Joseph,
        // 2026-09-22).
        this.hover    = live && !this.onFade && this.ranging
          ? this.edgeAt(x) ?? '' : ''

        // ...and the strip a region is moved by, which says which of the two
        // it is: an edge resizes and the middle moves.  The STRETCH tool takes
        // the same grips anywhere in the region, so it is asked the same way it
        // presses -- otherwise its cursor would only appear over the header
        // (Joseph, 2026-09-22).
        const bar = live && !this.onFade && this.gripping
          ? this.barAt(x, this.localY(e), this.tool == 'stretch') : null

        this.onBar  = bar ? bar.edge || 'move' : ''
        this.onHead = !!bar?.head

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

      // To `max` and not to `len`: a marker may be put past the end of what the
      // document currently covers -- that is how the play region comes to hold
      // silence, and how there comes to be anywhere to drag a region TO.
      // Clamping to `len` was why the play region could not be taken past the
      // last audio, and why the usable area only ever grew by dropping a region
      // over the edge (Joseph, 2026-09-22).
      const at = clamp(this.xToSample(x), 0, this.max)

      // `free` is the host's to act on: what a snap is is its business, and
      // Alt saying "not this time" is a modifier on the gesture, so it travels
      // with the gesture rather than being read out of the air afterwards
      const meta = {free: e.altKey}

      // A region being moved along the document, or trimmed at one edge.  What
      // it READS is the host's to work out: the view knows where the pointer
      // is and nothing about stretches or reversals (see sampleDoc.trimTo).
      //
      // FIRST, and before the armed tool gets a look in: a drag that started on
      // a region is that region's, whatever is in hand.  The stretch tool means
      // something else by the same grips -- an edge stretches instead of
      // trimming, the middle slides the audio under it -- and it was never
      // reaching them, because a value tool claimed every drag before this and
      // set a stretch over the whole sample instead (Joseph, 2026-09-22).
      if (drag.bar) {
        const d = at - drag.at

        // `head` says WHICH strip the press took hold of, which is what tells
        // a move from a phase slide with the stretch tool in hand
        const how = {...meta, copy: drag.copy, tool: drag.tool,
          head: !!drag.bar.head}

        if (!drag.bar.edge)
          return this.$emit('region-move',
            {id: drag.bar.id, at: Math.max(0, drag.was.d0 + d), by: d}, how)

        return this.$emit('region-trim', {id: drag.bar.id,
          [drag.bar.edge]: Math.max(0, drag.bar.edge == 'at'
            ? drag.was.d0 + d : drag.was.d1 + d)}, how)
      }

      // With a VALUE tool armed and no region under the press, the drag is that
      // tool's own parameter, in pixels from where the press landed.  A stretch
      // that got this far missed every region, so it has nothing to stretch.
      if (this.valueTool)
        return this.tool == 'stretch' ? undefined
          : this.$emit('tool-move', {dx: x - drag.x, dy: e.clientY - drag.y,
            at: clamp(this.xToSample(x), 0, this.len)})

      // ...and a fade whose handle was missed marks nothing out either: the
      // pointer belongs to that tool
      if (this.tool == 'fade') return

      // A RUBBER BAND over the regions, which is what a drag on empty space
      // means with the pointer in hand.  Live, so what it is about to take is
      // on screen while it is being dragged.
      if (drag.band) {
        this.band = {from: Math.min(drag.at, at), to: Math.max(drag.at, at)}

        return this.$emit('picks', this.inBand(),
          {add: drag.add, flip: drag.flip})
      }

      // Nothing else marks a range out.  That is the range tool's, and only
      // its: a press on the wave in any other mode is a click, or a pan.
      if (!this.ranging) return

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
    // audible -- a `cancel` for it to undo (see SampleEditor.onCancel).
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

      // The view's own: a pan goes back where it started, and a loop edge to
      // where it was, which is what the host still holds
      if (drag.mode) {
        if (drag.mode == 'pan') this.setTime(drag.time0)
        this.cursorTo('')
        return this.draw()
      }

      if (drag.knob || (drag.moved && this.valueTool))
        return this.$emit('cancel')
      // A region goes back where it was, which is what the host holds until the
      // drop: it is told the drag is over and that nothing came of it
      if (drag.bar) return this.$emit('region-done', false)
      if (drag.band) this.band = null
      if (!drag.moved) return
      if (drag.from) this.$emit('update:sel', drag.from)
    },


    onPointerUp() {
      const drag = this.drag
      if (!drag) return
      this.drag = null

      // A press on the ruler that never became a zoom puts the playhead there,
      // as one on the seconds below does
      if (drag.mode == 'ruler' && !drag.moved)
        this.$emit('click', clamp(this.xToSample(this.pressX), 0, this.max))

      if (drag.mode) return this.viewUp(drag)
      if (drag.knob) return this.$emit('fade-done')

      // A band let go says so, so the host knows the next one starts afresh
      if (drag.band && this.band) {
        const ids = this.inBand()
        this.band = null

        return this.$emit('picks', ids,
          {add: drag.add, flip: drag.flip, done: true})
      }

      // A Ctrl press that went nowhere adds its region to the selection, and
      // moves no playhead: that is the click half of the copy gesture
      if (!drag.moved && 0 < (drag.pick ?? 0))
        return this.$emit('pick', drag.pick, true)

      if (drag.bar)  return this.$emit('region-done', drag.moved)
      if (drag.copy) return

      if (!drag.moved)
        return this.$emit('click',
          clamp(drag.at || 0, 0, this.max))

      // A stretch that reached here had no region under it, so it set nothing
      if (this.valueTool)
        return this.tool == 'stretch' ? undefined : this.$emit('tool-done')

      this.$emit('sel-done', {sel: this.sel, from: drag.from})
    },


    // A right-click names the region it landed on, and picks it where it is not
    // already in the selection -- the same rule the lane view follows, so a menu
    // command acts on what the menu is about (see LanesEditor.pickedOr).
    onContext(e) {
      if (!this.interactive || !this.regions) return

      const x = this.localX(e)

      // ...and ANYWHERE, not only on a region: what the menu offers differs
      // between the two -- a region has effects to reset and numbers to edit,
      // empty space has a paste and the things that act on the whole document
      // -- but there is nowhere in here a right-click should do nothing
      // (Joseph, 2026-09-22).
      this.$emit('menu', {id: this.regionAt(x), event: e,
        at: clamp(this.xToSample(x), 0, this.max)})
    },


    onDblClick(e) {
      if (!this.interactive) return

      // On the ruler it fits the view, as in every editor
      if (this.editing && this.localY(e) < this.rulerH) return this.$emit('fit')
      if (!this.source?.length || ctrlKey(e)) return

      this.$emit('dblclick',
        clamp(this.xToSample(this.localX(e)), 0, this.max))
    },


    onLeave() {
      this.onHead = false
      this.hover = this.onFade = this.onBar = ''
      if (this.hoverLoop) {
        this.hoverLoop = ''
        this.draw()
      }
      if (!this.drag?.mode) this.cursorTo('')
      this.$emit('hover', null)
    },


  },
}
</script>


<template lang="pug">
canvas.wave-view(ref="canvas", :class="classes",
  @pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="onPointerUp", @pointercancel="onPointerUp",
  @pointerleave="onLeave", @dblclick="onDblClick",
  @contextmenu.prevent="onContext")
</template>


<style lang="stylus">
.wave-view
  display block
  width 100%
  height 100%
  min-height 0
  background var(--canvas-bg)
  touch-action none

  &.live
    cursor default

  // Marking a stretch of time out is what the I-beam has always meant
  &.range
    cursor text

  &.cut
    cursor crosshair

  // A tool is not marking anything out, so it does not say it is -- and it
  // says which way it moves
  &.tool
    cursor ns-resize

  &.sideways
    cursor ew-resize

  // Over an edge, where a press would take it rather than start a new range
  &.grab
    cursor col-resize

  // ...and over the handle that bends a fade, which moves both ways
  &.bend
    cursor move

  // ...and over the strip that moves a region along the document
  &.shift
    cursor grab
</style>
