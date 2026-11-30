<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PanelTools  from '../../PanelTools.vue'
import {makeTools, withHelp} from '../../panelTools.js'
import editorBase, {RULER_H} from '../../editor/editorBase.js'
import {Axis, PAD} from '../../editor/Axis.js'
import {SB}        from '../../editor/ScrollBars.js'
import {ItemEdit}  from '../../editor/ItemEdit.js'
import {toolModes, selTables} from '../../editor/tools.js'
import {CurveEdit, clonePoints} from './curveEdit.js'
import {CurveUI}   from './CurveUI.js'
import {Lane, contentOf, sampleBuf, HR, levelDiv} from '../Lane.js'
import {handleMode} from '../../../algo/CurveShape.js'
import {paintPlot, paintHold, paintGrid, paintZero, paintHead, paintLabels,
  paintScale, paintHover, paintTimeGrid, TICKS} from '../../editor/chrome.js'
import {fitCanvas, Scene, devRect, rescaling} from '../../Canvas.js'
import {PHOSPHOR}  from '../../voiceColor.js'
import {barBeats}  from '../../../engine/transport.js'
import {freeform, isRemove, ctrlKey} from '../../pointer.js'
import {typing}    from '../../keys.js'
import T           from '../../theme.js'

// How close together a grid line and a LABEL may be drawn.  A line is a line at
// any spacing; a label has to clear the text either side of it, so the two pick
// different steps off the same ladder and the labelled ones come out heavy (see
// timeStep).
const GRID_PX  = 9
const LABEL_PX = 46

// The closest time zooms in, px a beat -- as the piano roll's -- or px a whole
// curve where it is not counted in beats
const MAXPPB = 4000

const LABELS_H = 14      // ...or the time labels under the plot, where not

const TOOLS = toolModes({
  point: 'drag selects, double-click writes a point',
  time:  'drag selects a span of time',
  draw:  'click writes a point, drag places it',
  cut:   'click writes a point on the curve, the shape unchanged',
})
const TOOL_SEL = selTables(TOOLS, (m, i) => i + 1)


