<script>
import {sampleCurve, timeWarp, timeUnwarp, handleMode, pointsOf, SMAX,
  MAX_POINTS} from '../algo/CurveShape.js'
import PanelTools   from './PanelTools.vue'
import {makeTools, withHelp} from './panelTools.js'
import {zAxis, thumbOf} from './curveZoom.js'
import {voicePen, soloColor, accent, PHOSPHOR} from './voiceColor.js'
import {typing}     from './keys.js'
import {wheelAct, wheelPx, NOTCH, freeform, isPrimary, isPan, isRemove,
  extend, ctrlKey} from './pointer.js'

// Default margins.  A host that stacks editors on one shared axis passes its
// own (see components/AutomationEditor.vue): the ruler and the readouts are the
// stack's, drawn once, so a lane in it keeps only the plot.
const MARGINS = {l: 34, r: 14, t: 12, b: 26}
const HR    = 5         // point handle radius (px), at `handles` 1
const CR    = 4         // curvature handle radius (px), likewise
const BR    = 3.5       // Bezier handle radius, likewise
// How far a fresh pair of Bezier handles reaches, as a fraction of the shorter
// neighbouring span.  A third is the length that makes a cubic exactly the
// straight line it started from, so anything less is visibly a bend and anything
// more overshoots before it has been touched.
const BLEN  = 1 / 3
const EPS   = 1e-4      // min t gap / flat-segment threshold
const NO_BARS = {h: false, v: false}    // a stacked lane's, always (see bars)
const TICKS = [0, 0.25, 0.5, 0.75, 1]   // labelled axis marks
const SB    = 9         // scrollbar thickness (px)
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Wheel zoom: exponential in wheel distance, held at the pointer.  The rate and
// the deltaMode normalization are the Automation editor's, so one notch means
// the same everywhere (see components/AutomationEditor.vue); the window
// arithmetic is in ui/curveZoom.js.
const ZOOM  = 0.002
// How far one wheel notch scrolls the window, as a fraction of it
const PAN   = 0.15



