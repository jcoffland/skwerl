// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {handleMode, SMAX, sampleCurve, MAX_POINTS} from '../../../algo/CurveShape.js'
import {ItemEdit} from '../../editor/ItemEdit.js'
import {freeform} from '../../pointer.js'
import {EPS, HR, CR, BR, handleAt, segAnchor, segMidVisible, levelDiv}
  from '../Lane.js'

// What an edit to a breakpoint curve DOES, as operations on a plain point array.
//
// Everything here works on a WORKING COPY and mutates it in place: a gesture
// clones the settled shape once, moves it per pointer event, and commits it on
// release (see CurveEdit, at the end).  Nothing reads a lane, a canvas or a
// component, so a position arrives already in data space -- snapped, clamped to
// the axis, whatever the lane decided -- and what is left is the shape's own
// rules.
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
// interior point stays ordered between its neighbours.  `open`: the last point
// is not an end, and goes as far as the axis does (see CurveEdit.open).
export function movePoint(pts, i, t, v, open = false) {
  const last = pts.length - 1
  pts[i].v = v
  if (i && (open || i < last))
    pts[i].t = clamp(t, pts[i - 1].t + EPS, i < last ? pts[i + 1].t - EPS : 1)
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
// move with it: an unpicked neighbour, or an endpoint, which never moves in t
// -- or, `open`, the end of the axis, where the last point is not an end.
//
// Returned rather than applied, so a host can intersect what several lanes allow
// before settling on one delta (see applyGroup).
export function groupBounds(o, picked, open = false) {
  const last  = o.length - 1
  const moves = k => picked.has(k) && 0 < k && (open || k < last)
  let lo = -Infinity, hi = Infinity, vlo = -Infinity, vhi = Infinity

  for (const i of picked) {
    vlo = Math.max(vlo, -o[i].v)
    vhi = Math.min(vhi, 1 - o[i].v)
    if (!moves(i)) continue

    let a = i - 1
    while (moves(a)) a--
    let b = i + 1
    while (b <= last && moves(b)) b++

    lo = Math.max(lo, o[a].t + EPS - o[i].t)
    hi = Math.min(hi, (b <= last ? o[b].t - EPS : 1) - o[i].t)
  }

  return {lo, hi, vlo, vhi}
}


// The group, moved as one: the members keep their offsets from each other, since
// the anchor's snapped target is what set the delta -- snapping each of them
// would collapse the group onto the grid.
export function applyGroup(w, o, picked, dt, dv, open = false) {
  const last = o.length - 1

  for (const i of picked) {
    w[i].v = o[i].v + dv
    if (i && (open || i < last)) w[i].t = o[i].t + dt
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
// endpoint would be a second point at a t that already has a permanent one --
// or, `open`, out to the end of the axis, the last point being no end.
//
// Returned rather than applied, for the reason `groupBounds` is: a copy spanning
// several lanes has ONE delta, so every lane's bounds have to be intersected
// before it is settled.
export function copyBounds(o, src, open = false) {
  const lo = Math.min(...src.map(i => o[i].t))
  const hi = Math.max(...src.map(i => o[i].t))

  return {lo: EPS - lo, hi: (open ? 1 : 1 - EPS) - hi}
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
// twice as long (see ui/kinds/curve/CurveEditor.double).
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


// --- time ------------------------------------------------------------------
// What a span of TIME does to a curve, as algo/timeRange.js says it does to a
// pattern's notes: deleting it closes the gap up, inserting opens one, and
// duplicating repeats what is inside -- everything after it moving on.  The
// curve's LENGTH goes with it, since its points are 0..1 of it: `len` is that
// length in whatever the caller counts it in, and each hands back {points,
// len}.  [t0, t1] is in the curve's own t.
//
// Where two pieces of the shape meet that did not meet before, the join is a
// STEP: a point where one piece ends and another a hair later where the next
// begins, so neither is bent to reach the other.

// The points over a length of `k` times the old one, back onto 0..1 -- the
// ends exactly on it
const refit = (pts, k) => {
  const out = pts.map(p => ({...p, t: p.t / k}))
  out[0].t = 0
  out[out.length - 1].t = 1
  return out
}


export function deleteSpan(pts, t0, t1, len) {
  const by = t1 - t0
  if (!(EPS < by) || 1 - EPS <= by) return null

  const a   = sampleCurve(pts, t0), b = sampleCurve(pts, t1)
  const out = clonePoints(pts.filter(p => p.t < t0 - EPS))

  if (EPS < t0) out.push({t: t0, v: a})
  if (t1 < 1 - EPS && (t0 <= EPS || EPS < Math.abs(a - b)))
    out.push({t: t0 <= EPS ? 0 : t0 + EPS, v: b})
  for (const p of clonePoints(pts.filter(p => t1 + EPS < p.t)))
    out.push({...p, t: p.t - by})

  return {points: refit(out, 1 - by), len: len * (1 - by)}
}


// ...a gap opened at t0, the value there held across it
export function insertSpan(pts, t0, t1, len) {
  const by = t1 - t0
  if (!(EPS < by)) return null

  const a   = sampleCurve(pts, t0)
  const out = clonePoints(pts.filter(p => p.t < t0 - EPS))

  out.push({t: t0, v: a}, {t: t0 + by, v: a})
  for (const p of clonePoints(pts.filter(p => t0 + EPS < p.t)))
    out.push({...p, t: p.t + by})

  return {points: refit(out, 1 + by), len: len * (1 + by)}
}


// ...and what is in [t0, t1] again straight after it
export function duplicateSpan(pts, t0, t1, len) {
  const by = t1 - t0
  if (!(EPS < by)) return null

  const a    = sampleCurve(pts, t0), b = sampleCurve(pts, t1)
  const out  = clonePoints(pts.filter(p => p.t < t1 - EPS))
  const span = clonePoints(pts.filter(p => t0 + EPS < p.t && p.t < t1 - EPS))

  out.push({t: t1, v: b}, {t: t1 + EPS, v: a})
  for (const p of span) out.push({...p, t: p.t + by})
  out.push({t: t1 + by, v: b})
  for (const p of clonePoints(pts.filter(p => t1 + EPS < p.t)))
    out.push({...p, t: p.t + by})

  return {points: refit(out, 1 + by), len: len * (1 + by)}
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


// --- what is under the pointer ----------------------------------------------
// Each over a Lane (see ui/kinds/Lane.js), whose mapping and repetitions say
// where on the canvas a point of the curve is.

// What can be GRABBED, added to the radius a dot is drawn at: a fixed reach, so
// the small dots a short lane draws are no harder to catch than a panel's big
// ones
const PICK  = 4
const HPICK = 5


// The NEAREST point in reach, not the first: first-in-array-order let an
// earlier point shadow a later one anywhere their discs overlap, which made
// the later one unselectable at exactly the spacing where selecting matters.
export function hitPoint(L, x, y) {
  const pts = L.points
  let at = -1, best = HR + PICK

  // Every REPETITION on show, not only the first: a repeated shape is one
  // shape drawn several times, so a point in the third copy is the same point
  // as in the first and has to be grabbable there (Joseph, 2026-09-19).
  // Moving it moves all of them, because there is only one.
  for (const k of L.reps(6))
    for (let i = 0; i < pts.length; i++) {
      if (!L.inLoop(pts[i].t)) continue

      const d = Math.hypot(x - L.xOf(pts[i].t + k), y - L.yOf(pts[i].v))
      if (d < best) {best = d; at = i}
    }

  return at
}


// The bend dot between two points, by the segment it belongs to
export function hitCurve(L, x, y) {
  const pts = L.points

  for (const k of L.reps(6))
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]
      if (!segMidVisible(a, b) || !L.inLoop(a.t)) continue

      const tm = segAnchor(a, b)
      const vm = sampleCurve(pts, tm)
      if (Math.hypot(x - L.xOf(tm + k), y - L.yOf(vm)) < CR + PICK) return i
    }

  return -1
}


// Only the selected point's, since only those are drawn
export function hitHandle(L, x, y) {
  const i = L.selected
  const p = L.bezier && i != null ? L.points[i] : null
  if (!p) return null

  for (const k of L.reps(6))
    for (const side of ['out', 'in']) {
      const at = handleAt(p, side)
      if (at && Math.hypot(x - L.xOf(at.t + k), y - L.yOf(at.v)) < BR + HPICK)
        return {index: i, side}
    }

  return null
}


// --- the gestures -----------------------------------------------------------
// What a curve's POINT is to the editor base's gestures (see
// ui/editor/ItemEdit.js): a dot at a time and a value, taken by the dot to
// move it -- the selection with it, no member passing a neighbour it does not
// carry, the endpoints fixed in time -- or by the selected one's Bezier
// handles, or by a segment's bend dot.  Draw writes one where it lands and
// drags it; Erase takes the points it crosses; Cut writes a point where it
// lands on the curve, which changes nothing about the shape but gives it a
// place to be taken hold of.
//
// Several ENTRIES where a stack of lanes lets its curve clips be edited in
// place: a selection can span them, and a drag moves every clip's points by
// the same distance along the one axis they share, each in its own t (see
// ui/lanes/LaneStack.vue).
//
// The host answers `laneOf(i)` (the entry's ui/kinds/Lane.js, which holds the
// hit tests), `snap` and `gridDiv`, and `message(text)`.
export class CurveEdit extends ItemEdit {
  static noun  = 'point'
  static nouns = 'points'
  static live  = true
  static clip  = null


  constructor(host) {
    super(host)
    this.focus = null     // {i, k}: the point whose handles are drawn
    this.hot   = null     // {i, point, bend}: the dot the pointer is on
  }


  // Whether the last point is an END, or only the furthest point: a curve
  // clip's editor shows room past it and the curve is as long as it reaches
  // (see CurveCanvas `openEnd`)
  get open() {return !!this.host.openEnd}


  // --- what the base asks --------------------------------------------------
  // The selected point's handles on top of everything, since they are drawn
  // over the curve and often over a neighbouring point; then the NEAREST point
  // in reach; then the dot between two points, which is what bends that
  // segment.  A point sits ON the line it belongs to, so it goes first.
  hit(i, x, y) {
    const L = this.host.laneOf(i)
    const h = hitHandle(L, x, y)
    if (h) return {k: h.index, part: 'handle', side: h.side}

    const k = hitPoint(L, x, y)
    if (0 <= k) return {k, part: 'point'}

    const s = hitCurve(L, x, y)
    return 0 <= s ? {k: s, part: 'bend'} : null
  }


  inRegion(p, s) {
    return s.t0 <= p.t && p.t <= s.t1 && (s.time || s.c0 <= p.v && p.v <= s.c1)
  }


  // A curve whose points have gone keeps no focus on one
  prune() {
    super.prune()
    const f = this.focus
    if (f && this.now(f.i).length <= f.k) this.focus = null
  }


  // The group, moved as one: held back by whatever it would cross (see
  // groupBounds)
  moved(list, set, dt, dc) {
    const b = groupBounds(list, set, this.open)
    const w = clonePoints(list)

    applyGroup(w, list, set, clamp(dt, b.lo, b.hi), clamp(dc, b.vlo, b.vhi),
      this.open)
    return w
  }


  // Into place by their own t, and where each one went
  add(list, items) {
    const put = clonePoints(items)
    const all = [...clonePoints(list), ...put].sort((a, b) => a.t - b.t)
    return {list: all, at: put.map(p => all.indexOf(p))}
  }


  // Inside the curve: a copy on an endpoint would be a second point at a t
  // that already has a permanent one
  pasted(p, t) {return {...p, t: clamp(t + p.t, EPS, this.open ? 1 : 1 - EPS)}}


  // The endpoints are permanent -- the first, and the last unless it is only
  // the furthest, which leaves two
  removable(list, k) {
    return 0 < k && (this.open ? 2 < list.length : k < list.length - 1)
  }


  // ...and never down to one point: taken with everything before it, an open
  // end stays
  without(i, idx, was) {
    const e = super.without(i, idx, was)
    if (!e || 2 <= e.now.length) return e
    return super.without(i, [...idx].filter(k => k != was.length - 1), was)
  }


  clampC(v) {return clamp(v, 0, 1)}


  // Along by the grid, a bar with Shift; up and down by a grid division of the
  // value, a tenth with Shift
  nudgeBy(e) {
    const h = this.host, s = e.shiftKey
    const t = s ? h.gridBase : h.gridBase / Math.max(1, h.gridDiv)
    const v = s ? 0.1 : 1 / levelDiv(h.gridDiv)

    switch (e.key) {
    case 'ArrowUp':    return [0, v]
    case 'ArrowDown':  return [0, -v]
    case 'ArrowRight': return [t, 0]
    case 'ArrowLeft':  return [-t, 0]
    }
    return null
  }


  // An endpoint keeps its time: it is what the axis IS, so a group grabbed by
  // one moves in value alone
  timeBy(d, m, t, e) {
    const k = d.k
    return !k || !this.open && k == d.orig.length - 1 ? 0
      : super.timeBy(d, m, t, e)
  }


  // The value under the pointer, by how far it has moved from where it was
  // taken, and snapped -- as the time is (Alt free)
  crossBy(d, m, y, e) {
    const L  = this.host.laneOf(d.i)
    const v0 = d.orig[d.k].v
    return this.snapV(clamp(v0 + L.rawV(y) - L.rawV(this.y0), 0, 1), e) - v0
  }


  snapV(v, e) {
    const div = levelDiv(this.host.gridDiv)
    return !this.host.snap || e && freeform(e) ? v : Math.round(v * div) / div
  }


  // What a press was ON, before anything moves: its point is the one whose
  // handles are drawn
  startItem(i, hit, e) {
    if (hit.part == 'handle')
      return this.drag = {mode: 'handle', i, k: hit.k, side: hit.side,
        orig: this.now(i)}

    if (hit.part == 'bend')
      return this.drag = {mode: 'bend', i, k: hit.k, orig: this.now(i)}

    this.focus = {i, k: hit.k}
    super.startItem(i, hit, e)
  }


  // The selection, moved -- or copied, on Ctrl.  A copy moves in TIME alone:
  // it is a piece of this curve repeated at another time, so it keeps its
  // values, its bends and its handles.  Across several clips, one distance
  // along the axis they share.
  moveTo(d, x, y, e) {
    if (d.copy) return this.copyTo(d, x, e)
    if (this.picked.size < 2) return super.moveTo(d, x, y, e)

    const m  = this.host.mapOf(d.i)
    const it = d.orig[d.k]
    const px = i => this.host.laneOf(i).xOf(1) - this.host.laneOf(i).xOf(0)

    // The anchor's snapped target sets the distance, in px; every clip's bounds
    // narrow it; each converts it back by its own scale
    const dx = this.timeBy(d, m, it.t + m.tOf(x) - m.tOf(this.x0), e) * px(d.i)
    let lo = -Infinity, hi = Infinity
    let dv = this.crossBy(d, m, y, e)

    d.origs ??= new Map([...this.picked.keys()].map(i => [i, this.now(i)]))
    for (const [i, set] of this.picked) {
      const b = groupBounds(d.origs.get(i), set, this.open)
      lo = Math.max(lo, b.lo * px(i))
      hi = Math.min(hi, b.hi * px(i))
      dv = clamp(dv, b.vlo, b.vhi)
    }

    const dn = clamp(dx, lo, hi)
    d.dt = dn
    d.dc = dv
    d.works = new Map([...this.picked].map(([i, set]) =>
      [i, this.moved(d.origs.get(i), set, dn / px(i), dv)]))
  }


  // The run again, laid where the pointer is, in every clip it spans -- one
  // distance along the shared axis, as a move is (see copyRun).  The format's
  // cap is per curve, so the gesture stops at it rather than laying down points
  // `pointsOf` would drop off the end, and SAYS so, once: a gesture that does
  // nothing at all reads as the copy being broken rather than as a limit being
  // reached (Joseph, 2026-09-19).
  copyTo(d, x, e) {
    const ents = this.picked.size ? [...this.picked.keys()] : [d.i]
    const px   = i => this.host.laneOf(i).xOf(1) - this.host.laneOf(i).xOf(0)
    d.origs ??= new Map(ents.map(i => [i, this.now(i)]))

    if (ents.some(i => MAX_POINTS < d.origs.get(i).length + this.picks(i).length))
      return d.capped || (d.capped = true, this.tooMany())

    const m = this.host.mapOf(d.i), o = d.origs.get(d.i)
    let lo = -Infinity, hi = Infinity
    let dx = this.timeBy(d, m, o[d.k].t + m.tOf(x) - m.tOf(this.x0), e) * px(d.i)

    for (const i of ents) {
      const b = copyBounds(d.origs.get(i), this.picks(i), this.open)
      lo = Math.max(lo, b.lo * px(i))
      hi = Math.min(hi, b.hi * px(i))
    }

    dx = clamp(dx, lo, hi)
    d.dt    = dx
    d.works = new Map
    d.mades = new Map

    for (const i of ents) {
      const run = copyRun(d.origs.get(i), this.picks(i), dx / px(i))
      d.works.set(i, run.points)
      d.mades.set(i, new Set(run.copies.map(p => run.points.indexOf(p))))
    }
  }


  // A handle follows the pointer RAW, outside 0..1 too -- what the plot then
  // has to reach is the plot's business.  The pair's mode is frozen for the
  // whole drag and stamped back on the point: read per move it could FLIP
  // mid-gesture, and a corner dragged near collinear started moving the other
  // handle.
  dragTo(d, x, y, e) {
    if (!d.moved) return
    const L = this.host.laneOf(d.i)
    const w = d.work = clonePoints(d.orig)

    if (d.mode == 'handle') {
      const p = w[d.k]
      d.hmode ??= handleMode(p)
      setHandle(w, d.k, d.side, {t: L.rawT(x) - p.t, v: L.rawV(y) - p.v},
        d.hmode)
      if (p.out && p.in) p.mode = d.hmode

    } else if (d.mode == 'bend') setBend(w[d.k], w[d.k + 1], L.vOf(y), L.tOf(x))

    else if (d.mode == 'create') {
      const at = insertPoint(w, {t: d.t, v: d.v})
      movePoint(w, at, this.host.mapOf(d.i).snapT(L.tOf(x), e),
        this.snapV(L.vOf(y), e), this.open)
      d.made = new Set([at])
    }
  }


  release(d) {
    if (d.mode == 'create') {
      const w = d.work ?? this.laid(d)
      this.commit(d.i, w, d.orig, 'add point')
      return this.setPicks(d.i, d.made)
    }

    if (d.work) this.commit(d.i, d.work, d.orig,
      d.mode == 'bend' ? 'bend curve' : 'move handle')
    else this.host.redraw()
  }


  // The Draw tool's press on nothing: a point there, snapped, which the drag
  // then moves -- the add and the move one step
  startCreate(i, x, y, e) {
    const L = this.host.laneOf(i)
    const t = this.host.mapOf(i).snapT(L.tOf(x), e)
    const o = this.now(i)
    if (!this.inside(t)) return
    if (MAX_POINTS <= o.length) return this.tooMany()

    this.picked = new Map
    this.drag = {mode: 'create', i, t, v: this.snapV(L.vOf(y), e), orig: o}
    this.laid(this.drag)
  }


  laid(d) {
    const w  = clonePoints(d.orig)
    const at = insertPoint(w, {t: d.t, v: d.v})
    d.made = new Set([at])
    return d.work = w
  }


  // Cut writes a point where it lands, on the curve, the shape unchanged: one
  // for the sweep, at wherever it was let go
  strike(hit, x, e) {
    const d = this.drag
    if (d.mode != 'cut') return super.strike(hit?.part == 'point' ||
      hit?.part == 'handle' ? hit : null, x, e)

    // ...on the curve: past an open end there is nothing to cut
    d.at = clamp(this.host.mapOf(d.i).snapT(this.host.laneOf(d.i).tOf(x), e),
      EPS, d.orig[d.orig.length - 1].t - EPS)
    d.hit = new Map([[0, d.at]])
  }


  cutList(list, hit) {
    const at = hit.get(0)
    if (list.some(p => Math.abs(p.t - at) < EPS)) return list

    const w = clonePoints(list)
    insertPoint(w, {t: at, v: sampleCurve(list, at)})
    return w
  }


  // --- the curve's own ------------------------------------------------------
  // Double-click a POINT to give it Bezier handles, and again to cycle what
  // they do -- sym, smooth, corner, off.  Nothing on a curve that has none.
  // On the dot between two points it straightens that segment, and on EMPTY
  // space it writes a point: creation lives on the double-click, which leaves
  // the plain drag free to band (Joseph, 2026-09-19).
  dbl(e, x, y, i) {
    const L   = this.host.laneOf(i)
    const hit = this.hit(i, x, y)
    const o   = this.now(i)

    if (hit?.part == 'point' || hit?.part == 'handle') {
      if (!L.bezier) return
      const w = clonePoints(o)
      cycleHandles(w, hit.k)
      return this.commit(i, w, o, 'point handles')
    }

    if (hit?.part == 'bend') {
      const w = clonePoints(o)
      straighten(w[hit.k])
      return this.commit(i, w, o, 'straighten')
    }

    if (x < L.rect.x - 5 || L.rect.x + L.rect.w + 5 < x) return

    // Off the ends of the curve itself: the endpoints are already there and
    // are permanent, so there is nothing to add -- dragging one is how either
    // end moves.  Past an open end is room, and a point there is the new end.
    const t = this.host.mapOf(i).snapT(L.tOf(x), e)
    if (!this.inside(t)) return
    if (MAX_POINTS <= o.length) return this.tooMany()

    const w = clonePoints(o)
    const k = insertPoint(w, {t, v: this.snapV(L.vOf(y), e)})
    this.focus = {i, k}
    this.commit(i, w, o, 'add point')
    this.setPicks(i, new Set([k]))
  }


  // Which dot the pointer is ON, lit: the point first, exactly as a press
  // resolves it, then the bend dot -- so what lights up is what a press would
  // take.  True where it changed, for a host that caches its picture.
  hover(i, x, y) {
    const hit = i < 0 ? null : this.hit(i, x, y)
    const now = hit?.part == 'point' ? {i, point: hit.k}
      : hit?.part == 'bend' ? {i, bend: hit.k} : null
    const was = this.hot

    if (now?.i === was?.i && now?.point === was?.point &&
      now?.bend === was?.bend) return false

    this.hot = now
    return true
  }


  // Whether a point may be written at `t`: not on the first, and not on or
  // past the last unless that is an open end
  inside(t) {return 0 < t && (this.open ? t <= 1 : t < 1)}


  // Why a gesture that would pass the format's point cap did nothing
  tooMany() {this.host.message(`A curve holds at most ${MAX_POINTS} points`)}


  // The points a Lane draws for entry `i`: selected, focused and lit.  Focused
  // only while it is still selected -- a point clicked off, Ctrl-clicked out or
  // left out of a band stayed lit as if it were (Joseph, 2026-10-04).
  drawn(i) {
    const f = this.focus
    const h = this.hot?.i === i && this.hot

    return {points: this.shown(i), picked: this.pickedIn(i),
      selected: f && f.i === i && this.pickedIn(i).has(f.k) ? f.k : null,
      hotPoint: h ? h.point : null,
      hotBend:  h ? h.bend : null}
  }
}
