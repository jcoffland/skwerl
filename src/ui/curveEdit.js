import {handleMode, SMAX, sampleCurve} from '../algo/CurveShape.js'
import {EPS} from './curveLane.js'

// What an edit to a breakpoint curve DOES, as operations on a plain point array.
//
// Everything here works on a WORKING COPY and mutates it in place: a gesture
// clones the settled shape once, moves it per pointer event, and commits it on
// release (see ui/LaneView.vue).  Nothing reads a lane, a canvas or a component,
// so a position arrives already in data space -- snapped, clamped to the axis,
// whatever the lane decided -- and what is left is the shape's own rules.
//
// Which is what makes them testable in Node (see test/lanes.js), and is why the
// cross-lane group drag is possible at all: the bounds a group may move within
// are RETURNED rather than applied, so a host can intersect the bounds of every
// lane a group spans before committing to one delta.

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// How far a fresh pair of Bezier handles reaches, as a fraction of the shorter
// neighbouring span.  A third is the length that makes a cubic exactly the
// straight line it started from, so anything less is visibly a bend and anything
// more overshoots before it has been touched.
const BLEN = 1 / 3


// A point copied field for field.  EVERY optional field has to be listed here: a
// drag's working copy is made by this, so one left out is a field the shape loses
// the moment anything is dragged.  Copied rather than shared, since a drag
// mutates the working shape in place and a handle held by reference would edit
// the committed one under it.
//
// And a zero is DROPPED, which is the format's own rule (see
// CurveShape.pointsOf).  It has to be enforced HERE: a commit goes straight to
// the host, so what this returns is what gets stored -- the format's own gate is
// not in that path at all.
export function clonePoints(pts) {
  return pts.map(p => {
    const q = {t: p.t, v: p.v}
    if (p.c)    q.c    = p.c
    if (p.s)    q.s    = p.s
    if (p.out)  q.out  = {t: p.out.t, v: p.out.v}
    if (p.in)   q.in   = {t: p.in.t,  v: p.in.v}
    if (p.mode) q.mode = p.mode
    return q
  })
}


// A point into a sorted list, at the place its own t puts it
export function insertPoint(pts, p) {
  let k = pts.findIndex(q => p.t < q.t)
  if (k < 0) k = pts.length
  pts.splice(k, 0, p)
  return k
}


// One point moved.  Endpoints keep their t -- they are what the axis IS -- and an
// interior point stays ordered between its neighbours.
export function movePoint(pts, i, t, v) {
  const last = pts.length - 1
  pts[i].v = v
  if (i && i < last)
    pts[i].t = clamp(t, pts[i - 1].t + EPS, pts[i + 1].t - EPS)
}


// A point out, if it is one that may go: the endpoints are permanent.
//
// Bounded against the shape being EDITED and not against the host's prop, which
// is a real difference: a commit is a round trip, so the prop can still hold a
// shorter shape from before the last edit and an interior point would be refused
// for being past its end.
export function removeAt(pts, i) {
  if (i <= 0 || pts.length - 1 <= i) return false
  pts.splice(i, 1)
  return true
}


// ...and a whole group, as one edit -- so one undo puts it all back
export function removeSet(pts, picked) {
  const last = pts.length - 1
  const kill = new Set([...picked].filter(i => 0 < i && i < last))
  if (!kill.size) return null

  return pts.filter((_, i) => !kill.has(i))
}


// --- moving a group ---------------------------------------------------------
// How far the group may move without any member crossing something that does not
// move with it: an unpicked neighbour, or an endpoint, which never moves in t.
//
// Returned rather than applied, so a host can intersect what several lanes allow
// before settling on one delta (see applyGroup).
export function groupBounds(o, picked) {
  const last = o.length - 1
  let lo = -Infinity, hi = Infinity, vlo = -Infinity, vhi = Infinity

  for (const i of picked) {
    vlo = Math.max(vlo, -o[i].v)
    vhi = Math.min(vhi, 1 - o[i].v)
    if (!i || i == last) continue

    let a = i - 1
    while (0 < a && picked.has(a)) a--
    let b = i + 1
    while (b < last && picked.has(b)) b++

    lo = Math.max(lo, o[a].t + EPS - o[i].t)
    hi = Math.min(hi, o[b].t - EPS - o[i].t)
  }

  return {lo, hi, vlo, vhi}
}


// The group, moved as one: the members keep their offsets from each other, since
// the anchor's snapped target is what set the delta -- snapping each of them
// would collapse the group onto the grid.
export function applyGroup(w, o, picked, dt, dv) {
  const last = o.length - 1

  for (const i of picked) {
    w[i].v = o[i].v + dv
    if (i && i < last) w[i].t = o[i].t + dt
  }
}