// Reusable breakpoint-curve editor.  Operates purely on a `points` array
// ([{t, v, c}], t/v in 0..1, c the curvature of the segment starting at each
// point); it owns no engine state.  Drag points to move, drag a segment's
// midpoint handle to bend it, click empty space to add, right-click/Del to
// remove.  Emits `preview` (working shape, live during a drag) and `change`
// (committed shape + previous) so a host can persist/undo however it likes.
//
// A point may carry cubic Bezier handles instead of leaning on `c`, and the two
// forms live side by side for good (see algo/CurveShape.js).  They belong to the
// SELECTED point and are drawn only there -- a shape with a dozen points would
// otherwise be a thicket -- and:
//
//  - Alt-drag a point to give it a symmetric pair and pull them out.
//  - Drag a handle to move it; its opposite follows the mode the pair is in.
//  - Right-click a handle to cycle that mode: symmetric, smooth, corner, off.
//
// The MODE is what decides whether the two move together -- a filled dot is
// SYMMETRIC (the opposite mirrors it exactly), a hollow one is SMOOTH (the
// opposite stays in line but keeps its own length), a square is a CORNER
// (independent) -- and it is STORED on the point, so it only changes when it is
// cycled.  Inferring it from the handles read well but edited badly: a corner
// dragged near collinear silently became smooth, and from then on moving one
// handle moved the other (see algo/CurveShape.handleMode).
//
// SHIFT is selection: shift-click toggles a point in and out of the group,
// shift-drag on empty space bands one, and a plain drag on any grouped point
// moves the whole group -- Delete removes it.  The mouse wheel zooms both axes
// around the pointer, the middle button pans, and the toolbar's magnifier puts
// the whole shape back.
export default {
  name:       'CurveEditor',
  components: {PanelTools},
  inject:     {panelTools: {default: null}},


  // Its tools go on the toolbar above where there is one, and on a bar of its
  // own where there is not -- and that bar is a HOST like any other, so they are
  // declared once and rendered by one component either way (see
  // ui/panelTools.js).
  provide() {return {panelTools: this.bar}},


  props: {
    points:        {type: Array,   required: true},
    bipolar:       {type: Boolean, default: false},
    name:          {type: String,  default: 'curve'},
    scaleLabel:    {type: String,  default: ''},
    readonly:      {type: Boolean, default: false},
    // One `{value, vo, live}` per sounding voice (see voiceValues)
    playheads:     {type: Array,   default: () => []},
    // A single head, in this curve's own t -- what a host with one of them
    // passes instead of building marks for it.  A number prop diffs for free
    // and allocates nothing, which is what keeps a stack of lanes from
    // repainting every time anything else in its dialog re-renders; the marks
    // above are a fresh array each frame and so always read as changed.
    pos:           {type: Number,  default: null},
    defaultPoints: {type: Array,
      default: () => [{t: 0, v: 0, c: 0}, {t: 1, v: 1, c: 0}]},
    // Whether the t axis is TIME.  A transfer curve's is amplitude, so there is
    // nothing there to compress logarithmically and the toggle for it would be a
    // control that means nothing (see ui/FrameSpline.vue).
    timeAxis:      {type: Boolean, default: true},
    // Editor prefs; the host owns them (persists per component)
    logTime:       {type: Boolean, default: false},
    snap:          {type: Boolean, default: true},
    gridDiv:       {type: Number,  default: 16},

    // --- Stacked on a shared axis (see MARGINS) -----------------------------
    margins:   {type: Object,   default: () => MARGINS},
    // A lane in a stack: the host owns the toolbar, the window and the wheel --
    // and this editor owns no view of its own, so it can never scroll or zoom
    // out of step with the lane beside it (see bars).
    //
    // No Bezier either.  A handle is an OFFSET from its point and reaches up to
    // a whole axis away, so on a row a few dozen px tall it belongs outside the
    // lane -- which is nowhere: the canvas is the row.  A lane bends a segment
    // with its `c` dot, which is ON the curve and so always in the box.  Shapes
    // that already hold handles still draw and still play; they are edited
    // where there is room for them (Joseph, 2026-09-03).
    bare:      {type: Boolean,  default: false},
    // The slice of the t axis on show, for a host that draws a window of it: an
    // Automation lane sits on the song's timeline, zoomed and scrolled, and is
    // itself shorter or longer than what that window covers.  Past 1 the curve
    // holds its last value, which is exactly what the DSP does, so a lane that
    // ends inside the window draws its own hold and needs nothing else.
    axis:      {type: Object,   default: () => ({start: 0, end: 1})},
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
    // The phosphor the shape is drawn in, which is the HOST's: the same editor
    // is a Curve's cyan and a Map's gold (see voiceColor.js)
    hue:       {type: Number,   default: PHOSPHOR.cyan},
  },


  emits: ['preview', 'change', 'hover', 'update:logTime', 'update:snap',
    'update:gridDiv'],


  // What the TOOLBAR needs to know, and nothing else: whether the wheel has
  // zoomed in, and how many points are selected.  The window and the selection
  // themselves are not reactive -- both are rewritten per pointer move -- and
  // none of that should re-render anything, since this editor draws by hand
  // (see created).  Every write to either goes through a setter that keeps
  // these in step and redraws, which is also what stops a path from quietly
  // forgetting to.
  data() {return {zoomed: false, nPicked: 0}},


  // Every one of these arrives from the host, and a stack of lanes takes several
  // of them together -- one turn of the wheel moves the window, the grid and the
  // region on all of them at once -- so what they ask for is a draw next frame
  // rather than a draw each (see wantDraw).
  watch: {
    // The host has caught up, so the committed copy is no longer needed.  The
    // group is by index, so whatever no longer exists leaves it.
    points: {handler() {
      this.pending = null
      // The group is by index, so whatever no longer exists leaves it
      this.pickSet(new Set([...this.picked].filter(i => i < this.points.length)))
      this.wantDraw()
    }, deep: true},
    bipolar()    {this.wantDraw()},
    logTime()    {this.wantDraw()},
    scaleLabel() {this.wantDraw()},
    snap()       {this.wantDraw()},
    gridDiv()    {this.wantDraw()},
    gridLines()  {this.wantDraw()},
    margins:     {handler() {this.resize()}, deep: true},
    axis:        {handler() {this.wantDraw()}, deep: true},
    loop:        {handler() {this.wantDraw()}, deep: true},
    playheads()  {this.wantPaint()},   // per-frame: blit cache + playheads
    pos()        {this.wantPaint()},
    hoverT()     {this.wantPaint()},

    // ...and the tools onto whatever bar they belong on.  Keyed so they sit
    // left of what a host's own views add (see ui/panelTools.js).
    tools: {immediate: true,
      handler(items) {this.bar.set('20:curve', withHelp(this, items))}},
  },


  // Not reactive: the shape committed but not yet echoed back (see commit), the
  // frame a draw is waiting on, the per-pixel sample buffer (see samples), the
  // selection, and the zoom window -- everything here redraws by hand.
  created() {
    this.pending  = null
    this.raf      = null
    this.want     = null
    this._ys      = null
    this.selected = null
    this.picked   = new Set()   // the grouped points, by index
    this.zwin     = null        // {t0, t1, v0, v1}, null = the whole content
    this.free     = false       // Alt held: this gesture ignores the snap
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(this.$refs.root)
    this.resize()
  },


  unmounted() {
    this.ro?.disconnect()
    if (this.raf) cancelAnimationFrame(this.raf)
    this.bar.drop('20:curve')
  },


  computed: {
    // The toolbar these tools go on: the host's where there is one, else the
    // one drawn below.  A COMPUTED because `provide` reads it and that runs
    // before `created` -- and cached, so it is one registry and not one per
    // read (nothing reactive is in it).
    bar() {return this.panelTools ?? makeTools()},


    // Handle radii as drawn.  What can be GRABBED is a separate, fixed reach
    // (see hitPoint): small dots must not be hard to catch.
    pointR() {return HR * this.handles},
    curveR() {return CR * this.handles},


    // What this editor puts on the toolbar above it, wherever that is (see
    // ui/panelTools.js).  Its own bar when there is nowhere to put them.
    tools() {
      if (this.bare) return []

      return [
        this.timeAxis && {key: 'log-time', icon: 'line-chart',
          title: 'Logarithmic time display', on: () => this.logTime,
          act: () => this.$emit('update:logTime', !this.logTime)},
        {key: 'snap', icon: 'plus-square-o', title: 'Snap to grid',
          on: () => this.snap,
          act: () => this.$emit('update:snap', !this.snap)},
        {key: 'grid', choices: [4, 8, 16, 32, 64, 128], title: 'Grid size',
          labels: Object.fromEntries([4, 8, 16, 32, 64, 128]
            .map(d => [d, `1/${d}`])),
          value: () => this.gridDiv,
          act: v => this.$emit('update:gridDiv', +v)},
        {sep: true},
        {key: 'fit', icon: 'search-minus', title: 'Fit the whole shape',
          off: () => !this.zoomed, act: () => this.fit()},
        {key: 'erase', icon: 'eraser', title: 'Delete the selected points',
          off: () => !this.canErase, act: () => this.removePicked()},
        {key: 'reset', icon: 'undo', title: 'Reset to the default shape',
          act: () => this.reset()},
      ].filter(Boolean)
    },


    // Whether the erase tool has anything to act on.  Reactive, so the button
    // is dead until something is selected -- which is also what says the
    // selection is a thing the toolbar knows about.
    canErase() {return 0 < this.nPicked},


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
    // The last shape the host has been TOLD about, which is what the next edit
    // starts from and what abandoning a drag goes back to.
    //
    // Not `points` outright: a commit is a worker round trip, so the prop still
    // holds the shape from before the last edit for a frame or more.  Cloning
    // `points` to edit -- which every one of these used to do -- silently threw
    // the last edit away if the two came in quick succession, and could index
    // past the end of it where that edit had added a point (see commit).
    settled() {return this.pending ?? this.points},


    // The shape to render/hit-test: the live working copy while dragging, then
    // the one just committed until the host's `points` catches up with it.
    // A method (not a computed) so it re-reads the non-reactive drag state
    // every draw — a cached computed froze the curve mid-drag.
    shape() {return this.drag?.working ?? this.settled()},


    // The plot rect within the canvas buffer.  The scrollbars, where there are
    // any, take a strip off the right and the bottom of it -- inside the plot
    // rather than outside, so nothing about the margins the host chose changes
    // when a zoom appears.
    rect() {
      const c = this.$refs.canvas
      const m = this.margins
      const s = this.bars()

      return {x: m.l, y: m.t,
        w: c.width  - m.l - m.r - (s.v ? SB : 0),
        h: c.height - m.t - m.b - (s.h ? SB : 0)}
    },


    // What the editor DRAWS over, which is not what it maps over.  Normally the
    // plot: the margins hold the axis labels, and past them is whatever the host
    // put there.
    //
    // In a stack it is the full height of the canvas.  The space between two
    // lanes belongs to the lanes -- the background, the grid, the cursor and the
    // play head run through it, so the stack reads as one picture rather than a
    // row of boxes, a point or its selection ring at 0 or 1 is drawn whole
    // instead of sliced by the canvas edge, and a band select can start in it.
    //
    // The value RANGE is untouched: 0..1 is still the plot rect (see rect), so
    // nothing can be drawn or dragged into that space -- it is margin that is
    // painted, not axis.
    box() {
      const r = this.rect()
      if (!this.bare) return r
      return {x: r.x, y: 0, w: r.w, h: this.$refs.canvas.height}
    },


    // What the view has to be able to REACH: the shape's own 0..1 box, plus
    // wherever the selected point's handles have got to.
    //
    // Bezier handles are not restricted to their segment (Joseph, 2026-09-02):
    // one dragged past it used to be clamped, which kept the drawn handle and
    // the curve in agreement but made the gesture fight back.  Unrestricted, a
    // handle can be somewhere the 0..1 box does not cover -- so the box GROWS
    // to include it and the view scrolls over that instead.  The format's own
    // limit is what bounds it: an offset is at most 1 either way (see
    // CurveShape.handleOf), so the content can never exceed -1..2.
    //
    // The evaluator clamps a control point into its segment as it reads it, so
    // the shape stays a function of t whatever the handle says -- which means a
    // handle dragged well past its neighbour stops changing the curve.  That is
    // the trade: reachable and honest about where it is, rather than pinned.
    content() {
      const box = {t0: 0, t1: 1, v0: 0, v1: 1}
      const sel = this.shape()[this.selected]

      for (const side of ['out', 'in']) {
        const at = sel && this.handleAt(sel, side)
        if (!at) continue

        box.t0 = Math.min(box.t0, at.t)
        box.t1 = Math.max(box.t1, at.t)
        box.v0 = Math.min(box.v0, at.v)
        box.v1 = Math.max(box.v1, at.v)
      }

      return box
    },


    // ...and the part of it on show: the zoom window where there is one, and
    // otherwise the SHAPE's own box and not the content.
    //
    // Which is the difference between resizing the plot and rescaling it
    // (Joseph, 2026-09-02).  Defaulted to the content, a handle dragged off the
    // top shrank the whole curve to fit it in -- the shape moved because
    // something beside it did.  The scale is the shape's, the content is what
    // the scrollbars scroll over, and a handle out there is reached by
    // scrolling to it (see bars).
    //
    // Everything that maps between data and pixels goes through this, so no
    // gesture code knows the editor zooms or scrolls at all.
    view() {return this.zwin ?? {t0: 0, t1: 1, v0: 0, v1: 1}},


    // Which scrollbars there are: one per axis whose view is a proper part of
    // the content.  Measured off the two rather than off a flag, so the bar
    // that appears when a handle leaves the box appears for the same reason the
    // zoom's does.
    //
    // NEVER in a stacked lane, whatever it holds.  A bar is drawn INSIDE the
    // plot (see rect), so one appearing takes 9px off that lane's width alone --
    // and a lane a few px narrower than the ruler above it maps every position
    // to a slightly different x, which is a shape that visibly disagrees with
    // the timeline and with the lane under it.  The stack owns the window; a
    // lane in it has no view of its own to scroll, so it cannot acquire one.
    bars() {
      if (this.bare) return NO_BARS
      const c = this.content(), v = this.view()

      return {h: EPS < (c.t1 - c.t0) - (v.t1 - v.t0),
        v: EPS < (c.v1 - c.v0) - (v.v1 - v.v0)}
    },


    // t (0..1) <-> normalized x (0..1) across the visible axis.  Either end of
    // the axis may fall outside 0..1, which is a window showing more than the
    // curve; the canvas clips whatever lands outside it.  The log-time warp is
    // a display aid for a whole axis -- a Curve's own editor -- and is not
    // combined with a window.
    tNorm(t) {
      const a = this.axis
      return ((this.logTime ? timeWarp(t) : t) - a.start) / (a.end - a.start)
    },

    normT(n) {
      const a = this.axis
      const t = a.start + n * (a.end - a.start)
      return this.logTime ? timeUnwarp(t) : t
    },


    // The drawn curve's y for every pixel column, in one pass.  tOf/yOf are
    // inlined rather than called: both build a rect object, and this is the one
    // loop in the editor that runs per pixel rather than per point.  The buffer
    // is kept and reused -- it is scratch for one draw, never read after it.
    samples(pts, r) {
      const n = Math.max(1, Math.floor(r.w))
      if (this._ys?.length != n + 1) this._ys = new Float64Array(n + 1)

      const ys   = this._ys
      const a    = this.axis
      const span = a.end - a.start
      const warp = this.logTime
      const z    = this.view()
      const ztw  = z.t1 - z.t0
      const zvw  = z.v1 - z.v0

      for (let px = 0; px <= n; px++) {
        const u = a.start + (z.t0 + (px / r.w) * ztw) * span
        const t = clamp(warp ? timeUnwarp(u) : u, 0, 1)
        ys[px] = r.y + (1 - (sampleCurve(pts, t) - z.v0) / zvw) * r.h
      }

      return ys
    },


    // The view sits between the normalized axis and the pixels, so every reader
    // and every writer of a position picks it up here and none of the gesture
    // code knows the editor zooms or scrolls at all
    xOf(t) {
      const r = this.rect(), z = this.view()
      return r.x + (this.tNorm(t) - z.t0) / (z.t1 - z.t0) * r.w
    },

    yOf(v) {
      const r = this.rect(), z = this.view()
      return r.y + (1 - (v - z.v0) / (z.v1 - z.v0)) * r.h
    },

    // Unclamped, and clamped into the shape's own range: a handle may be
    // dragged outside 0..1 and a POINT may not (see content)
    rawV(y) {
      const r = this.rect(), z = this.view()
      return z.v0 + (1 - (y - r.y) / r.h) * (z.v1 - z.v0)
    },

    vOf(y) {return clamp(this.rawV(y), 0, 1)},

    // Where the pointer is on the axis, and the same clamped into the curve.
    // The two differ only for a view wider than the curve, where past its ends
    // there is a position but nothing of the curve at it.
    rawT(x) {
      const r = this.rect(), z = this.view()
      return this.normT(z.t0 + (x - r.x) / r.w * (z.t1 - z.t0))
    },

    tOf(x)  {return clamp(this.rawT(x), 0, 1)},


    // Client -> canvas-buffer coords (rect may be CSS-scaled)
    ex(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.width / r.width)
    },


    ey(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.height / r.height)
    },


    // Handles come along, and so does the skew.  EVERY optional field has to be
    // listed here: a drag's working copy is made by this, so one left out is a
    // field the shape loses the moment anything is dragged -- it draws while the
    // pointer is down, off the working copy, and comes back without it on
    // release.  Copied rather than shared, since a drag mutates the working
    // shape in place and a handle held by reference would edit the committed one
    // under it.
    clone(pts) {
      return pts.map(p => {
        const q = {t: p.t, v: p.v, c: p.c || 0}
        if (p.s)    q.s    = p.s
        if (p.out)  q.out  = {t: p.out.t, v: p.out.v}
        if (p.in)   q.in   = {t: p.in.t,  v: p.in.v}
        if (p.mode) q.mode = p.mode
        return q
      })
    },


    // --- Bezier handles -------------------------------------------------------
    // Where a handle sits on the axis, which is its point plus its offset
    handleAt(p, side) {
      const h = p[side]
      return h && {t: p.t + h.t, v: p.v + h.v}
    },


    // Only the selected point's, since only those are drawn
    hitHandle(x, y) {
      const pts = this.shape()
      const i   = this.selected
      if (this.bare || i == null || !pts[i]) return null

      for (const side of ['out', 'in']) {
        const at = this.handleAt(pts[i], side)
        if (at && Math.hypot(x - this.xOf(at.t), y - this.yOf(at.v)) < BR + 5)
          return {index: i, side}
      }

      return null
    },


    // How far a fresh handle reaches: into its own segment, which is the length
    // that makes a cubic exactly the straight line it started from
    reach(pts, i, side) {
      const n = pts.length - 1
      if (side == 'out') return i < n ? pts[i + 1].t - pts[i].t : 0
      return i ? pts[i - 1].t - pts[i].t : 0
    },


    // Both of a point's handles held to the FORMAT's range and nothing tighter:
    // an offset is at most 1 either way (see CurveShape.handleOf).
    //
    // They used to be clamped into their own segment, because past its end t(s)
    // folds back and the shape stops being a function -- but the evaluator
    // clamps a control point as it READS it, so that invariant was already
    // safe, and enforcing it here only made the handle fight the pointer and
    // sometimes put it somewhere unreachable (Joseph, 2026-09-02).  The cost,
    // stated: a handle dragged past its neighbour goes where it is put and
    // stops changing the curve.
    fitHandles(pts, i) {
      for (const side of ['out', 'in']) {
        const h = pts[i][side]
        if (!h) continue

        h.t = clamp(h.t, -1, 1)
        h.v = clamp(h.v, -1, 1)
      }
    },


    // One handle set, with its opposite following the mode the pair is in --
    // which is what keeps a smooth join smooth while it is dragged.  The mode is
    // passed in and held for the whole gesture rather than re-read per move (see
    // onMove).
    setHandle(pts, i, side, off, mode) {
      const p     = pts[i]
      const other = side == 'out' ? 'in' : 'out'

      p[side] = {t: off.t, v: off.v}
      this.fitHandles(pts, i)

      if (p[other]) this.follow(p, side, mode)
      this.fitHandles(pts, i)
    },


    // The opposite handle, made to satisfy the mode: mirrored for `sym`,
    // collinear at its own length for `smooth`, left alone for a corner
    follow(p, side, mode) {
      const other = side == 'out' ? 'in' : 'out'
      const h     = p[side]

      if (mode == 'sym') return void (p[other] = {t: -h.t, v: -h.v})
      if (mode != 'smooth') return

      const was = Math.hypot(p[other].t, p[other].v)
      const now = Math.hypot(h.t, h.v)
      if (now) p[other] = {t: -h.t / now * was, v: -h.v / now * was}
    },


    // A fresh pair, along the chord through the point so the shape does not jump
    // when they appear -- and on the side there IS a segment, only.
    //
    // An endpoint has one, so it gets one handle: a zero-length one on the other
    // side sat exactly on top of its point, where `hitHandle` runs before
    // `hitPoint` and so caught every press meant for the point -- an endpoint
    // that could not be dragged again.
    freshHandles(pts, i) {
      const n  = pts.length - 1
      const a  = pts[Math.max(0, i - 1)]
      const b  = pts[Math.min(n, i + 1)]
      const dt = (b.t - a.t) || 1
      const dv = (b.v - a.v)
      const at = span => ({t: span * BLEN,
        v: clamp(span * BLEN * dv / dt, -1, 1)})

      delete pts[i].out
      delete pts[i].in
      if (i < n) pts[i].out = at(Math.min(pts[i + 1].t - pts[i].t, dt))
      if (0 < i) pts[i].in  = at(Math.max(pts[i - 1].t - pts[i].t, -dt))

      this.setMode(pts, i, 'sym')
    },


    // The mode, stored -- and the handles made to satisfy it, which is what
    // makes the stored one TRUE.  Modes are claims about a PAIR, so a point with
    // one handle takes none: there is nothing for the other side to mirror.
    setMode(pts, i, mode) {
      const p = pts[i]
      if (!p.out || !p.in) return void delete p.mode

      p.mode = mode
      if (mode == 'sym' || mode == 'smooth') this.follow(p, 'out', mode)
      // A quarter turn, which is an angle nobody can mistake for a rounding
      // error -- and the clamp is what keeps it inside its own segment
      else p.in = {t: -p.out.v, v: p.out.t}

      this.fitHandles(pts, i)
    },


    // Symmetric, smooth, a corner, off -- and round.  Off first, because a point
    // without handles is where every shape starts and giving it a mirrored pair
    // is what "make this curve" means.
    //
    // A LIST rather than a derivation from the handles, which is what storing the
    // mode buys: read back off them, `sym` was unreachable unless the spans
    // either side of the point happened to be equal, because a fresh pair over
    // unequal spans is collinear without being mirrored.
    cycleHandle(i) {
      const w    = this.clone(this.settled())
      const next = {sym: 'smooth', smooth: 'corner'}
      // The RESOLVED mode, so a shape drawn before modes were stored advances
      // from what its handles say rather than falling straight off the end
      const mode = handleMode(w[i])

      if (!mode) this.freshHandles(w, i)
      else if (next[mode]) this.setMode(w, i, next[mode])
      // A corner, or a single handle on an endpoint, which has nowhere left to
      // go: off
      else {delete w[i].out; delete w[i].in; delete w[i].mode}

      this.commit(w)
    },


    // Value snaps to the grid's divisions; time to whatever the host says, which
    // is bars for a lane on the song's axis.
    //
    // `free` is Alt held for this gesture, which turns the snap off without
    // touching the toolbar's toggle (see docs/Mouse_Input.md).  There was no
    // way to place a point off-grid but to switch snapping off and back.
    snapV(v) {
      return this.snap && !this.free ? Math.round(v * this.gridDiv) / this.gridDiv : v
    },

    snapT(t) {
      if (!this.snap || this.free) return t
      return this.snapTo ? this.snapTo(t) : Math.round(t * this.gridDiv) / this.gridDiv
    },


    resize() {
      const c = this.$refs.canvas
      const w = this.$refs.root.clientWidth
      const h = this.$refs.root.clientHeight - (this.$refs.bar?.clientHeight ?? 0)
      if (c.width != w || c.height != h) {c.width = w; c.height = h}
      this.draw()
    },


    // The exponential bend's handle sits at the segment's midpoint on the drawn
    // curve -- and only where that is what the segment IS.  A Bezier segment's
    // shape is in its own handles, so a `c` dot there is a control that draws and
    // cannot be dragged, which is worse than no control (see algo/CurveShape.js).
    segMidVisible(a, b) {
      return !a.out && !b.in && EPS < Math.abs(b.v - a.v)
    },


    // Where that dot sits: the bend's own anchor, which is the middle of the
    // segment until it is dragged sideways (see algo/CurveShape.skew).  The dot
    // is ON the curve wherever it is, so it can never leave the plot.
    segAnchor(a, b) {return a.t + (1 + (a.s || 0)) / 2 * (b.t - a.t)},


    // The NEAREST point in reach, not the first: first-in-array-order let an
    // earlier point shadow a later one anywhere their discs overlap, which made
    // the later one unselectable at exactly the spacing where selecting matters
    hitPoint(x, y) {
      const pts = this.shape()
      let at = -1, best = HR + 4

      for (let i = 0; i < pts.length; i++) {
        const d = Math.hypot(x - this.xOf(pts[i].t), y - this.yOf(pts[i].v))
        if (d < best) {best = d; at = i}
      }

      return at
    },


    hitCurve(x, y) {
      const pts = this.shape()
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1]
        if (!this.segMidVisible(a, b)) continue
        const tm = this.segAnchor(a, b)
        const vm = sampleCurve(pts, tm)
        if (Math.hypot(x - this.xOf(tm), y - this.yOf(vm)) < CR + 4) return i
      }
      return -1
    },


    onDown(e) {
      this.$refs.root.focus()
      if (this.readonly || isRemove(e)) return
      // Held for the whole gesture: the snap is bypassed by the key that was
      // down when it STARTED, so letting go of Alt mid-drag does not suddenly
      // snap what is being placed (see snapV/snapT)
      this.free = freeform(e)
      const x = this.ex(e), y = this.ey(e)

      // The middle button pans, wherever there is anywhere to pan to
      if (isPan(e)) {
        if (!this.bars().h && !this.bars().v) return
        e.preventDefault()
        this.drag = {mode: 'pan', x0: x, y0: y, z: {...this.view()}}
        return this.capture(e)
      }

      if (!isPrimary(e)) return

      // A scrollbar, which is over the plot and so is tested before anything in
      // it (see bars)
      const sb = this.hitBar(x, y)
      if (sb) {
        this.drag = {mode: 'scroll', axis: sb.axis, x0: x, y0: y,
          z: {...this.view()}}
        // A press off the thumb jumps to it, so the bar works as a bar and not
        // only as a handle
        if (!sb.onThumb) this.scrollTo(sb.axis, sb.at, 0.5)
        return this.capture(e)
      }

      // Ctrl COPIES what is dragged and TOGGLES what is clicked -- the pair the
      // whole app uses (see docs/Mouse_Input.md), and which of the two it was is
      // settled on release by whether the pointer travelled, exactly as the
      // graph settles it (see components/DragGridAction).  On nothing it does
      // nothing: a Ctrl press on empty space that added a point would be a copy
      // gesture that quietly drew instead.
      if (ctrlKey(e)) {
        const i = this.hitPoint(x, y)
        if (i < 0) return this.draw()
        // The format's cap is the format's, so the gesture stops at it rather
        // than laying down points `pointsOf` would drop off the end
        if (MAX_POINTS < this.settled().length + this.copySrc(i).length)
          return this.draw()

        return this.startDrag(e, 'copy', i)
      }

      // Shift is SELECTION: it toggles a point in and out of the group, or bands
      // one over empty space, and neither moves anything
      if (extend(e)) {
        const i = this.hitPoint(x, y)

        if (0 <= i) return this.togglePick(i)

        this.drag = {mode: 'band', x0: x, y0: y, x1: x, y1: y,
          base: new Set(this.picked)}
        return this.capture(e)
      }

      // The selected point's handles are on top of everything, since they are
      // drawn over the curve and often over a neighbouring point
      const h = this.hitHandle(x, y)

      if (h) return this.startDrag(e, 'handle', h.index, undefined, h.side)

      let i = this.hitPoint(x, y)

      if (0 <= i) {
        // A grouped point drags the group; anything else is a single move and
        // lets the group go
        if (this.picked.has(i) && 1 < this.picked.size)
          return this.startDrag(e, 'group', i)

        this.pickSet(new Set())
        return this.startDrag(e, 'move', i)
      }

      this.pickSet(new Set())

      const s = this.hitCurve(x, y)
      if (0 <= s) return this.startDrag(e, 'curve', s)

      // Empty space: insert a point and drag it (commit on release).  The two
      // ways out of here still have to REDRAW -- the group was just emptied,
      // and the rings on it are drawn rather than reactive.
      const r = this.rect()
      if (x < r.x - HR || r.x + r.w + HR < x) return this.draw()

      // Off the ends of the curve itself -- the window either side of a lane
      // shorter than it, or a press that snapped onto an endpoint.  The
      // endpoints are already there and are permanent, so there is nothing to
      // add: dragging one is how either end moves.
      const t = this.snapT(this.tOf(x))
      if (t <= 0 || 1 <= t) return this.draw()

      const working = this.clone(this.settled())
      const p       = {t, v: this.snapV(this.vOf(y)), c: 0}
      let k = working.findIndex(q => p.t < q.t)
      if (k < 0) k = working.length
      working.splice(k, 0, p)
      this.startDrag(e, 'move', k, working)
    },


    capture(e) {
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
    },


    // `moved` starts true only where the press itself already changed the shape
    // -- a point inserted, a pair of handles pulled out.  On what exists it
    // waits for the threshold in onMove, so a plain CLICK selects and commits
    // nothing: it used to snap the point to the grid where it stood.
    //
    // `cycle` is what a release without a drag DOES instead of committing,
    // which is how alt serves both gestures (see onDown).
    startDrag(e, mode, index, working, side, cycle = false) {
      if (mode != 'curve') this.selected = index
      this.drag = {mode, index, side, cycle, moved: !!working,
        x0: e.clientX, y0: e.clientY,
        orig: this.clone(this.settled()),
        working: working ?? this.clone(this.settled())}
      this.capture(e)
      this.onMove(e)
    },


    onMove(e) {
      const x = this.ex(e), y = this.ey(e)
      this.hover = {t: this.tOf(x), v: this.vOf(y)}   // updates while dragging too
      // Unclamped in t, so a host sharing one cursor down a stack of lanes gets
      // where the pointer actually is even over a lane that ends before it.  The
      // value is clamped: the plot's own margins are not part of its axis.
      this.$emit('hover', this.rawT(x), this.hover.v)

      const d = this.drag
      if (!d) return this.draw()

      if (d.mode == 'band') {
        d.x1 = x
        d.y1 = y
        const lo = Math.min(d.x0, x), hi = Math.max(d.x0, x)
        const to = Math.min(d.y0, y), bo = Math.max(d.y0, y)
        const pts = this.shape()

        const next = new Set(d.base)
        for (let i = 0; i < pts.length; i++) {
          const px = this.xOf(pts[i].t), py = this.yOf(pts[i].v)
          if (lo <= px && px <= hi && to <= py && py <= bo) next.add(i)
        }

        return this.pickSet(next)
      }

      if (d.mode == 'pan') {
        const r = this.rect()
        const z = d.z

        return this.panTo(z.t0 - (x - d.x0) / r.w * (z.t1 - z.t0),
          z.v0 + (y - d.y0) / r.h * (z.v1 - z.v0))
      }

      if (d.mode == 'scroll') {
        const b = this.barRect(d.axis)
        const t = this.thumb(d.axis)
        const along = d.axis == 'h' ? (x - b.x) / b.w : (y - b.y) / b.h

        // Held where it was taken hold of, worked out from where the thumb was
        // when the press landed rather than kept as an offset: the thumb's
        // LENGTH is fixed for the drag, so the two are the same thing
        d.grab ??= clamp((clamp(along, 0, 1) - t.at) / t.len, 0, 1)
        return this.scrollTo(d.axis, clamp(along, 0, 1), d.grab)
      }

      // A click is not an edit: nothing moves -- and nothing SNAPS -- until the
      // pointer has actually gone somewhere
      if (!d.moved &&
          Math.abs(e.clientX - d.x0) < 3 && Math.abs(e.clientY - d.y0) < 3)
        return this.draw()
      d.moved = true

      if (d.mode == 'copy') {
        d.working = this.copyDrag(d, x)
        this.$emit('preview', this.clone(d.working))
        return this.draw()
      }

      const w = d.working

      if (d.mode == 'handle') {
        const i = d.index
        const p = w[i]

        // The pair's mode, frozen for the whole drag and stamped back on the
        // point: read per move it could FLIP mid-gesture -- a corner dragged
        // near collinear started moving the other handle -- and a point from
        // before the field existed gets it written on first touch
        d.hmode ??= handleMode(p)
        // RAW, so a handle follows the pointer outside 0..1 -- what the plot
        // then has to reach is the plot's business (see content)
        this.setHandle(w, i, d.side,
          {t: this.rawT(x) - p.t, v: this.rawV(y) - p.v}, d.hmode)
        // ...and written down, so a shape from before modes were stored gets
        // one on first touch.  Only where there is a pair to claim it of (see
        // setMode).
        if (p.out && p.in) p.mode = d.hmode

      } else if (d.mode == 'move') {
        const i    = d.index
        const last = w.length - 1
        const p    = w[i]
        p.v = this.snapV(this.vOf(y))
        // Endpoints keep t; interior points stay ordered between neighbors
        if (i && i < last)
          p.t = clamp(this.snapT(this.tOf(x)), w[i - 1].t + EPS, w[i + 1].t - EPS)

      } else if (d.mode == 'group') {
        this.moveGroup(w, d, x, y)

      } else {
        // The bend, dragged by the dot on it: up and down is how MUCH, left and
        // right is WHERE.  The two are independent because the anchor is what
        // the warp is applied at, so the curve passes through exactly
        // `warp(0.5, c)` there wherever it has been slid to -- which is why this
        // still solves c from the value under the pointer the way it always did
        // (see algo/CurveShape.skew).
        //
        // Neither axis snaps: the grid is for placing points in time, and this
        // is the shape of the run between two of them.
        const a = w[d.index], b = w[d.index + 1]
        const r = clamp((this.vOf(y) - a.v) / (b.v - a.v), 0.02, 0.98)
        a.c = clamp(Math.log((1 - r) / r) / 3, -1, 1)

        const span = b.t - a.t
        const p    = span ? clamp((this.tOf(x) - a.t) / span, 0, 1) : 0.5
        const s    = clamp(2 * p - 1, -SMAX, SMAX)

        // Absent rather than zero, as the format wants it: a centred bend is the
        // shape it was before there was a field to say so (see pointsOf)
        if (s) a.s = s
        else delete a.s
      }

      this.$emit('preview', this.clone(w))
      this.draw()
    },


    // One point in or out of the group -- what Shift does to it, and what a
    // Ctrl press that never travelled turns out to have meant (see onDown)
    togglePick(i) {
      this.picked.has(i) ? this.picked.delete(i) : this.picked.add(i)
      this.selected = this.picked.has(i) ? i : null
      this.pickSet(this.picked)
    },


    // What a copy drag carries: the group where the point pressed is in it, else
    // that point alone -- the rule the graph uses for a Ctrl-drag, so grabbing
    // something outside the selection cannot silently take the selection with it
    copySrc(i) {
      return this.picked.has(i) ? [...this.picked].sort((a, b) => a - b) : [i]
    },


    // The run again, laid where the pointer is.  Horizontal only: a copy is a
    // piece of this curve repeated at another time, so it keeps its values, its
    // bends and its handles and moves in t alone.
    //
    // Rebuilt from `orig` on every move rather than nudged: the copies are new
    // points among the old ones, so an incremental edit would have to find them
    // again each time through a list whose indexes it has just changed.
    copyDrag(d, x) {
      const o   = d.orig
      const src = this.copySrc(d.index)
      const lo  = Math.min(...src.map(i => o[i].t))
      const hi  = Math.max(...src.map(i => o[i].t))

      // Inside the curve: a copy landing on an endpoint would be a second point
      // at a t that already has a permanent one
      const dt = clamp(this.snapT(this.tOf(x)) - o[d.index].t,
        EPS - lo, 1 - EPS - hi)

      const copies = this.clone(src.map(i => o[i]))
      copies.forEach((p, k) => {p.t = o[src[k]].t + dt})
      d.copies = copies

      // Sorted, and stable: where a copy lands on an existing point the original
      // stays first, so the pair reads as a step up or down at that t
      return [...this.clone(o), ...copies].sort((a, b) => a.t - b.t)
    },


    // The group, moved as one: the anchor's snapped target sets the DELTA, so
    // the members keep their offsets from each other -- snapping each would
    // collapse them onto the grid -- and the delta is bounded so no member
    // crosses anything that does not move with it: an unpicked neighbour, or an
    // endpoint, which never moves in t.
    moveGroup(w, d, x, y) {
      const o    = d.orig
      const i0   = d.index
      const last = o.length - 1

      let dt = (i0 && i0 < last ? this.snapT(this.tOf(x)) : o[i0].t) - o[i0].t
      let dv = this.snapV(this.vOf(y)) - o[i0].v

      let lo = -Infinity, hi = Infinity
      for (const i of this.picked) {
        if (!i || i == last) continue

        let a = i - 1
        while (0 < a && this.picked.has(a)) a--
        let b = i + 1
        while (b < last && this.picked.has(b)) b++

        lo = Math.max(lo, o[a].t + EPS - o[i].t)
        hi = Math.min(hi, o[b].t - EPS - o[i].t)
      }
      dt = clamp(dt, lo, hi)

      for (const i of this.picked) dv = clamp(dv, -o[i].v, 1 - o[i].v)

      for (const i of this.picked) {
        w[i].v = o[i].v + dv
        if (i && i < last) w[i].t = o[i].t + dt
      }
    },


    onUp() {
      const d = this.drag
      if (!d) return
      this.endDrag()

      // An alt-press released where it started cycles the mode instead of
      // committing a drag that never happened (see onDown)
      if (d.cycle && !d.moved) return this.cycleHandle(d.index)

      // Ctrl: what travelled was a copy, what did not was a selection toggle
      if (d.mode == 'copy')
        return d.moved ? this.dropCopy(d) : this.togglePick(d.index)

      if (d.working && d.moved) return this.commit(d.working)

      // A CLICK on a grouped point -- pressed and let go without travelling --
      // leaves that point and nothing else, which is what a click on any other
      // point does and what the graph does with components (see
      // Grid.groupSelect).  The press itself cannot do it: it has to hold the
      // group together in case the gesture turns out to be a drag of it, and
      // with no way to click a group apart the only way out was to click empty
      // space, which in here adds a point.
      if (d.mode == 'group') this.pickSet(new Set())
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
      this.$emit('hover', null, null)
      this.draw()
    },


    // Esc: drop the drag and restore the host's audio to the committed shape.
    // A band never touched the shape, so it only puts the group back.
    cancel() {
      const d = this.drag
      if (!d) return
      if (d.mode == 'band') this.pickSet(new Set(d.base))
      if (d.working) this.$emit('preview', this.clone(this.settled()))
      this.endDrag()
    },


    // A commit goes to the host, which round-trips the edit through the worker,
    // so `points` still holds the OLD shape for a frame or more.  Letting the
    // draw that follows fall back to it flashes the point back to where it was
    // and then forward again, so what was committed is held until the prop
    // arrives (see shape).
    // The copies, committed and left SELECTED -- the run just placed is what the
    // next gesture is about, and a group of them stays a group.  Their indexes
    // are taken from the working list by identity, since where they landed among
    // the old points is exactly what the sort decided (see copyDrag).
    dropCopy(d) {
      const at = d.copies.map(p => d.working.indexOf(p)).filter(i => 0 <= i)

      this.commit(d.working)
      this.selected = at[0] ?? null
      this.pickSet(new Set(1 < at.length ? at : []))
    },


    // ...and it REDRAWS, because `pending` is not reactive: without this the
    // canvas keeps whatever was last drawn until the prop lands, and the draw
    // last done is the one in endDrag -- which ran before this and so painted
    // the shape from before the gesture.  That is the flash, and every caller
    // here had it: a release, a straighten, a mode cycle, a delete.
    commit(working) {
      const was = this.settled()
      this.pending = this.clone(working)
      this.$emit('change', this.clone(working), this.clone(was))
      this.draw()
    },


    // The right button REMOVES a point, and that is all it does (Joseph,
    // 2026-09-02): on a handle it used to cycle the pair's mode, so the same
    // button meant two things a few pixels apart.  Alt does the mode now (see
    // onDown), and a press on a handle removes the point it belongs to -- which
    // is what was under the pointer before the handles appeared.
    onContext(e) {
      e.preventDefault()
      if (this.readonly) return
      const x = this.ex(e), y = this.ey(e)

      this.remove(this.hitHandle(x, y)?.index ?? this.hitPoint(x, y))
    },


    // Double-click a POINT to give it Bezier handles, and again to cycle what
    // they do -- sym, smooth, corner, off.  It was Alt, which now means
    // "ignore the snap" here as it does everywhere (Joseph, 2026-09-02; see
    // docs/Mouse_Input.md).
    //
    // The point is tried before the curve, since a point sits ON the line it
    // belongs to and the bend handle is the thing between two of them.
    onDblClick(e) {
      if (this.readonly) return
      const x = this.ex(e), y = this.ey(e)

      // `cycleHandle` already covers both: no handles yet means make a pair,
      // and from there it walks sym -> smooth -> corner -> off
      const i = this.hitHandle(x, y)?.index ?? this.hitPoint(x, y)
      // ...but not in a stacked lane, which has no Bezier at all (see `bare`)
      if (0 <= i) {
        if (!this.bare) this.cycleHandle(i)
        return
      }

      // ...else the dot between two points, which straightens that segment
      const s = this.hitCurve(x, y)
      if (s < 0) return

      // Straight is both of them: a segment left bent at 0 but anchored off the
      // middle is a straight line whose dot has wandered
      const w = this.clone(this.settled())
      w[s].c  = 0
      delete w[s].s
      this.commit(w)
    },


    // The whole SHAPE back on screen, which is what the default view is -- a
    // handle outside it stays outside it and the scrollbars stay (see view).
    //
    // A BUTTON, and shown only while there is something to undo: double-clicking
    // empty space would have been the obvious gesture, but the first click of it
    // lands on `onDown`, which adds a point there and commits it -- so the way
    // out of a zoom would leave a point behind every time.
    fit() {if (this.zwin) this.setZoom(null)},


    // The wheel SCROLLS; Ctrl zooms, held at the pointer -- what is under it
    // stays under it (see docs/Mouse_Input.md).  A bare wheel used to zoom,
    // which is the opposite of what it does in the piano roll and the
    // automation editor over the same kind of picture.
    //
    // Only where this editor owns its box: a lane in a stack (`bare`) is
    // windowed by the stack, whose wheel this must not steal.
    onWheel(e) {
      if (this.bare || this.readonly) return
      const act = wheelAct(e)
      if (act == 'value') return              // Alt is not ours

      e.preventDefault()
      e.stopPropagation()

      if (act == 'scroll' || act == 'scrollX') {
        // Nothing to scroll when the whole content is on screen -- and panning
        // there would lay down a zoom window identical to the content, which
        // is what `setZoom(null)` exists to avoid (see onWheel's zoom branch)
        if (!this.zwin) return

        const z  = this.view()
        const by = wheelPx(e) / NOTCH * PAN

        // Down scrolls DOWN the value axis and right along time
        return act == 'scrollX'
          ? this.panTo(z.t0 + by * (z.t1 - z.t0), z.v0)
          : this.panTo(z.t0, z.v0 - by * (z.v1 - z.v0))
      }

      const f = Math.exp(wheelPx(e) * ZOOM)
      const r = this.rect()
      const c = this.content()
      const z = this.view()
      const nx = clamp((this.ex(e) - r.x) / r.w, 0, 1)
      const ny = clamp(1 - (this.ey(e) - r.y) / r.h, 0, 1)

      // Ctrl takes both axes; Ctrl-Shift the value axis alone, as it is the
      // cross axis everywhere else (a piano roll's row height, a lane's)
      const [t0, t1] = act == 'zoomY' ? [z.t0, z.t1]
        : zAxis(c.t0, c.t1, z.t0, z.t1, nx, f)
      const [v0, v1] = zAxis(c.v0, c.v1, z.v0, z.v1, ny, f)
      const zw = {t0, t1, v0, v1}

      // Wheeling all the way back out IS fitting, so the window goes away
      // rather than sitting at exactly the content: with none, the view IS the
      // content and follows it as a handle moves (see view)
      this.setZoom(c.t1 - c.t0 <= zw.t1 - zw.t0 && c.v1 - c.v0 <= zw.v1 - zw.v0
        ? null : zw)
    },


    setZoom(z) {
      this.zwin   = z
      this.zoomed = !!z
      this.draw()
    },


    // The group.  Set through here and nowhere else: the set is not reactive, so
    // its SIZE is what the toolbar reads, and going through one place is what
    // stops a path from changing the selection without redrawing the rings on it
    // (see data).
    pickSet(next) {
      this.picked  = next
      this.nPicked = next.size
      this.draw()
    },


    // Where a scrollbar and its thumb are, in canvas pixels.  Along the bottom
    // and the right of the plot, inside the box the host gave us: an editor in a
    // panel has no room to spend on gutters that are empty most of the time.
    barRect(axis) {
      const r = this.rect()

      return axis == 'h' ? {x: r.x, y: r.y + r.h, w: r.w, h: SB}
        : {x: r.x + r.w, y: r.y, w: SB, h: r.h}
    },


    // The thumb, as a fraction of the bar (see ui/curveZoom.js)
    thumb(axis) {
      const c = this.content(), z = this.view()

      return axis == 'h' ? thumbOf(c.t0, c.t1, z.t0, z.t1, 'h')
        : thumbOf(c.v0, c.v1, z.v0, z.v1, 'v')
    },


    hitBar(x, y) {
      const bars = this.bars()

      for (const axis of ['h', 'v']) {
        if (!bars[axis]) continue

        const b = this.barRect(axis)
        if (x < b.x || b.x + b.w < x || y < b.y || b.y + b.h < y) continue

        const along = axis == 'h' ? (x - b.x) / b.w : (y - b.y) / b.h
        const t     = this.thumb(axis)

        return {axis, at: clamp(along, 0, 1),
          onThumb: t.at <= along && along <= t.at + t.len}
      }

      return null
    },


    // Put the view where a press on the bar asks for, `grab` being where in the
    // thumb it was taken hold of (a half for a jump, the real offset for a drag)
    scrollTo(axis, along, grab) {
      const c = this.content(), z = this.view()
      const t = this.thumb(axis)
      const f = clamp(along - grab * t.len, 0, 1 - t.len)

      if (axis == 'h')
        return this.panTo(c.t0 + f * (c.t1 - c.t0), z.v0)

      // The value bar runs the other way: the top of it is the TOP of the range
      const vs = z.v1 - z.v0
      this.panTo(z.t0, c.v1 - f * (c.v1 - c.v0) - vs)
    },


    // ...and the same window moved without resizing it, which is what a
    // scrollbar and a pan drag both do
    panTo(t0, v0) {
      const c = this.content(), z = this.view()
      const ts = z.t1 - z.t0, vs = z.v1 - z.v0

      t0 = clamp(t0, c.t0, c.t1 - ts)
      v0 = clamp(v0, c.v0, c.v1 - vs)

      this.zwin = {t0, t1: t0 + ts, v0, v1: v0 + vs}
      this.draw()
    },


    onKey(e) {
      // A field inside the editor keeps its own keys: Backspace in the grid-size
      // box is a character, not a breakpoint (see ui/keys.js)
      if (typing(e.target)) return

      if (e.key == 'Delete' || e.key == 'Backspace') {
        e.preventDefault()
        // The graph deletes the SELECTED COMPONENT on Delete, from a listener on
        // the document, and it only spares a text field -- so a curve editor
        // with points selected deleted the component out from under itself (see
        // components/Grid.onKeyDown)
        e.stopPropagation()

        if (this.nPicked) this.removePicked()
        else if (this.selected != null) this.remove(this.selected)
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
      const w = this.clone(this.settled())
      w.splice(i, 1)
      this.selected = null
      this.pickSet(new Set())   // by index, and the indexes just moved
      this.commit(w)
    },


    // The group, deleted as one edit -- so one undo puts it all back
    removePicked() {
      const last = this.points.length - 1
      const kill = new Set([...this.picked].filter(i => 0 < i && i < last))
      if (!kill.size) return

      const w = this.clone(this.settled()).filter((_, i) => !kill.has(i))
      this.pickSet(new Set())
      this.selected = null
      this.commit(w)
    },


    reset() {
      this.selected = null
      this.pickSet(new Set())
      this.commit(this.clone(this.defaultPoints))
    },


    onSave() {
      const data = JSON.stringify({version: 1, points: this.clone(this.settled())})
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
          const out = this.normalize(pts)
          if (out) this.commit(out)
        })
      }
      inp.click()
    },


    // A loaded array as a valid shape, or null for something that is not one.
    //
    // Through the format's OWN gate, which sorts, clamps and keeps the Bezier
    // handles: this used to map each point to `{t, v, c}` by hand and so threw
    // away every handle the save had just written.  The endpoints are pinned
    // after it, which is this editor's rule rather than the format's.
    normalize(pts) {
      const out = pointsOf(pts)
      if (!out) return null

      out[0].t              = 0
      out[out.length - 1].t = 1

      return out
    },


    // What a change asks for, one frame at a time: a rebuild of the plot, or
    // just a repaint of what moves over it.  Several arriving together are one
    // piece of work, and a wheel that outruns the frame rate cannot pile up
    // redraws behind itself.  A rebuild wins over a repaint, never the other way
    // about.
    wantDraw()  {this.want = 'draw'; this.queue()},
    wantPaint() {this.want ||= 'paint'; this.queue()},


    queue() {
      if (this.raf) return

      this.raf = requestAnimationFrame(() => {
        const want = this.want
        this.raf   = null
        this.want  = null
        if (want == 'draw') this.draw()
        else if (want) this.paint()
      })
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

      const b = this.box()

      // Clipped like the scene, and for the same reason: zoomed in, a head or a
      // cursor outside the window would draw over the axis labels
      ctx.save()
      ctx.beginPath()
      ctx.rect(b.x, b.y, b.w, b.h)
      ctx.clip()

      // The host's cursor, so a stack of lanes shows one line down all of them
      // -- down the whole of each, since the box carries the space between them
      if (this.hoverT != null) {
        const x = Math.round(this.xOf(this.hoverT)) + 0.5
        ctx.strokeStyle = '#666'
        ctx.lineWidth   = 1
        ctx.beginPath()
        ctx.moveTo(x, b.y)
        ctx.lineTo(x, b.y + b.h)
        ctx.stroke()
      }

      // One line per voice: each runs the curve on its own gate, so a chord is
      // several notes at several points in it.  A host with a single head hands
      // over the number instead, and nothing is allocated to draw it.
      if (Number.isFinite(this.pos)) this.head(ctx, b, this.pos, 0, true, true)
      else for (const m of this.playheads) this.head(ctx, b, m.value, m.vo, m.live)

      ctx.restore()
    },


    // The scrollbars, where there are any: one per axis whose view is a part of
    // the content, which is a zoom or a handle dragged outside the shape's own
    // box (see bars).  Drawn with the scene rather than per frame -- they move
    // when the view does, and nothing else moves them.
    drawBars(ctx) {
      const bars = this.bars()

      for (const axis of ['h', 'v']) {
        if (!bars[axis]) continue

        const b = this.barRect(axis)
        const t = this.thumb(axis)

        ctx.fillStyle = '#141414'
        ctx.fillRect(b.x, b.y, b.w, b.h)

        ctx.fillStyle = '#4a4a4a'
        if (axis == 'h')
          ctx.fillRect(b.x + t.at * b.w + 1, b.y + 2, t.len * b.w - 2, b.h - 4)
        else
          ctx.fillRect(b.x + 2, b.y + t.at * b.h + 1, b.w - 4, t.len * b.h - 2)
      }
    },


    // The TRANSPORT's head is white, the same line the ruler draws over the
    // lanes (see TimeRuler.paint): a single head handed in by the host is that
    // head, and in the phosphor family it read as one more curve in the lane.
    // Per-voice heads keep the family -- saying which voice is their whole job.
    head(ctx, r, value, vo, live, transport = false) {
      const x = Math.round(this.xOf(value)) + 0.5

      if (transport) {
        ctx.strokeStyle = '#fff'
        ctx.lineWidth   = 1.5
        ctx.lineJoin    = 'round'
      } else voicePen(ctx, vo, live, this.hue)
      ctx.beginPath()
      ctx.moveTo(x, r.y)
      ctx.lineTo(x, r.y + r.h)
      ctx.stroke()
    },


    renderScene(ctx) {
      const c   = this.$refs.canvas
      const r   = this.rect()
      const b   = this.box()
      const pts = this.shape()

      ctx.clearRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#161616'
      ctx.fillRect(b.x, b.y, b.w, b.h)

      // Everything drawn in data space stays in the drawn box: zoomed, the curve
      // and its dots genuinely leave the window, and unclipped they drew over
      // the margins and the toolbar
      ctx.save()
      ctx.beginPath()
      ctx.rect(b.x, b.y, b.w, b.h)
      ctx.clip()

      // Beyond the curve's own end, where the window shows more than the curve
      // covers.  It has to LOOK different: the plot is drawn edge to edge
      // through a clamped `t`, so out there it is a flat hold in exactly the
      // colour and weight of real curve -- and a click lands on t=1 rather than
      // adding a point.  Without this it reads as curve that refuses to be
      // edited.  (An Automation lane extends itself to cover the song, so this
      // is mostly a shortened song, or a lane deliberately left short.)
      for (const [from, to] of [
        [this.axis.start, Math.min(0, this.axis.end)],
        [Math.max(1, this.axis.start), this.axis.end]]) {
        if (to <= from) continue
        const x0 = this.xOf(from)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
        ctx.fillRect(x0, b.y, this.xOf(to) - x0, b.h)
      }

      // The looped region, the width of the plot -- what shows the alignment
      // when lanes are stacked under one ruler
      if (this.loop?.on && this.loop.start < this.loop.end) {
        const x0 = this.xOf(this.loop.start)
        ctx.fillStyle = 'rgba(255, 204, 51, 0.09)'
        ctx.fillRect(x0, b.y, this.xOf(this.loop.end) - x0, b.h)
      }

      // Grid: minor first, so the heavier lines land on top of it
      for (const major of [false, true]) {
        ctx.strokeStyle = major ? '#3a3a3a' : '#242424'
        ctx.lineWidth   = 1
        ctx.beginPath()

        for (const g of this.vLines)
          if (!!g.major == major) {
            const x = this.xOf(g.t)
            ctx.moveTo(x, b.y)
            ctx.lineTo(x, b.y + b.h)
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

      // One sample per pixel, shared by the fill and the stroke.
      //
      // These were two loops, each calling tOf() and yOf() per pixel -- and
      // each of THOSE built a fresh rect object.  Four allocations and two
      // curve samples a pixel, per lane, on every frame of a drag: dragging the
      // horizontal scroll bar redraws every lane, so a stack of them was
      // producing garbage by the megabyte and stuttering on the collections.
      const ys = this.samples(pts, r)
      const n  = ys.length - 1

      // Filled area between the curve and zero (bottom, or centre if bipolar)
      const yBase = this.yOf(this.bipolar ? 0.5 : 0)
      ctx.beginPath()
      ctx.moveTo(r.x, yBase)
      for (let px = 0; px <= n; px++) ctx.lineTo(r.x + px, ys[px])
      ctx.lineTo(r.x + r.w, yBase)
      ctx.closePath()
      ctx.fillStyle = soloColor(this.hue, 0.18)
      ctx.fill()

      // Curve (sampled across the buffer, so log-time display renders true)
      ctx.strokeStyle = soloColor(this.hue)
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.beginPath()
      ctx.moveTo(r.x, ys[0])
      for (let px = 1; px <= n; px++) ctx.lineTo(r.x + px, ys[px])
      ctx.stroke()

      // Curvature handles, in the family's accent: they sit ON the curve, so
      // they have to be the one thing there that is not its color
      ctx.fillStyle = accent(this.hue)
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1]
        if (!this.segMidVisible(a, b)) continue
        const tm = this.segAnchor(a, b)
        ctx.beginPath()
        ctx.arc(this.xOf(tm), this.yOf(sampleCurve(pts, tm)), this.curveR, 0, 7)
        ctx.fill()
      }

      // Points, the grouped ones ringed
      for (let i = 0; i < pts.length; i++) {
        const px = this.xOf(pts[i].t), py = this.yOf(pts[i].v)
        ctx.fillStyle = i === this.selected ? '#fff' : soloColor(this.hue)
        ctx.beginPath()
        ctx.arc(px, py, this.pointR, 0, 7)
        ctx.fill()

        if (this.picked.has(i)) {
          ctx.strokeStyle = '#fff'
          ctx.lineWidth   = 1.5
          ctx.beginPath()
          ctx.arc(px, py, this.pointR + 2.5, 0, 7)
          ctx.stroke()
        }
      }

      // ...and the selected point's Bezier handles, which are its alone: drawn
      // for every point they would be a thicket, and only one is being edited
      const sel = this.bare ? null : pts[this.selected]

      const mode = sel && handleMode(sel)

      if (mode) {
        const px = this.xOf(sel.t), py = this.yOf(sel.v)
        ctx.strokeStyle = ctx.fillStyle = soloColor(this.hue, 1, 75)
        ctx.lineWidth   = 1

        for (const side of ['out', 'in']) {
          const at = this.handleAt(sel, side)
          if (!at) continue

          const hx = this.xOf(at.t), hy = this.yOf(at.v)
          ctx.beginPath()
          ctx.moveTo(px, py)
          ctx.lineTo(hx, hy)
          ctx.stroke()

          // The mark says what the pair DOES: filled mirrors, hollow stays in
          // line, square is independent
          ctx.beginPath()
          if (mode == 'corner')
            ctx.rect(hx - BR, hy - BR, BR * 2, BR * 2)
          else ctx.arc(hx, hy, BR, 0, 7)

          if (mode == 'smooth') ctx.stroke()
          else ctx.fill()
        }
      }

      // The handles' own lines and dots are drawn above; the BAND is last
      const d = this.drag
      if (d?.mode == 'band') {
        const bx = Math.min(d.x0, d.x1), by = Math.min(d.y0, d.y1)
        const bw = Math.abs(d.x1 - d.x0), bh = Math.abs(d.y1 - d.y0)
        ctx.fillStyle   = soloColor(this.hue, 0.08)
        ctx.strokeStyle = soloColor(this.hue, 0.5)
        ctx.lineWidth   = 1
        ctx.fillRect(bx, by, bw, bh)
        ctx.strokeRect(bx + 0.5, by + 0.5, bw, bh)
      }

      ctx.restore()

      this.drawBars(ctx)

      // Axis tick labels, each only where there is a margin to put it in: a
      // lane in a stack has neither, and the host labels the shared axis once.
      // Zoomed, the ones outside the window go with it.
      ctx.font      = '10px sans-serif'
      ctx.fillStyle = '#888'

      if (20 < this.margins.l) {
        ctx.textAlign = 'right'
        for (const v of TICKS) {
          const y = this.yOf(v)
          if (y < r.y - 1 || r.y + r.h + 1 < y) continue
          const val = this.bipolar ? v * 2 - 1 : v
          ctx.fillText(val.toFixed(2), r.x - 4, y + 3)
        }
      }

      if (this.margins.b < 14) return

      ctx.textAlign = 'center'
      for (const t of TICKS) {
        const x = this.xOf(t)
        if (r.x - 1 <= x && x <= r.x + r.w + 1)
          ctx.fillText(t.toFixed(2), x, r.y + r.h + 12)
      }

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
        ctx.fillText(`${mode ? mode + '   ' : ''}t ${
          this.hover.t.toFixed(2)}  v ${dv.toFixed(2)}`,
        c.width - 2, c.height - 4)
      }

      ctx.textAlign = 'left'
    },
  },
}
</script>