// ONE breakpoint curve, filling its box, and everything done to it -- the one
// curve editor, wherever a curve is edited: a clip's (ui/kinds/curve/
// CurveEditor.vue), a Curve's or a Map's spline frame (ui/FrameSpline.vue), a
// Curve's face with room for it (CurveFace.vue).
//
// On the editor base (see docs/Clip_Kinds.md, The editor base): its VIEW is the
// piano roll's -- time across and the value up, each zoomed, scrolled and
// fitted by ui/editor/Axis.js, the wheel scrolling and Ctrl zooming, the bars
// drawn -- and a gesture on its points is CurveEdit's, with the roll's tools,
// region, clipboard and arrows.  What is here is the picture, and the parts of
// a curve's editor a roll does not have: log time, the axis labels in what the
// curve drives, a voice's play heads.
//
// Counted in BEATS where it is handed `beats`, which is a clip's curve: the
// bar ruler along the top, the snap grid of the roll, and the play region as
// the loop strip every content editor draws (`region`).  Otherwise over 0..1
// of itself, labelled underneath.
//
// It draws through a Lane (see ui/kinds/Lane.js), built per read from where the
// view is: the window it shows is what the two axes say, so every painter and
// every hit test a lane on the stack uses works here unchanged.
export default {
  name:       'CurveCanvas',
  mixins:     [editorBase, rescaling('draw')],
  components: {PanelTools},
  inject:     {panelTools: {default: null}},


  // Its tools go on the toolbar above where there is one, and on a bar of its
  // own where there is not (see ui/panelTools.js)
  provide() {return {panelTools: this.bar}},


  props: {
    points:     {type: Array, required: true},
    // Whether it has Bezier handles at all
    bezier:     {type: Boolean, default: true},
    bipolar:    {type: Boolean, default: false},
    hue:        {type: Number,  default: PHOSPHOR.cyan},
    // The time scale, bottom left: part of the picture, it changes when the
    // host says so and never on its own
    scaleLabel: {type: String,  default: ''},
    // What a value -- 0..1 up the plot -- is worth where the curve goes, and
    // how to write it (see valueText); and what the time axis reads in, where
    // it is not 0..1
    valueFmt:   {type: Function, default: null},
    timeFmt:    {type: Function, default: null},
    // One {value, vo, live} per sounding VOICE, in the curve's own t -- each
    // runs the curve on its own gate (see ui/voiceValues.js).  Its own prop,
    // and its own shallow watch, because it arrives every frame while anything
    // sounds.
    playheads:  {type: Array, default: () => []},
    // Whether the t axis is TIME.  A transfer curve's is amplitude, so there is
    // nothing there to compress logarithmically and the toggle for it would be
    // a control that means nothing.
    timed:      {type: Boolean, default: true},
    // The pointer and nothing else: no tool menu, no digits.  A Curve's or a
    // Map's shape, where the other tools were modes for nothing (Joseph,
    // 2026-10-01); a clip's editor keeps them.
    pointerOnly: {type: Boolean, default: false},
    // A host's own commands on the shape, put on the bar before Reset (see
    // FrameSpline's 2x)
    shapeTools:  {type: Array, default: () => []},
    // ...and how many beats 0..1 of the curve is, where it is a clip's: 0 is
    // none, and the axis counts the curve itself
    beats:      {type: Number,  default: 0},
    // The play region, in the curve's t: the loop strip, taken by its edges in
    // the ruler (see `region` events)
    region:     {type: Object,  default: null},
    // Whether the last point is only the FURTHEST, with room past it to draw
    // into -- a clip's curve, as long as it reaches (see CurveEdit.open) --
    // and how much of the axis the curve covers: what Fit shows, the rest
    // shaded as room
    openEnd:    {type: Boolean, default: false},
    extent:     {type: Number,  default: 1},
    // The value labels' column
    gutter:     {type: Number,  default: 34},
    // Editor prefs; the host owns them (persists per component)
    logTime:    {type: Boolean, default: false},
    snap:       {type: Boolean, default: true},
    gridDiv:    {type: Number,  default: 16},
    // How much of the axis ONE BAR is, which is what `gridDiv` divides: 1 for
    // a shape whose length is a unit of its own, 1/bars for a clip (see
    // Lane.gridStep)
    gridBase:   {type: Number,  default: 1},
    defaultPoints: {type: Array, default: () => [{t: 0, v: 0}, {t: 1, v: 1}]},
  },


  emits: ['preview', 'change', 'cancel', 'region', 'span', 'update:logTime',
    'update:snap', 'update:gridDiv'],


  data() {
    return {
      // The view, each axis as the editor base keeps it (see timeAxis): time
      // in `units` from `startT` at `scaleT` px a unit; the value counted DOWN
      // from the top, as 1 - v, from `startV` at `scaleV` px a unit.  Zero
      // until the first draw fits the curve into the box.
      scaleT:  0,
      startT:  0,
      scaleV:  0,
      startV:  0,
      // What the left button does.  NOT a pref: a curve that reopened in Erase
      // is a trap, so every open is Pointer.
      tool:    'point',
      nPicked: 0,           // what the toolbar reads of the selection
    }
  },


  watch: {
    scaleT() {this.wantDraw()},
    startT() {this.wantDraw()},
    scaleV() {this.wantDraw()},
    startV() {this.wantDraw()},

    // The echo, which is what a commit was being held for (see
    // ui/editor/echo.js).  Deep: an undo puts back only what differed, inside
    // the same array (see Patch.lean), and was never drawn (Joseph,
    // 2026-10-04).
    points: {handler() {
      this.itemEdit.echoed(0)
      this.wantDraw()
    }, deep: true},

    // A region belongs to the tool that made it
    tool() {
      this.itemEdit.sel = null
      this.cursorTo(this.toolCursor)
      this.redraw()
    },

    bipolar()    {this.wantDraw()},
    extent()     {this.wantDraw()},
    logTime()    {this.wantDraw()},
    hue()        {this.wantDraw()},
    scaleLabel() {this.wantDraw()},
    valueFmt()   {this.wantDraw()},
    snap()       {this.wantDraw()},
    gridDiv()    {this.wantDraw()},
    beats()      {this.wantDraw()},
    region:      {handler() {this.pendLoop = null; this.wantDraw()}, deep: true},
    playheads()  {this.wantPaint()},    // per frame: blit, then the heads

    // ...and the tools onto whatever bar they belong on
    tools: {immediate: true,
      handler(items) {this.bar.set('20:curve', withHelp(this, items))}},
  },


  // Not reactive: the gestures and what they have committed, the picture
  // between frames, and where the pointer is
  created() {
    this.itemEdit = new CurveEdit(this)
    this.scene    = new Scene
    this.cw = this.ch = this.vw = this.vh = 0
    this.scale    = 1
    this.raf      = null
    this.want     = null
    this.hover    = null            // {t, v} under the pointer, for the readout
    this.marks    = []              // what the overlay drew last frame
    this._ys      = null
  },


  mounted() {
    this.$refs.room.addEventListener('wheel', this.onWheel, {passive: false})
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.room)
    this.draw()
  },


  unmounted() {
    this.$refs.room?.removeEventListener('wheel', this.onWheel)
    this.ro?.disconnect()
    if (this.raf) cancelAnimationFrame(this.raf)
    this.bar.drop('20:curve')
  },


  computed: {
    // The toolbar these tools go on: the host's where there is one, else the
    // one drawn above.  A COMPUTED because `provide` reads it and that runs
    // before `created`.
    bar() {return this.panelTools ?? makeTools()},

    units()    {return 0 < this.beats ? this.beats : 1},
    barBeats() {return barBeats(this.$root.timeSig)},

    // What the editor base asks of the view (see ui/editor/editorBase.js)
    gutterW()     {return this.gutter},
    rulerH()      {return this.beats ? RULER_H : 0},
    labelsH()     {return this.beats ? 0 : LABELS_H},
    maxScale()    {return this.beats ? MAXPPB : MAXPPB * 64},
    crossBounds() {return [1, 1e6]},

    // The play region as the base's loop, in beats
    loop() {
      const r = this.region
      return r && {from: r.from * this.units, to: r.to * this.units}
    },

    mode()       {return TOOLS.find(m => m.id == this.tool) ?? TOOLS[0]},
    toolCursor() {return this.mode.cursor},


    // What this view puts on the toolbar above it, wherever that is
    tools() {
      // Whole and half bars where the axis is a clip's bars; a shape that is
      // its own length has no bar to take them from
      const div = [...this.beats ? [1, 2] : [], 4, 8, 16, 32, 64, 128]

      return [
        // What the left button does, first: it governs every gesture on the
        // curve, and its place in the list is the digit that picks it
        !this.pointerOnly && {key: 'tool', ...TOOL_SEL, iconOnly: true,
          title: `${this.mode.name} — ${this.mode.hint} (1-5)`,
          value: () => this.tool, act: v => this.tool = v},
        !this.pointerOnly && {sep: true},
        this.timed && !this.beats && {key: 'log-time', icon: 'line-chart',
          title: 'Logarithmic time display', on: () => this.logTime,
          act: () => this.$emit('update:logTime', !this.logTime)},
        {key: 'snap', icon: 'lock', title: 'Snap to grid',
          on: () => this.snap,
          act: () => this.$emit('update:snap', !this.snap)},
        {key: 'grid', choices: div, title: 'Grid size',
          labels: Object.fromEntries(div.map(d =>
            [d, d == 1 ? '1 bar' : `1/${d}`])),
          value: () => this.gridDiv,
          act: v => this.$emit('update:gridDiv', +v)},
        {sep: true},
        {key: 'fit', icon: 'ScanSquare', title: 'Fit the whole shape',
          act: () => this.fit()},
        {key: 'zoom', icon: 'search-minus', title: 'Zoom out (Ctrl-wheel)',
          act: () => this.zoom(1 / 1.25)},
        {key: 'zoom', icon: 'search-plus', title: 'Zoom in (Ctrl-wheel)',
          act: () => this.zoom(1.25)},
        {sep: true},
        {key: 'erase', icon: 'eraser', title: 'Delete the selected points',
          off: () => !this.nPicked, act: () => this.itemEdit.deleteSelected()},
        ...this.shapeTools,
        {key: 'reset', icon: 'undo', title: 'Reset to the default shape',
          act: () => this.reset()},
      ].filter(Boolean)
    },


    // Horizontal grid lines: always fractions of the value range
    hLines() {
      const out = []
      const div = levelDiv(this.gridDiv)
      for (let i = 1; i < div; i++) out.push({v: i / div})
      for (const v of TICKS) out.push({v, major: true})

      return out
    },
  },


  methods: {
    // --- the view (see ui/editor/editorBase.js) ------------------------------
    timeAxis()  {return new Axis(this.scaleT, this.startT)},
    crossAxis() {return new Axis(this.scaleV, this.startV)},

    setTime(a) {
      this.scaleT = a.scale
      this.startT = a.start
    },

    setCross(a) {
      this.scaleV = a.scale
      this.startV = a.start
    },

    crossH(h)  {return h - this.labelsH},
    xOfTime(u) {return this.gutterW + this.timeAxis().toPx(u)},
    timeOfX(x) {return this.timeAxis().toUnit(x - this.gutterW)},


    // What the view has to be able to REACH: the shape's own 0..1 box, plus
    // wherever the selected point's handles have got to (see Lane.contentOf)
    content() {
      const f = this.itemEdit.focus
      return contentOf(this.itemEdit.shown(0), f?.k ?? null, this.bezier)
    },

    timeRoom() {
      const c = this.content()
      return [c.t0 * this.units, c.t1 * this.units]
    },

    crossRoom() {
      const c = this.content()
      return [1 - c.v1, 1 - c.v0]
    },


    // The overhang over either end of the value: a point on 0 or 1 is a dot's
    // radius clear of the edge, not cut in half by it
    vpad(gh) {return Math.max(PAD, (HR + 2) / Math.max(1, gh))},

    clampCross(a, gh = this.viewH(), least = 0) {
      const [from, to] = this.crossRoom()
      return a.clamp(gh, {from, to, pad: this.vpad(gh), least})
    },

    // The value fills the height at its least, as the rows fill a roll's
    crossLeast(gh) {return Axis.least(gh, ...this.crossRoom(), this.vpad(gh))},


    // The whole shape on show: time across the width, the value up the height,
    // each with its overhang (the Fit button, a double-click on the ruler, and
    // the first draw)
    fit() {
      const gw = this.viewW(), gh = this.viewH()
      if (gw <= 0 || gh <= 0) return

      const [t0, t1] = this.timeRoom(), [c0, c1] = this.crossRoom()
      const end = this.extent < 1 ? this.extent * this.units : t1
      this.setTime(new Axis(1).fit(t0, end, gw, PAD, ...this.timeBounds(gw)))
      this.setCross(new Axis(1).fit(c0, c1, gh, this.vpad(gh)))
    },


    // The loop's edges land on the grid, in beats
    snapTo(u, e, round = Math.round) {
      const q = this.gridStep() * this.units
      return !this.snap || e && freeform(e) || !(0 < q) ? u : round(u / q) * q
    },

    loopMin() {return this.gridStep() * this.units || 1e-3},

    setLoop(loop, desc) {
      const u = this.units
      this.pendLoop = loop
      this.$emit('region', {from: loop.from / u, to: loop.to / u}, desc)
    },

    gridStep() {return this.gridBase / Math.max(1, this.gridDiv)},


    // Where the curve is drawn: between the value labels and the scrollbar,
    // the ruler and the time labels
    plot() {
      return {x: this.gutterW, y: this.rulerH, w: this.vw - this.gutterW,
        h: this.crossH(this.vh) - this.rulerH}
    },


    // The curve's geometry as the view stands NOW (see ui/kinds/Lane.js): the
    // window it shows is what the two axes say.  Rebuilt per read, so a handler
    // works against one snapshot of it.
    laneOf() {
      const r = this.plot()
      const u = this.units
      const t = this.timeAxis(), c = this.crossAxis()
      const v1 = 1 - c.start

      return new Lane({rect: r, ...this.itemEdit.drawn(0), bezier: this.bezier,
        view: {t0: t.start / u, t1: (t.start + t.span(r.w)) / u,
          v0: v1 - c.span(r.h), v1},
        logTime: this.logTime, snap: this.snap, gridDiv: this.gridDiv,
        gridBase: this.gridBase})
    },


    // --- what CurveEdit asks of the view (see ui/editor/ItemEdit.js) ---------
    items() {return this.points},


    mapOf() {return CurveUI.mapOf(this.laneOf())},


    commit([e], desc) {this.$emit('change', {points: e.now, prev: e.was, desc})},
    preview([e])      {this.$emit('preview', clonePoints(e.now))},


    // ...and what a host's time buttons act on, which changes with it (see
    // timeSpan)
    redraw() {
      this.nPicked = this.itemEdit.count()
      this.$emit('span', this.timeSpan())
      this.wantDraw()
    },


    // The span the Select tool marked out, else from the first selected point
    // to the last -- in the curve's t, as the region is
    timeSpan() {
      const ie = this.itemEdit, s = ie.sel
      if (s?.time) return {t0: s.t0, t1: s.t1}

      const ts = ie.picks(0).map(k => ie.now(0)[k].t)
      if (!ts.length) return null

      const t0 = Math.min(...ts), t1 = Math.max(...ts)
      return t0 < t1 ? {t0, t1} : null
    },


    // The span and the selection gone, after a host's edit has moved the time
    // they named
    clearSpan() {
      this.itemEdit.sel = null
      this.itemEdit.clearPicks()
    },


    pasteAt() {return this.hover?.t ?? 0},
    message(text) {this.$root.message(text)},


    // --- the pointer -----------------------------------------------------------
    // Client -> the CSS px everything is drawn in
    px(e) {
      const r = this.$refs.canvas.getBoundingClientRect()
      return (e.clientX - r.left) * (this.cw / r.width)
    },

    py(e) {
      const r = this.$refs.canvas.getBoundingClientRect()
      return (e.clientY - r.top) * (this.ch / r.height)
    },


    onDown(e) {
      if (isRemove(e)) return               // the right button: contextmenu

      e.preventDefault()
      this.$refs.room.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.root.focus()

      const x = this.px(e), y = this.py(e)

      // The scrollbars, the middle button's pan and the ruler (see
      // ui/editor/editorBase.viewDown)
      if (this.viewDown(e, x, y)) return

      this.itemEdit.down(e, x, y, 0)
      this.cursorTo(this.cursor(this.itemEdit.drag))
    },


    cursor(d) {
      const mode = d?.mode
      if (mode == 'move' || mode == 'handle' || mode == 'bend') return 'move'
      if (mode == 'sel') return ItemEdit.edgeCursor(d)
      if (mode == 'band' || mode == 'create') return 'crosshair'
      return this.toolCursor
    },


    onMove(e) {
      const x = this.px(e), y = this.py(e)
      const d = this.drag

      this.readout(x, y, e)
      if (this.itemEdit.move(e, x, y)) {
        const s = this.itemEdit.drag
        if (s.mode == 'sel') this.cursorTo(ItemEdit.edgeCursor(s))
        return
      }

      if (d) return this.viewMove(d, x, y, e)

      const ruler = this.hoverRuler(x, y)
      if (ruler) return this.cursorTo(ruler.cursor)

      // What the pointer would take, lit -- only under a tool that takes one
      const ie = this.itemEdit
      if (ie.hover(this.tool == 'point' ? 0 : -1, x, y)) this.wantDraw()

      const edge = ie.selEdge(0, x, y)
      this.cursorTo(edge ? ItemEdit.edgeCursor(edge) :
        ie.hot && this.toolCursor)
      this.wantPaint()
    },


    onUp() {
      const d = this.drag
      this.drag = null

      if (this.itemEdit.drag) return this.itemEdit.up()
      if (d) this.viewUp(d)
    },


    onLeave() {
      if (this.drag || this.itemEdit.drag) return
      this.hover = null
      if (this.itemEdit.hover(-1)) this.wantDraw()
      this.wantPaint()
    },


    // Esc, or a capture lost without a release: nothing committed, and what
    // was heard on the way put back
    cancel() {
      this.drag = null
      if (this.itemEdit.cancel()) this.$emit('cancel')
      this.cursorTo('')
      this.wantDraw()
    },


    // Double-click: the ruler fits, and on the curve it is the Pointer's --
    // handles on a point, a segment straightened, a point written on nothing
    onDblClick(e) {
      const x = this.px(e), y = this.py(e)
      e.preventDefault()

      if (y < this.rulerH) return this.fit()
      if (this.tool == 'point') this.itemEdit.dbl(e, x, y, 0)
    },


    // The right button REMOVES what is under it: the point, or the one a
    // handle belongs to -- and the selection with it, where it is in one
    onContext(e) {
      e.preventDefault()
      e.stopPropagation()

      const ie  = this.itemEdit
      const x   = this.px(e), y = this.py(e)

      const hit = ie.hit(0, x, y)
      if (!hit || hit.part == 'bend') return

      if (!ie.pickedIn(0).has(hit.k)) ie.setPicks(0, new Set([hit.k]))
      ie.deleteSelected()
    },


    onKey(e) {
      // A field inside the view keeps its own keys: Backspace in the grid-size
      // box is a character, not a breakpoint (see ui/keys.js)
      if (typing(e.target)) return

      // The tool digits, as the roll's (see ui/editor/tools.toolModes)
      const i = +e.key - 1
      if (!this.pointerOnly && 0 <= i && i < TOOLS.length && !ctrlKey(e)) {
        e.preventDefault()
        e.stopPropagation()
        return this.tool = TOOLS[i].id
      }

      if (e.key == 'Escape' && (this.drag || this.itemEdit.drag)) {
        e.preventDefault()
        e.stopPropagation()
        return this.cancel()
      }

      // The play region onto the selected time, as the roll's loop
      const s = this.timeSpan()
      if (ctrlKey(e) && (e.key == 'l' || e.key == 'L') && this.region) {
        e.preventDefault()
        e.stopPropagation()
        if (s) this.$emit('region', {from: s.t0, to: s.t1}, 'set loop region')
        return
      }

      this.itemEdit.key(e)
    },


    reset() {
      const was = this.itemEdit.now(0)
      this.itemEdit.focus = null
      this.itemEdit.commit(0, clonePoints(this.defaultPoints), was, 'reset curve')
      this.itemEdit.clearPicks()
    },


    // What the pointer is over, as the corner reads it -- where a drag would
    // LAND rather than where the mouse is, both snaps the gesture's own
    readout(x, y, e) {
      const L = this.laneOf()
      const free = e && freeform(e)
      this.hover = {t: free ? L.tOf(x) : L.snapT(L.tOf(x)), v: L.vOf(y)}
    },


    // --- drawing -----------------------------------------------------------------
    wantDraw() {this.want = 'draw'; this.queue()},
    wantPaint() {this.want ||= 'paint'; this.queue()},

    queue() {
      if (this.raf) return

      this.raf = requestAnimationFrame(() => {
        const want = this.want
        this.raf  = null
        this.want = null
        if (want == 'draw') this.draw()
        else if (want) this.paint()
      })
    },


    // The picture, rebuilt: what changes with the shape, the view or a
    // setting.  Drawn in CSS px on a bitmap at the display's resolution (see
    // ui/Canvas.fitCanvas); a box with no size draws nothing, and the observer
    // fires again when it has one.
    draw() {
      const c = this.$refs.canvas
      if (!c) return

      const {w, h, scale} = fitCanvas(c)
      if (!w || !h) return

      this.scale = scale
      this.cw = w
      this.ch = h
      this.vw = w - SB
      this.vh = h - SB

      if (!this.scaleT || !this.scaleV) this.fit()
      this.rescale(this.vw, this.vh)
      this.clampView(this.vw, this.vh)

      const ctx = this.scene.begin(c, scale).ctx
      this.renderScene(ctx, w, h)
      this.paintBars(ctx, w, h)
      this.paint(null)
    },


    renderScene(ctx, w, h) {
      const r = this.plot()
      const L = this.laneOf()

      ctx.clearRect(0, 0, w, h)
      paintPlot(ctx, {x: 0, y: 0, w, h})

      ctx.save()
      ctx.beginPath()
      ctx.rect(r.x, r.y, r.w, r.h)
      ctx.clip()

      // Past either end of the curve it holds its last value, which is what
      // the DSP does -- shaded, since nothing there can be edited.  Past an
      // open end is room, shaded the same: what is drawn there is new length.
      paintHold(ctx, L, r)
      if (this.extent < 1) {
        const x = Math.max(r.x, L.xOf(this.extent))
        ctx.fillStyle = T.hold
        ctx.fillRect(x, r.y, r.x + r.w - x, r.h)
      }

      const ys = this.hLines.map(g => ({y: L.yOf(g.v), major: g.major}))

      if (this.beats) {
        paintGrid(ctx, r, [], ys)
        paintTimeGrid(ctx, {xOf: u => this.xOfTime(u), start: this.startT,
          ppb: this.scaleT, x0: r.x, x1: r.x + r.w, y0: r.y, y1: r.y + r.h,
          snap: this.barBeats / Math.max(1, this.gridDiv), bar: this.barBeats})
      } else paintGrid(ctx, r, this.derivedXs(L), ys)

      if (this.bipolar) paintZero(ctx, L, r)

      this._ys = sampleBuf(r.w, this._ys)
      const arg = {lane: L, rect: r, hue: this.hue, bipolar: this.bipolar,
        buf: this._ys, picked: L.picked}
      CurveUI.body(ctx, arg)
      CurveUI.handles(ctx, arg)

      this.itemEdit.paintSel(ctx)
      ctx.restore()

      this.drawRuler(ctx, w)
      this.drawLoop(ctx, r.x + r.w, r.y + r.h)

      // The axis labels, where the heavy grid lines are
      paintLabels(ctx, L, r, {l: this.gutterW, b: this.labelsH},
        v => this.valueText(v), this.timeFmt, 0,
        this.logTime ? null : this.gridTs(L, LABEL_PX))
      paintScale(ctx, this.vh, this.scaleLabel)
    },


    // What moves every frame -- the play heads and the corner readout -- over
    // the picture.  The strips the last frame wrote in are put back, not the
    // whole of it, unless `regions` is null: after a rebuild.
    paint(regions = []) {
      const c = this.$refs.canvas
      if (!c?.width || !c.height) return

      const ctx = c.getContext('2d')
      this.scene.blit(ctx, regions && [...regions, ...this.marks])
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      const r    = this.plot()
      const L    = this.laneOf()
      const next = []

      ctx.save()
      ctx.beginPath()
      ctx.rect(r.x, r.y, r.w, r.h)
      ctx.clip()

      for (const m of this.playheads) {
        const x = L.xOf(m.value)
        paintHead(ctx, r, x, m.vo, m.live, this.hue)
        next.push(devRect(c, {x: Math.floor(x) - 2, y: r.y, w: 5, h: r.h},
          this.scale))
      }

      ctx.restore()
      next.push(devRect(c, paintHover(ctx, r, {l: this.gutterW},
        this.hoverText()), this.scale))

      this.marks = next
    },


    // The step the time grid is DRAWN at, in the curve's t: the grid's own
    // division (Lane.gridStep) doubled until the lines are at least `minPx`
    // apart.  It has to follow the zoom in both directions, and stop at the
    // division itself going in (Joseph, 2026-09-20).
    timeStep(L, minPx) {
      const span = L.view.t1 - L.view.t0
      const fine = L.gridStep
      if (!(0 < span) || !(0 < L.rect.w) || !(0 < fine)) return 0

      const want = span * minPx / L.rect.w
      let step = fine
      while (step < want) step *= 2

      return step
    },


    // The t of every grid line on show, coarsest first so `major` wins where
    // the two land together
    gridTs(L, minPx) {
      const step = this.timeStep(L, minPx)
      if (!(0 < step)) return []

      const t0  = L.rawT(L.rect.x), t1 = L.rawT(L.rect.x + L.rect.w)
      const out = []

      for (let i = Math.ceil(Math.min(t0, t1) / step - 1e-9);
        i * step <= Math.max(t0, t1) + 1e-9; i++) out.push(i * step)

      return out
    },


    // Grid lines derived from the value grid, in the curve's own t -- which is
    // what carries the log-time warp.  Log time keeps the fixed fifths: the
    // warp makes a uniform step in t a non-uniform one on screen, so "far
    // enough apart to read" is not one answer for the whole axis.
    derivedXs(L) {
      const out = []

      if (this.logTime) {
        for (let i = 1; i < this.gridDiv; i++)
          out.push({x: L.xOf(i / this.gridDiv)})
        for (const t of TICKS) out.push({x: L.xOf(t), major: true})

        return out
      }

      const major = new Set(this.gridTs(L, LABEL_PX).map(t => t.toFixed(9)))

      for (const t of this.gridTs(L, GRID_PX))
        out.push({x: L.xOf(t), major: major.has(t.toFixed(9))})

      return out
    },


    // What a value is worth, for the axis and for the readout -- one answer, so
    // they cannot disagree.  `valueFmt` where the host knows what the curve
    // drives; otherwise the value itself, 0..1 or -1..1 as the curve is read.
    valueText(v) {
      if (this.valueFmt) return this.valueFmt(v)
      return (this.bipolar ? v * 2 - 1 : v).toFixed(2)
    },


    // The corner readout: the handle mode leads it, that being the one thing on
    // screen whose state is not visible from the shape itself
    hoverText() {
      if (!this.hover) return ''

      const f    = this.itemEdit.focus
      const p    = f && this.bezier ? this.itemEdit.shown(0)[f.k] : null
      const mode = p ? handleMode(p) : null
      const t    = this.timeFmt ? this.timeFmt(this.hover.t)
        : this.hover.t.toFixed(2)

      return `${mode ? mode + '   ' : ''}t ${t}  v ${this.valueText(this.hover.v)}`
    },
  },
}
</script>