// --- what a gesture carries -------------------------------------------------
// Which lanes a gesture spans and what it takes from each: the whole selection
// where the pressed point is IN it, else that point alone -- the rule the graph
// uses for a Ctrl-drag, so grabbing something outside the selection cannot
// silently take the selection with it.
//
// Shared by the group drag and the copy, which is what makes the two AGREE: a
// Ctrl-drag copies exactly the points a Delete would remove (Joseph,
// 2026-09-04).  It used to read one lane's set, so a copy took the part of the
// selection that happened to be in the row you grabbed.
export function runOf(picked, lane, index) {
  let n = 0
  for (const s of picked.values()) n += s.size

  if (!picked.get(lane)?.has(index) || n < 2)
    return new Map([[lane, [index]]])

  return new Map([...picked].map(([k, s]) => [k, [...s].sort((a, b) => a - b)]))
}


// --- copying a run ----------------------------------------------------------
// How far a run may be laid: inside the curve, since a copy landing on an
// endpoint would be a second point at a t that already has a permanent one.
//
// Returned rather than applied, for the reason `groupBounds` is: a copy spanning
// several lanes has ONE delta, so every lane's bounds have to be intersected
// before it is settled.
export function copyBounds(o, src) {
  const lo = Math.min(...src.map(i => o[i].t))
  const hi = Math.max(...src.map(i => o[i].t))

  return {lo: EPS - lo, hi: 1 - EPS - hi}
}


// The run again, laid `dt` further along.  Horizontal only: a copy is a piece of
// this curve repeated at another time, so it keeps its values, its bends and its
// handles and moves in t alone.
//
// Rebuilt from the original on every move rather than nudged: the copies are new
// points among the old ones, so an incremental edit would have to find them again
// each time through a list whose indexes it has just changed.
export function copyRun(o, src, dt) {
  const copies = clonePoints(src.map(i => o[i]))
  copies.forEach((p, k) => {p.t = o[src[k]].t + dt})

  // Sorted, and stable: where a copy lands on an existing point the original
  // stays first, so the pair reads as a step up or down at that t
  return {copies, points: [...clonePoints(o), ...copies].sort((a, b) => a.t - b.t)}
}


// --- doubling ---------------------------------------------------------------
// The shape again after itself, in the same 0..1: two copies where there was
// one.  What it is FOR is the pair of things that read a shape's length from
// outside it -- a clip's repeat boundary, a Curve's time base -- where doubling
// the length and the shape together leaves what plays unchanged and the period
// twice as long (see components/ClipEditor.double).
//
// The join needs TWO points a hair apart, not one: the copy starts where the
// original ended, and a single point there would ramp from one to the other
// across the whole second half instead of starting over.
export function doublePoints(pts) {
  const out = []

  for (const k of [0, 1])
    for (const p of pts) {
      const t = (p.t + k) / 2

      if (out.length && t - out[out.length - 1].t < EPS)
        out.push({...p, t: t + EPS})
      else out.push({...p, t})
    }

  return out
}


// The same shape over a DIFFERENT length, in the two ways that can mean.
//
//   scale   the shape stretches with it: every point keeps its share of the
//           span, and what plays is the same curve faster or slower
//   else    the shape stays where it is in TIME -- so growing appends silence
//           and shrinking chops, exactly as a clip's edges do to a curve
//
// `from` and `to` are the old and new lengths, in whatever unit the caller
// counts in; only their ratio is used.  The points are 0..1 of the length
// either way, which is why a stretch is the identity here.
export function resizeCurve(pts, from, to, scale) {
  if (scale || !(0 < from) || !(0 < to)) return clonePoints(pts)

  const k   = from / to               // where an old t lands on the new span
  const out = []

  for (const p of pts) {
    const t = p.t * k
    if (1 + EPS < t) break            // past the new end: chopped
    out.push({...p, t: Math.min(1, t)})
  }

  // Shrunk: the shape is cut mid-flight, so the new end takes the value it had
  // there rather than whatever the last surviving point said
  if (to < from) {
    const at = sampleCurve(pts, Math.min(1, 1 / k))

    if (out.length && 1 - EPS <= out[out.length - 1].t) out.pop()
    out.push({t: 1, v: at})

  // Grown: what was added was never drawn, so it is silent -- and the shape
  // ends where it ended rather than ramping across the new room
  } else if (from < to) {
    const last = out[out.length - 1]

    if (last && last.t < 1 - EPS) {
      out.push({t: Math.min(1, last.t + EPS), v: 0})
      out.push({t: 1, v: 0})
    }
  }

  return out.length < 2 ? clonePoints(pts) : out
}


