import {sampleCurve, timeWarp, timeUnwarp} from '../algo/CurveShape.js'

// One lane's geometry: everything that maps between a shape and the pixels it is
// drawn in, and everything that answers "what is under the pointer".
//
// A LANE rather than an editor, because a host may have many of them on one
// canvas over one shared time axis (see ui/LaneView.vue).  So nothing here reads
// a component: a lane is built from a plain spec, and a reader that wants the
// current shape builds a new lane rather than asking this one to change.
//
// Which is also what makes it cheap.  The editor used to re-derive its rect and
// its window INSIDE every xOf() -- two object allocations per grid line, per
// lane, per frame of a pan.  Here they are captured once in the constructor.
//
// Pure and DOM-free, so it is testable in Node (see test/lanes.js).

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

export const HR  = 5        // point handle radius (px), at `handles` 1
export const CR  = 4        // curvature handle radius (px), likewise
export const BR  = 3.5      // Bezier handle radius; never scaled
export const EPS = 1e-4     // min t gap / flat-segment threshold

// How much bigger a dot is drawn with the pointer ON it.  A SIZE as well as a
// color (voiceColor.hotColor), because the color is already taken on the dot
// the highlight has to survive on: a selected point is white, and a hover that
// only recolored it would say nothing there.
export const HOT = 2

// How far a stacked row's plot is inset from its own top and bottom, in px:
// enough to clear a point handle, so one at v 1 and one at v 0 on the next lane
// down are two whole handles apart rather than touching (see Rows.plot)
export const PAD = 6

// ...and from its own ends, which every layout has: a point at t 0 or t 1 is
// centred on the edge of the plot, so with none of this the half of it outside
// is clipped away with the row.  8px clears the ring a picked point wears
// (HR + 2.5 + the stroke, see curvePaint.paintPoints).
//
// It is the PLOT that is inset and not the row.  The space is the LANE's -- it
// carries the lane's background and its value grid, a band select starts in it
// and a press in it names that lane -- it simply has no t in it.  Held outside
// the row, it was canvas: black, dead to the pointer, and no wider than the
// margin the host happened to leave (Joseph, 2026-09-06).
export const PADX = 8

// What can be GRABBED, added to the radius above: a fixed reach, so the small
// dots a short lane draws are no harder to catch than a dialog's big ones
const PICK  = 4
const HPICK = 5

// The spec a lane is built from, and what each field means when it is left out.
// Written once, here, so this doubles as the documentation of it:
//
//   rect      the plot in canvas-buffer px, {x, y, w, h} -- no default, a lane
//             is nothing without somewhere to be
//   axis      the slice of the shape's OWN t on show, {start, end}.  Past 0..1
//             is a window showing more than the curve, which is a lane shorter
//             than the span its host is looking at.
//   view      the zoom window within that, {t0, t1, v0, v1}, normalized
//   points    the shape as drawn and hit-tested -- a drag's working copy while
//             there is one, never the committed prop
//   logTime   compress early time for display (a whole axis only, never a
//             window)
//   snap/free/snapTo/gridDiv    where a dragged point may land
//   handles   handle radius, RELATIVE: a lane a few dozen px tall wants smaller
//             dots.  The reach above does not shrink with them.
//   bezier    whether this lane has Bezier handles at all.  A stacked lane does
//             not: a handle is an offset reaching up to a whole axis away, so on
//             a short row it belongs outside the lane, which is nowhere.
//   selected  which point's handles are the ones drawn and hit
//   hotPoint  which point the pointer is on, and `hotBend` which segment's bend
//             dot -- at most one of the two, since a press takes the point
//             where both are in reach.  Drawn lit up, which is what says a
//             press would take THAT one (see curvePaint, HOT above).
const DEFAULTS = {
  axis: {start: 0, end: 1}, view: {t0: 0, t1: 1, v0: 0, v1: 1},
  points: [], logTime: false, snap: false, free: false, snapTo: null,
  gridDiv: 16, handles: 1, bezier: false, selected: null,
  hotPoint: null, hotBend: null,
}


// Where a handle sits on the axis, which is its point plus its offset
export const handleAt = (p, side) => {
  const h = p?.[side]
  return h ? {t: p.t + h.t, v: p.v + h.v} : null
}