<template lang="pug">
.curve-editor(ref="root", tabindex="0", @keydown="onKey")
  //- A bar of its own ONLY where there is no toolbar above to put its tools on
  //- (see ui/panelTools.js).  Every one of them is published either way, so the
  //- same tools appear whether this is a panel's editor, a stack's lane or a
  //- thing standing on its own -- and a host that has a bar gets ONE bar.
  //- Its OWN bar, for when there is no host toolbar above to publish onto.  The
  //- host's slot leads it, because what it holds acts on the whole shape --
  //- loading one, saving one -- and that is what leads every panel toolbar (see
  //- ui/PanelFile.vue); the rest of the bar is what is being edited.
  .ce-bar.panel-bar(v-if="!bare && !panelTools", ref="bar")
    .ce-tools
      slot(name="tools")
    PanelTools(lead)
    PanelTools
  canvas(ref="canvas",
    @pointerdown="onDown",
    @pointermove="onMove",
    @pointerup="onUp",
    @pointercancel="onUp",
    @pointerleave="onLeave",
    @lostpointercapture="onUp",
    @dblclick="onDblClick",
    @wheel="onWheel",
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

  // Only up where there is no toolbar above to publish to, so what is in it is
  // whatever `PanelTools` renders (see ui/panelTools.js) plus the host's slot
  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .ce-bar
    gap 4px
    padding 4px
    border-bottom 1px solid #333

    // The host's own, leading the bar: it acts on the whole shape where the
    // rest of the bar acts on what is being edited
    .ce-tools
      display flex
      align-items center
      gap 4px

  canvas
    flex 1
    min-height 0
    width 100%
    display block
</style>
