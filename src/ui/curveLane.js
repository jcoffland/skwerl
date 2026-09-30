import {sampleCurve, timeWarp, timeUnwarp} from '../algo/CurveShape.js'
import {snapPx} from './Canvas.js'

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

// The most repetitions of one shape drawn on a lane.  Past this they are a few
// pixels apart and the picture is the same whether they are drawn or not.
const REP_CAP = 256

// How much bigger a dot is drawn with the pointer ON it.  A SIZE as well as a
// color (voiceColor.hotColor), because the color is already taken on the dot
// the highlight has to survive on: a selected point is white, and a hover that
// only recolored it would say nothing there.
export const HOT = 2

// How far a stacked row's plot is inset from its own top, below the gap, in px:
// enough to clear a point handle, so one at v 1 and one at v 0 on the lane
// above are two whole handles apart rather than touching (see Rows.plot)
export const PAD = 6

// ...and from its bottom and its two ends: next to nothing, so a clip ends where
// the next row's header begins and runs out to the edges of the window (Joseph,
// 2026-09-27).  A curve holds its points clear of the edges itself, inside its
// clip (see Lane `inset`).
export const RIM = 2

// ...and a single lane's plot from its own ends: a point at t 0 or t 1 is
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
//   inset     whether its values are held a dot's radius clear of the rect's
//             top and bottom, so a point at v 0 or v 1 touches the edge rather
//             than being cut by it -- a curve in a stacked row, whose rect runs
//             to the row's edges (see Rows.plot).  Only the curve's mapping
//             moves: the rect is still what is framed and clipped.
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
  // `points` is a curve's payload and `notes` a note pattern's.  A lane carries
  // whichever its kind reads -- the Lane itself does not know which, and only
  // the painter for that kind ever looks (see ui/clipPaint.js) -- and `mode`
  // which of its values that painter shows (see ClipPaint.modes).
  points: [], notes: [], seq: null, peaks: null, audio: null, mode: null,
  logTime: false,
  snap: false, free: false, snapTo: null,
  gridDiv: 16, gridBase: 1, handles: 1, inset: false, bezier: false,
  selected: null,
  hotPoint: null, hotBend: null, repeat: false, loop: null,
}


// Positive remainder: JS `%` takes the sign of its left operand, so a position
// before a repeating shape's origin would wrap the wrong way
const wrap1 = t => t - Math.floor(t)


// [a, b] of the content, which may run past its end, as intervals of 0..1.
// A sliver past an end is rounding and not the next time round: a column
// ending on a kick's start took that kick's attack (7.000000000000001).
const TINY = 1e-9

const inContent = (a, b) => b <= 1 + TINY ? [[a, Math.min(b, 1)]]
  : a < 1 ? [[a, 1], [0, b - 1]] : [[a - 1, b - 1]]


// The least and greatest a curve takes over intervals `ivs` of 0..1, as
// [lo, hi]: the ends of each, every point inside, and a Bezier segment sampled
// along, since it can overshoot its ends -- a bend never does
const BEZ_N = 8