// Where a segment's bend handle sits along it: the bend's own anchor, which is
// the middle until it is dragged sideways (see CurveShape.skew).  The dot is ON
// the curve wherever it is, so it can never leave the plot.
export const segAnchor = (a, b) => a.t + (1 + (a.s || 0)) / 2 * (b.t - a.t)


// ...and whether there is one to draw.  A Bezier segment's shape is in its own
// handles, so a `c` dot there is a control that draws and cannot be dragged,
// which is worse than no control (see algo/CurveShape.js).
export const segMidVisible = (a, b) =>
  !a.out && !b.in && EPS < Math.abs(b.v - a.v)


// What a view has to be able to REACH: the shape's own 0..1 box, plus wherever
// the selected point's handles have got to.
//
// Bezier handles are not restricted to their segment (Joseph, 2026-09-02): one
// dragged past it used to be clamped, which kept the drawn handle and the curve
// in agreement but made the gesture fight back.  Unrestricted, a handle can be
// somewhere the 0..1 box does not cover -- so the box GROWS to include it and the
// view scrolls over that instead.  The format's own limit is what bounds it: an
// offset is at most 1 either way (see CurveShape.handleOf), so the content can
// never exceed -1..2.
//
// The evaluator clamps a control point into its segment as it reads it, so the
// shape stays a function of t whatever the handle says -- which means a handle
// dragged well past its neighbour stops changing the curve.  That is the trade:
// reachable and honest about where it is, rather than pinned.
//
// Outside the class on purpose: which scrollbars there are decides the plot RECT,
// and a lane cannot be built without one -- so this is the one piece of geometry
// that has to be answerable before there is a lane.  It needs no pixels to
// answer, which is what makes that possible.
export function contentOf(pts, selected, bezier) {
  const box = {t0: 0, t1: 1, v0: 0, v1: 1}
  const sel = bezier ? pts[selected] : null

  for (const side of ['out', 'in']) {
    const at = handleAt(sel, side)
    if (!at) continue

    box.t0 = Math.min(box.t0, at.t)
    box.t1 = Math.max(box.t1, at.t)
    box.v0 = Math.min(box.v0, at.v)
    box.v1 = Math.max(box.v1, at.v)
  }

  return box
}


// Where each row of a stack sits, and which one a pointer is in.
//
// Its own class, and pure, because this is exactly the arithmetic that goes
// wrong by half a gap and cannot be seen when it does: a press landing one row
// off, a plot overlapping the next one, a row culled while a pixel of it is
// still on screen.  All of it is testable in Node this way (see test/lanes.js).
//
// `rowH` of 0 is the other layout entirely: ONE row, filling the area.  That is
// a single-lane view -- a Curve, a Map, a transfer curve -- and it is the same
// class so that nothing above has to ask which layout it is in.
export class Rows {
  constructor({area, rowH = 0, gap = 0, count = 1, scrollTop = 0}) {
    this.area  = area
    this.rowH  = rowH
    this.gap   = gap
    this.count = count
    this.top   = scrollTop
    this.pitch = rowH + gap
  }


  // Row i: what is PAINTED for that lane, half the gap either side of its plot
  // included.  That space belongs to the lanes -- the background, the grid and
  // the play head run through it, so the stack reads as one picture rather than
  // a column of boxes, and a band select can start in it.
  row(i) {
    const a = this.area
    if (!this.rowH) return a

    return {x: a.x, y: a.y + i * this.pitch - this.top, w: a.w, h: this.pitch}
  }


  // How far along the row the axis runs, which every lane shares: the area less
  // the pad at either end.  Everything in window units is over THIS and not the
  // area -- a grid line, the loop, the cursor -- or the picture would disagree
  // with the shapes drawn on it by the pad (see ui/LaneView.xAt).
  span() {
    const a = this.area
    return {x: a.x + PADX, w: Math.max(1, a.w - 2 * PADX)}
  }