// --- bending a segment ------------------------------------------------------
// The bend, set from a point on the segment: up and down is how MUCH, left and
// right is WHERE.  The two are independent because the anchor is what the warp is
// applied at, so the curve passes through exactly `warp(0.5, c)` there wherever it
// has been slid to -- which is why this still solves c from the value under the
// pointer with the closed form it always did (see algo/CurveShape.skew).
//
// Neither axis is snapped by the caller: the grid is for placing points in time,
// and this is the shape of the run between two of them.  Both fields are absent
// rather than zero, as the format wants them.
export function setBend(a, b, v, t) {
  const r    = clamp((v - a.v) / (b.v - a.v), 0.02, 0.98)
  const c    = clamp(Math.log((1 - r) / r) / 3, -1, 1)
  const span = b.t - a.t
  const p    = span ? clamp((t - a.t) / span, 0, 1) : 0.5
  const s    = clamp(2 * p - 1, -SMAX, SMAX)

  if (c) a.c = c
  else delete a.c
  if (s) a.s = s
  else delete a.s
}


// Straight is BOTH of them: a segment left bent at 0 but anchored off the middle
// is a straight line whose dot has wandered
export function straighten(p) {
  delete p.c
  delete p.s
}


// --- Bezier handles ---------------------------------------------------------
// Both of a point's handles held to the FORMAT's range and nothing tighter: an
// offset is at most 1 either way (see CurveShape.handleOf).
//
// They used to be clamped into their own segment, because past its end t(s) folds
// back and the shape stops being a function -- but the evaluator clamps a control
// point as it READS it, so that invariant was already safe, and enforcing it here
// only made the handle fight the pointer and sometimes put it somewhere
// unreachable (Joseph, 2026-09-02).  The cost, stated: a handle dragged past its
// neighbour goes where it is put and stops changing the curve.
export function fitHandles(pts, i) {
  for (const side of ['out', 'in']) {
    const h = pts[i][side]
    if (!h) continue

    h.t = clamp(h.t, -1, 1)
    h.v = clamp(h.v, -1, 1)
  }
}


// The opposite handle, made to satisfy the mode: mirrored for `sym`, collinear at
// its own length for `smooth`, left alone for a corner
export function follow(p, side, mode) {
  const other = side == 'out' ? 'in' : 'out'
  const h     = p[side]

  if (mode == 'sym') return void (p[other] = {t: -h.t, v: -h.v})
  if (mode != 'smooth') return

  const was = Math.hypot(p[other].t, p[other].v)
  const now = Math.hypot(h.t, h.v)
  if (now) p[other] = {t: -h.t / now * was, v: -h.v / now * was}
}


// One handle set, with its opposite following the mode the pair is in -- which is
// what keeps a smooth join smooth while it is dragged.  The mode is passed in and
// held for the whole gesture rather than re-read per move: read per move it could
// FLIP mid-gesture, and a corner dragged near collinear would start moving the
// other handle.
export function setHandle(pts, i, side, off, mode) {
  const p     = pts[i]
  const other = side == 'out' ? 'in' : 'out'

  p[side] = {t: off.t, v: off.v}
  fitHandles(pts, i)

  if (p[other]) follow(p, side, mode)
  fitHandles(pts, i)
}


// The mode, stored -- and the handles made to satisfy it, which is what makes the
// stored one TRUE.  Modes are claims about a PAIR, so a point with one handle
// takes none: there is nothing for the other side to mirror.
export function setMode(pts, i, mode) {
  const p = pts[i]
  if (!p.out || !p.in) return void delete p.mode

  p.mode = mode
  if (mode == 'sym' || mode == 'smooth') follow(p, 'out', mode)
  // A quarter turn, which is an angle nobody can mistake for a rounding error
  else p.in = {t: -p.out.v, v: p.out.t}

  fitHandles(pts, i)
}


// A fresh pair, along the chord through the point so the shape does not jump when
// they appear -- and on the side there IS a segment, only.
//
// An endpoint has one, so it gets one handle: a zero-length one on the other side
// sat exactly on top of its point, where the handle hit test runs before the
// point's and so caught every press meant for the point -- an endpoint that could
// not be dragged again.
export function freshHandles(pts, i) {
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

  setMode(pts, i, 'sym')
}


// Symmetric, smooth, a corner, off -- and round.  Off first, because a point
// without handles is where every shape starts and giving it a mirrored pair is
// what "make this curve" means.
//
// A LIST rather than a derivation from the handles, which is what storing the mode
// buys: read back off them, `sym` was unreachable unless the spans either side of
// the point happened to be equal, because a fresh pair over unequal spans is
// collinear without being mirrored.
const NEXT_MODE = {sym: 'smooth', smooth: 'corner'}

export function cycleHandles(w, i) {
  // The RESOLVED mode, so a shape drawn before modes were stored advances from
  // what its handles say rather than falling straight off the end
  const mode = handleMode(w[i])

  if (!mode) freshHandles(w, i)
  else if (NEXT_MODE[mode]) setMode(w, i, NEXT_MODE[mode])
  // A corner, or a single handle on an endpoint, which has nowhere left to go: off
  else {delete w[i].out; delete w[i].in; delete w[i].mode}
}