function extentOf(pts, ivs) {
  const out  = [Infinity, -Infinity]
  const take = v => {
    if (v < out[0]) out[0] = v
    if (out[1] < v) out[1] = v
  }

  for (const [p0, p1] of ivs) {
    take(sampleCurve(pts, p0))
    take(sampleCurve(pts, p1))

    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[i + 1]
      if (p0 < a.t && a.t < p1) take(a.v)
      if (!b || !(a.out || b.in) || p1 <= a.t || b.t <= p0) continue

      const t0 = Math.max(p0, a.t), t1 = Math.min(p1, b.t)
      for (let k = 1; k < BEZ_N; k++)
        take(sampleCurve(pts, t0 + (t1 - t0) * k / BEZ_N))
    }
  }

  return out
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
  // `layout` is rows of their OWN heights (see Rows.layout), null for every row
  // `rowH` tall.  `scale` is the canvas's bitmap px per CSS px, which puts every
  // edge these answer on the pixel grid (see onGrid); none leaves them as they
  // fall.
  constructor({area, rowH = 0, gap = 0, count = 1, scrollTop = 0,
    layout = null, scale = 0}) {
    this.area   = area
    this.rowH   = rowH
    this.gap    = gap
    this.count  = count
    this.top    = scrollTop
    this.pitch  = rowH + gap
    this.layout = rowH ? layout : null
    this.scale  = scale
  }


  // A rect with its edges on whole bitmap pixels.  Everything drawn from these
  // rows -- a row, its plot, a clip on it and the frame round that -- takes
  // its edges from here, so no two of them can round a shared edge two ways:
  // a curve showed a pixel past its clip's frame, and a line between two rows
  // sat a pixel off at some widths (Joseph, 2026-09-29).
  onGrid(r) {
    const s = this.scale
    if (!s) return r

    const x0 = snapPx(r.x, s), y0 = snapPx(r.y, s)
    return {x: x0, y: y0, w: snapPx(r.x + r.w, s) - x0,
      h: snapPx(r.y + r.h, s) - y0}
  }


  // Rows of their own heights: each `{h, head}`, `h` its `rowH` -- 0 for a row
  // not drawn at all, whose gap goes with it -- and `head` the px of a BAND
  // above its gap, which belongs to no plot (a group's header).  Worked out
  // once, since a Rows is built per read (see ui/LaneView.rows).
  static layout(sizes, rowH, gap) {
    if (!sizes) return null

    const tops = [0], h = [], head = []
    for (const s of sizes) {
      const rh = s?.h ?? rowH, bh = s?.head ?? 0

      h.push(rh)
      head.push(bh)
      tops.push(tops[tops.length - 1] + bh + (rh ? gap + rh : 0))
    }

    return {tops, h, head}
  }


  // Row i's own `rowH`, and how far down the stack it starts, its band included
  rh(i)  {return this.layout ? this.layout.h[i] ?? 0 : this.rowH}
  top0(i) {return this.layout ? this.layout.tops[i] : i * this.pitch}


  // Row i: what is PAINTED for that lane, the gap above its plot included.
  // That space belongs to the lanes -- the background, the grid and the play
  // head run through it, so the stack reads as one picture rather than a column
  // of boxes, and a band select can start in it.  A row not drawn is 0 tall.
  row(i) {return this.onGrid(this.rawRow(i))}

  rawRow(i) {
    const a = this.area
    if (!this.rowH) return a

    const L = this.layout
    if (!L) return {x: a.x, y: a.y + i * this.pitch - this.top, w: a.w,
      h: this.pitch}

    const h = L.h[i] ? this.gap + L.h[i] : 0
    return {x: a.x, y: a.y + L.tops[i] + L.head[i] - this.top, w: a.w, h}
  }


  // ...and the band above it, or null where it has none
  band(i) {
    const a = this.area, bh = this.layout?.head[i]
    if (!bh) return null

    return this.onGrid({x: a.x, y: a.y + this.layout.tops[i] - this.top,
      w: a.w, h: bh})
  }


  // How far along the row the axis runs, which every lane shares: the area less
  // the pad at either end.  Everything in window units is over THIS and not the
  // area -- a grid line, the loop, the cursor -- or the picture would disagree
  // with the shapes drawn on it by the pad (see ui/LaneView.xAt).
  span() {
    const a = this.area, px = this.rowH ? RIM : PADX
    return {x: a.x + px, w: Math.max(1, a.w - 2 * px)}
  }


  // ...and its PLOT, which is what 0..1 maps over.  Inset from the row on every
  // side, so nothing can be drawn or dragged into the space between two lanes or
  // past either end of the axis: it is margin that is painted, not axis.  A row
  // too short for one -- folded to its clips' headers -- has a plot 0 tall.
  plot(i) {
    const r = this.rawRow(i), s = this.span()
    if (!this.rowH) return this.onGrid({x: s.x, y: r.y, w: s.w, h: r.h})
    if (!r.h) return this.onGrid({x: s.x, y: r.y, w: s.w, h: 0})

    return this.onGrid({x: s.x, y: r.y + this.gap + PAD, w: s.w,
      h: Math.max(0, this.rh(i) - PAD - RIM)})
  }


  // Which row a y is in.  The whole ROW answers, half-gaps included: a press in
  // the space between two plots belongs to one of them, and the row is what says
  // which.  Clamped, so a press in the margin above or below the stack still
  // names a lane rather than nothing.  A band is its row's; a row not drawn is
  // never the answer, except by its band.
  at(y) {
    if (!this.rowH) return 0

    const yy = y - this.area.y + this.top
    const L  = this.layout
    if (!L) return clamp(Math.floor(yy / this.pitch), 0, this.count - 1)

    // The last row starting at or above it -- which skips every row with no
    // height, since the next starts where it does -- then back off the end
    // past any that are not drawn
    let lo = 0, hi = this.count - 1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (L.tops[m] <= yy) lo = m
      else hi = m - 1
    }

    while (lo && L.tops[lo] == L.tops[lo + 1]) lo--

    return lo
  }


  // The row whose band `y` is in, or -1
  bandAt(y) {
    if (!this.layout) return -1

    const i = this.at(y), b = this.band(i)
    return b && b.y <= y && y < b.y + b.h ? i : -1
  }


  // The rows a canvas `h` px tall actually shows.  This is the saving a canvas
  // per lane could never have: those repaint whether they are scrolled into view
  // or not, and a stack can be a hundred rows deep.  A row not drawn is shown
  // only for its band.
  visible(h) {
    if (!this.rowH) return this.count ? [0] : []

    // `ceil - 1` and not `ceil`: a row whose TOP is at exactly y + h has no
    // pixel on screen, so ceil alone drew one extra row every frame
    const y   = this.top - this.area.y
    const out = []
    const L   = this.layout

    if (!L) {
      const lo = Math.max(0, Math.floor(y / this.pitch))
      const hi = Math.min(this.count - 1, Math.ceil((y + h) / this.pitch) - 1)

      for (let i = lo; i <= hi; i++) out.push(i)
      return out
    }

    for (let i = this.at(this.area.y); i < this.count; i++) {
      if (y + h <= L.tops[i]) break
      if (y < L.tops[i + 1] && L.tops[i] < L.tops[i + 1]) out.push(i)
    }

    return out
  }


  // Every row together, on screen or not -- the canvas clips it.  The transport's
  // own marks run down the whole of it, which is what makes a stack read as one
  // timeline rather than as a column of plots.
  box() {
    const a = this.area
    if (!this.rowH) return a

    const h = this.layout ? this.layout.tops[this.count] : this.count * this.pitch
    return {x: a.x, y: a.y - this.top, w: a.w, h}
  }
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
    this.pad = this.inset ? HR * this.handles : 0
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
    const r = this.rect, z = this.view, p = this.pad
    return r.y + p + (1 - (v - z.v0) / (z.v1 - z.v0)) * (r.h - 2 * p)
  }


  // Where the pointer is on the axis, and the same clamped into the curve.  The
  // two differ only for a view wider than the curve, where past its ends there
  // is a position but nothing of the curve at it.
  rawT(x) {
    const r = this.rect, z = this.view
    return this.normT(z.t0 + (x - r.x) / r.w * (z.t1 - z.t0))
  }


  // A REPEATING lane wraps instead of clamping: past its end the shape starts
  // again, so what is under the pointer out there is the same shape at the
  // phase it is showing -- which is what makes a point in the third repetition
  // the same point as in the first, since it IS the same point (see reps).
  tOf(x) {return this.fold(this.rawT(x))}


  // A position on the axis folded into what actually repeats.
  //
  // Which is the LOOP where there is one: a clip plays a WINDOW into its curve
  // -- [from, to] of it -- and repeats that, not the whole shape (see
  // engine/clips.phaseOf).  No loop, and it is the shape's own 0..1, which is
  // the same statement with from 0 and to 1.
  // Twice round, as phaseOf goes: into the WINDOW, and then into the SHAPE.
  //
  // The second wrap is the one this did not do.  A region is a phase offset
  // plus a width, so it can run past the end of the curve and come round to the
  // beginning -- which is exactly what a left trim leaves behind.  Folded into
  // the window alone, the part of it past the end was sampled past t=1, where
  // sampleCurve clamps: the clip drew the shape's last value held flat for the
  // whole of the stretch that should have started over (Joseph, 2026-09-20).
  //
  // Which is why the lane and the DSP disagreed while the face did not: the
  // face draws the points, and only these two read the region.
  fold(t) {
    const l = this.loop
    const w = l ? l.to - l.from : 1

    const at = !this.repeat ? clamp(t, l ? l.from : 0, l ? l.to : 1)
      : !l    ? wrap1(t)
      : w <= 0 ? l.from
      : l.from + wrap1((t - l.from) / w) * w

    // `wrap1` alone would take the far endpoint to 0; a shape ends AT 1
    return at < 0 || 1 < at ? wrap1(at) : at
  }


  // Whether a point is in what PLAYS.  A clip loops a window into its curve,
  // and the points outside that window are part of the shape but not part of
  // what the clip does -- drawn at their own t they land inside the window's
  // repetitions, which reads as the shape wrapping round on itself (Joseph,
  // 2026-09-19).
  inLoop(t) {
    const l = this.loop
    if (!l) return true
    if (l.from - EPS <= t && t <= l.to + EPS) return true

    // The region wraps where it runs past the end of the shape, so a point
    // BEFORE it can still be in what plays -- one shape further along (see fold)
    return 1 < l.to && t + 1 <= l.to + EPS
  }


  // How far apart two repetitions are, on the axis: the loop's width, or the
  // whole shape where there is no loop
  period() {
    const l = this.loop
    return l ? Math.max(1e-9, l.to - l.from) : 1
  }


  // Which repetitions of the shape are on this lane's axis, as whole offsets to
  // add to a point's own t -- `xOf(p.t + k)` is where that point sits in the
  // k-th one, the mapping being affine in exactly that coordinate.
  //
  // One, [0], for a lane that does not repeat, so every caller can loop over
  // this without asking.  Capped: zoomed out far enough a clip can hold
  // thousands, and past the point where one is a few pixels wide there is
  // nothing to see and nothing to aim at.
  reps(minPx = 0) {
    const a = this.axis
    if (!this.repeat) return [0]

    const w = this.rect.w / (a.end - a.start) /
      ((this.view.t1 - this.view.t0) || 1)

    if (minPx && w < minPx) return []

    // In units of the PERIOD, which is the loop's width where there is one --
    // `xOf(p.t + k)` puts a point in the k-th repetition only if a repetition
    // is that far along the axis
    const p   = this.period()
    const out = []

    for (let k = Math.floor(a.start / p) * p; k <= a.end; k += p) {
      out.push(k)
      if (REP_CAP <= out.length) break
    }

    return out
  }


  // Where the drawn shape RESTARTS, as positions on the axis -- every place
  // `fold` jumps, and so every place a repeat boundary is worth a line.
  //
  // There are TWO kinds and the old line drew neither reliably, because it took
  // `reps` -- offsets anchored to the period, which is what puts a POINT in its
  // k-th copy and not where anything comes round:
  //
  //   the LOOP comes round, at from + k*w
  //   the SHAPE comes round inside it, wherever the region crosses the end of
  //   the curve -- which is what a left trim leaves behind
  //
  // Where the region is a whole number of shapes wide the loop's own wrap is
  // continuous: it lands exactly where the shape wraps, so the only line is the
  // shape's.  Drawing the loop's regardless put the boundary a fraction of a
  // period out and left the real one unmarked -- dragging a left edge slid a
  // line in from the right while the place the curve actually started over had
  // nothing on it (Joseph, 2026-09-20).
  bounds(minPx = 0) {
    const a    = this.axis
    const from = this.loop ? this.loop.from : 0
    const w    = this.period()

    // Too fine to read, as reps is: past this there is nothing to see
    const px = this.rect.w / (a.end - a.start) /
      ((this.view.t1 - this.view.t0) || 1)
    if (minPx && px * Math.min(w, 1) < minPx) return []

    const out = []
    const add = u => {
      if (u <= a.start + EPS || a.end - EPS <= u) return
      if (!out.some(v => Math.abs(v - u) < EPS)) out.push(u)
    }

    // Whether the loop coming round is a JUMP.  The shape phase it leaves is
    // the limit from BELOW, which is 1 and not 0 where the region ends exactly
    // on the end of the curve -- reading it as 0 said a clip repeating its
    // whole curve had no boundaries at all.  The phase it ENTERS at is the
    // limit from above, 0 and not 1 where the region starts a rounding error
    // short of the curve's start: an `off` of 0.9999999999999982 read as
    // leaving at 1 and entering at 1, and a clip repeating 74 times showed no
    // boundary at all (Joseph, 2026-09-29).
    const leave = wrap1(from + w) < EPS ? 1 : wrap1(from + w)
    const enter = 1 - wrap1(from) < EPS ? 0 : wrap1(from)
    const jumps = EPS < Math.abs(leave - enter)

    const last = this.repeat ? Math.ceil((a.end - from) / w) : 0

    for (let k = 0; k <= last && out.length < REP_CAP; k++) {
      const base = from + k * w

      if (0 < k && jumps) add(base)

      // ...and the shape coming round INSIDE this repetition, which is the
      // region running past the end of the curve
      for (let m = Math.ceil(from + EPS); m < from + w - EPS; m++)
        add(base + (m - from))
    }

    return out.sort((p, q) => p - q)
  }


  // Unclamped, and clamped into the shape's own range: a handle may be dragged
  // outside 0..1 and a POINT may not (see content)
  rawV(y) {
    const r = this.rect, z = this.view, p = this.pad
    return z.v0 + (1 - (y - r.y - p) / (r.h - 2 * p)) * (z.v1 - z.v0)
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


  // The grid's own step, in axis t: a BAR over `gridDiv`, where `gridBase` says
  // how much of the axis a bar is.  1 for a shape that is a length unto itself
  // -- a Curve, a transfer curve -- so those divide the whole as they always
  // did; 1/bars for a clip, whose shape is a number of bars long and whose
  // grid is a note division of one of them (Joseph, 2026-09-20).
  //
  // What is DRAWN coarsens from here as the view zooms out (see
  // LaneView.timeStep); what SNAPS never does, or the same drag would land
  // somewhere else at a different zoom.
  get gridStep() {return this.gridBase / Math.max(1, this.gridDiv)}


  snapT(t) {
    if (!this.snap || this.free) return t
    if (this.snapTo) return this.snapTo(t)

    const q = this.gridStep
    return 0 < q ? Math.round(t / q) * q : t
  }


  // --- what is under the pointer -------------------------------------------
  // The NEAREST point in reach, not the first: first-in-array-order let an
  // earlier point shadow a later one anywhere their discs overlap, which made
  // the later one unselectable at exactly the spacing where selecting matters.
  hitPoint(x, y) {
    const pts = this.points
    let at = -1, best = HR + PICK

    // Every REPETITION on show, not only the first: a repeated shape is one
    // shape drawn several times, so a point in the third copy is the same point
    // as in the first and has to be grabbable there (Joseph, 2026-09-19).
    // Moving it moves all of them, because there is only one.
    for (const k of this.reps(6))
      for (let i = 0; i < pts.length; i++) {
        if (!this.inLoop(pts[i].t)) continue

        const d = Math.hypot(x - this.xOf(pts[i].t + k), y - this.yOf(pts[i].v))
        if (d < best) {best = d; at = i}
      }

    return at
  }


  // The bend dot between two points, by the segment it belongs to
  hitCurve(x, y) {
    const pts = this.points

    for (const k of this.reps(6))
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1]
        if (!segMidVisible(a, b) || !this.inLoop(a.t)) continue

        const tm = segAnchor(a, b)
        const vm = sampleCurve(pts, tm)
        if (Math.hypot(x - this.xOf(tm + k), y - this.yOf(vm)) < CR + PICK)
          return i
      }

    return -1
  }


  // Only the selected point's, since only those are drawn
  hitHandle(x, y) {
    const i = this.selected
    const p = this.bezier && i != null ? this.points[i] : null
    if (!p) return null

    for (const k of this.reps(6))
      for (const side of ['out', 'in']) {
        const at = handleAt(p, side)
        if (at &&
            Math.hypot(x - this.xOf(at.t + k), y - this.yOf(at.v)) < BR + HPICK)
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
    const r   = this.rect
    const z   = this.view
    const pts = this.points
    const zvw = z.v1 - z.v0
    const y0  = r.y + this.pad, h = r.h - 2 * this.pad

    this.phases(ys)                    // in place: t per column, then its y

    for (let px = 0; px < ys.length; px++)
      ys[px] = y0 + (1 - (sampleCurve(pts, ys[px]) - z.v0) / zvw) * h

    return ys
  }


  // ...and the POSITION every pixel column is at, folded into what repeats.
  // The same walk, for a body that is not a curve: a waveform is indexed by
  // 0..1 of its content, so folding here is what makes a clip longer than its
  // content repeat the file instead of stretching it over the whole block
  // (Joseph, 2026-09-20 -- which is what a sample clip did, while its five
  // repeat lines were drawn correctly around it).
  phases(ts) {
    const n = ts.length - 1
    for (let px = 0; px <= n; px++) ts[px] = this.fold(this.uAt(px))

    return ts
  }


  // Where pixel `px` of the rect is on the axis, unwarped
  uAt(px) {
    const a = this.axis, z = this.view
    const u = a.start + (z.t0 + px / this.rect.w * (z.t1 - z.t0)) * (a.end - a.start)

    return this.logTime ? timeUnwarp(u) : u
  }


  // One whole time round of what plays, as intervals of 0..1 of the content
  round() {
    const from = this.loop ? this.loop.from : 0
    return inContent(from, from + this.period())
  }


  // What pixels `x0` to `x1` of the rect cover of the content, as intervals of
  // 0..1 of it: one, or more where what plays comes round inside them -- or
  // null for a whole time round or more (see `round`).
  //
  // What a picture of the content has to take its extremes over.  One value
  // per pixel is the content sampled at a stride the zoom sets: a kick every
  // beat, zoomed out, drew as kicks slowed down, stretched and reversed
  // (Joseph, 2026-09-29; see curvePaint.paintWave, envelope).
  cover(x0, x1) {
    const u0 = this.uAt(x0), u1 = this.uAt(x1)
    if (!this.repeat) return [[this.fold(u0), this.fold(u1)]]

    const from = this.loop ? this.loop.from : 0
    const w    = this.period()
    if (w <= u1 - u0) return null

    const q0 = wrap1((u0 - from) / w) * w, q1 = q0 + u1 - u0

    return q1 <= w * (1 + TINY) ? inContent(from + q0, from + Math.min(q1, w))
      : [...inContent(from + q0, from + w), ...inContent(from, from + q1 - w)]
  }


  // The curve's least and greatest over what each pixel column covers, as the
  // y of each: the greatest into `top`, the least into `bot`, one per column
  // of `samples` and centred on it -- inside the rect, whose edges are the
  // clip's.  A column covering one value of the curve is that value; one
  // covering a stretch of it shows all of it.
  envelope(top, bot) {
    const w = this.rect.w
    let whole = null

    for (let px = 0; px < top.length; px++) {
      const cov = this.cover(Math.max(0, px - 0.5), Math.min(w, px + 0.5))
      const [lo, hi] = cov ? extentOf(this.points, cov)
        : whole ??= extentOf(this.points, this.round())

      top[px] = this.yOf(hi)
      bot[px] = this.yOf(lo)
    }
  }
}