  // ...and its PLOT, which is what 0..1 maps over.  Inset from the row on every
  // side, so nothing can be drawn or dragged into the space between two lanes or
  // past either end of the axis: it is margin that is painted, not axis.
  plot(i) {
    const r = this.row(i), s = this.span()
    if (!this.rowH) return {x: s.x, y: r.y, w: s.w, h: r.h}

    return {x: s.x, y: r.y + this.gap / 2 + PAD, w: s.w,
      h: this.rowH - 2 * PAD}
  }


  // Which row a y is in.  The whole ROW answers, half-gaps included: a press in
  // the space between two plots belongs to one of them, and the row is what says
  // which.  Clamped, so a press in the margin above or below the stack still
  // names a lane rather than nothing.
  at(y) {
    if (!this.rowH) return 0

    return clamp(Math.floor((y - this.area.y + this.top) / this.pitch), 0,
      this.count - 1)
  }


  // The rows a canvas `h` px tall actually shows.  This is the saving a canvas
  // per lane could never have: those repaint whether they are scrolled into view
  // or not, and a stack can be a hundred rows deep.
  visible(h) {
    if (!this.rowH) return this.count ? [0] : []

    // `ceil - 1` and not `ceil`: a row whose TOP is at exactly y + h has no
    // pixel on screen, so ceil alone drew one extra row every frame
    const y   = this.top - this.area.y
    const lo  = Math.max(0, Math.floor(y / this.pitch))
    const hi  = Math.min(this.count - 1, Math.ceil((y + h) / this.pitch) - 1)
    const out = []

    for (let i = lo; i <= hi; i++) out.push(i)

    return out
  }


  // Every row together, on screen or not -- the canvas clips it.  The transport's
  // own marks run down the whole of it, which is what makes a stack read as one
  // timeline rather than as a column of plots.
  box() {
    const a = this.area
    if (!this.rowH) return a

    return {x: a.x, y: a.y - this.top, w: a.w, h: this.count * this.pitch}
  }
}


// A rect held inside a `w` x `h` canvas, snapped out to whole pixels -- or null
// where none of it is inside at all.
//
// Load-bearing for the overlay, which puts the cached picture back one rect at a
// time instead of blitting the lot (see ui/LaneView.paint).  `drawImage` with a
// source rect reaching outside the image draws NOTHING rather than clipping
// itself, so an unclamped rect at the edge of the canvas leaves whatever the
// last frame drew there on screen -- a play head that smears as it reaches the
// end.  Snapped OUT, never in: a half pixel left behind is the same smear.
export function clipRect(r, w, h) {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(w, Math.ceil(r.x + r.w))
  const y1 = Math.min(h, Math.ceil(r.y + r.h))

  return x0 < x1 && y0 < y1 ? {x: x0, y: y0, w: x1 - x0, h: y1 - y0} : null
}


// A scratch buffer for `samples`, reused: it is one draw's working space and is
// never read after it.  The caller owns it, so a stack of lanes shares one.
export const sampleBuf = (w, prev) => {
  const n = Math.max(1, Math.floor(w))
  return prev?.length == n + 1 ? prev : new Float64Array(n + 1)
}


export class Lane {
  // A field the spec does not GIVE takes its default -- and a field it hands
  // over as `undefined` has not given it.
  //
  // Not `Object.assign(this, DEFAULTS, spec)`, which reads an explicit
  // `undefined` as a value and writes it over the default.  A host builds this
  // by naming every field, so any it has nothing for arrives exactly that way
  // (`axis: s.axis`) -- and `axis` is dereferenced rather than tested, so the
  // whole view died on mount for every host but the one that happened to supply
  // one (Joseph, 2026-09-04).
  constructor(spec) {
    Object.assign(this, DEFAULTS)
    for (const k in spec) if (spec[k] !== undefined) this[k] = spec[k]
  }


  // --- the axis ------------------------------------------------------------
  // t (0..1) <-> normalized x (0..1) across the visible axis
  tNorm(t) {
    const a = this.axis
    return ((this.logTime ? timeWarp(t) : t) - a.start) / (a.end - a.start)
  }


  normT(n) {
    const a = this.axis
    const t = a.start + n * (a.end - a.start)
    return this.logTime ? timeUnwarp(t) : t
  }