<template lang="pug">
.curve-canvas(ref="root", tabindex="0", @keydown="onKey")
  //- A bar of its own ONLY where there is no toolbar above to put its tools on
  //- (see ui/panelTools.js).  The host's slot leads it, because what it holds
  //- acts on the whole shape -- loading one, saving one -- and that is what
  //- leads every panel toolbar (see ui/PanelFile.vue).
  .cc-bar.panel-bar(v-if="!panelTools")
    .cc-tools
      slot(name="tools")
    PanelTools(lead)
    PanelTools
  .cc-room(ref="room",
    @pointerdown="onDown",
    @pointermove="onMove",
    @pointerup="onUp",
    @pointercancel="cancel",
    @lostpointercapture="onUp",
    @pointerleave="onLeave",
    @dblclick="onDblClick",
    @contextmenu="onContext")
    canvas(ref="canvas")
</template>


<style lang="stylus">
.curve-canvas
  display flex
  flex-direction column
  flex 1
  min-height 0
  min-width 0
  outline none
  background var(--canvas-bg)

  .cc-bar
    gap 4px
    padding 4px
    border-bottom 1px solid var(--bar-edge)

    .cc-tools
      display flex
      align-items center
      gap 4px

  .cc-room
    flex 1
    min-height 0
    position relative
    touch-action none

    canvas
      width 100%
      height 100%
      display block
</style>