  // --- data <-> pixels -----------------------------------------------------
  // The view sits between the normalized axis and the pixels, so every reader
  // and every writer of a position picks it up here and no gesture code knows
  // the lane is zoomed or scrolled at all
  xOf(t) {
    const r = this.rect, z = this.view
    return r.x + (this.tNorm(t) - z.t0) / (z.t1 - z.t0) * r.w
  }


  yOf(v) {
    const r = this.rect, z = this.view
    return r.y + (1 - (v - z.v0) / (z.v1 - z.v0)) * r.h
  }


  // Where the pointer is on the axis, and the same clamped into the curve.  The
  // two differ only for a view wider than the curve, where past its ends there
  // is a position but nothing of the curve at it.
  rawT(x) {
    const r = this.rect, z = this.view
    return this.normT(z.t0 + (x - r.x) / r.w * (z.t1 - z.t0))
  }


  tOf(x) {return clamp(this.rawT(x), 0, 1)}


  // Unclamped, and clamped into the shape's own range: a handle may be dragged
  // outside 0..1 and a POINT may not (see content)
  rawV(y) {
    const r = this.rect, z = this.view
    return z.v0 + (1 - (y - r.y) / r.h) * (z.v1 - z.v0)
  }


  vOf(y) {return clamp(this.rawV(y), 0, 1)}


  // --- snapping ------------------------------------------------------------
  // Value snaps to the grid's divisions; time to whatever the host says, which
  // is bars for a lane on the song's axis.
  //
  // `free` is Alt held for this gesture, which turns the snap off without
  // touching the toolbar's toggle (see docs/Mouse_Input.md).
  snapV(v) {
    if (!this.snap || this.free) return v
    return Math.round(v * this.gridDiv) / this.gridDiv
  }


  snapT(t) {
    if (!this.snap || this.free) return t
    if (this.snapTo) return this.snapTo(t)
    return Math.round(t * this.gridDiv) / this.gridDiv
  }


  // --- what is under the pointer -------------------------------------------
  // The NEAREST point in reach, not the first: first-in-array-order let an
  // earlier point shadow a later one anywhere their discs overlap, which made
  // the later one unselectable at exactly the spacing where selecting matters.
  hitPoint(x, y) {
    const pts = this.points
    let at = -1, best = HR + PICK

    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(x - this.xOf(pts[i].t), y - this.yOf(pts[i].v))
      if (d < best) {best = d; at = i}
    }

    return at
  }


  // The bend dot between two points, by the segment it belongs to
  hitCurve(x, y) {
    const pts = this.points

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]
      if (!segMidVisible(a, b)) continue

      const tm = segAnchor(a, b)
      const vm = sampleCurve(pts, tm)
      if (Math.hypot(x - this.xOf(tm), y - this.yOf(vm)) < CR + PICK) return i
    }

    return -1
  }


  // Only the selected point's, since only those are drawn
  hitHandle(x, y) {
    const i = this.selected
    const p = this.bezier && i != null ? this.points[i] : null
    if (!p) return null

    for (const side of ['out', 'in']) {
      const at = handleAt(p, side)
      if (at && Math.hypot(x - this.xOf(at.t), y - this.yOf(at.v)) < BR + HPICK)
        return {index: i, side}
    }

    return null
  }


  content() {return contentOf(this.points, this.selected, this.bezier)}


  // --- the drawn curve -----------------------------------------------------
  // Its y for every pixel column, in one pass.  xOf/yOf are not called: this is
  // the one loop that runs per PIXEL rather than per point, and each of those
  // reads the rect and the window again.
  samples(ys) {
    const r    = this.rect
    const a    = this.axis
    const z    = this.view
    const pts  = this.points
    const n    = ys.length - 1
    const span = a.end - a.start
    const warp = this.logTime
    const ztw  = z.t1 - z.t0
    const zvw  = z.v1 - z.v0

    for (let px = 0; px <= n; px++) {
      const u = a.start + (z.t0 + (px / r.w) * ztw) * span
      const t = clamp(warp ? timeUnwarp(u) : u, 0, 1)
      ys[px] = r.y + (1 - (sampleCurve(pts, t) - z.v0) / zvw) * r.h
    }

    return ys
  }
}
