// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Piecewise curve with per-segment exponential curvature.  Shared by the Curve
// component's DSP and its editor UI.  points: sorted [{t, v}] with t,v in 0..1
// and the endpoints at t=0 and t=1.
//
// A point is those two numbers; everything that shapes the segment leaving it is
// an OPTIONAL parameter, and absent means none of it (see pointsOf):
//
//   c  curvature, -1..1: >0 slow-then-fast, <0 fast-then-slow
//   s  where that bend sits along the segment (see skew); the middle by default
//
// So a straight segment carries neither field, which is what it carried before
// either of them existed.
//
// It is also the `spline` mode of a frame document, which reads the same list on
// its own -1..1 axis: v of 0..1 is y of -1..1, so the default two points ARE the
// identity transfer curve (see engine/frameDoc.js).
//
// A point may instead carry cubic Bezier HANDLES -- `out` and `in`, each an
// offset from the point -- and a segment with one on either end is a Bezier
// rather than a warped line.  Both forms, side by side and for good: an
// exponential bend is not a cubic Bezier, so converting the one into the other
// would move every Curve, Map, curve clip and envelope in every saved
// project by a little.  Which was the choice (Joseph, 2026-09-02) -- see
// docs/Wavetable_Editor.md, and note that this is why there is no `upgrade.js`
// entry for any of it.
//
// The handle MODE -- corner, smooth, symmetric -- is not stored.  It is read back
// off the handles themselves (see handleMode), so there is no field that can
// disagree with the shape and nothing to migrate.

// The most points one shape holds.  Raised from 128 (Joseph, 2026-09-19): an
// curve clip drawn over an arrangement runs out of points long before it
// runs out of things to say, and the cap was a rendering cost rather than a
// format limit.
//
// `sampleCurve` used to WALK from the front, so a render cost points x samples
// and the cap was what kept that bearable: 64 Automation lanes measured at 2.0%
// of a core with 2 points each and 17.7% with 128, and 1024 would have been most
// of the machine.  `segAt` is a hint in front of a binary search now, and the
// same measurement is 2.5% / 2.9% / 2.9% -- flat in the point count, which is
// what makes a cap this size affordable at all.
//
// What is still linear in the count: `clonePoints` per pointer move while
// dragging, the hit tests, and painting the points themselves.  1024 is chosen
// to leave all three comfortable rather than because sampling minds.
export const MAX_POINTS = 1024

// ...and how many a FIT may come back with, which is a different question: a
// fit measures over this many samples and emits at most this many points, and
// what makes a fitted shape worth having is that it is COARSE (see fitPoints).
// Tied to the cap, a raised cap would silently make every capture and every
// equation land a thousand points in the editor.
export const FIT_POINTS = 128

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// A handle as the format wants it, or absent: an OFFSET from its point, in the
// same units the point is in.  Zero on both axes is no handle at all rather than
// one sitting on top of its anchor -- which is what keeps a shape drawn without
// them exactly the shape it was before handles existed.
function handleOf(h) {
  if (!h) return undefined

  const t = clamp(+h.t || 0, -1, 1)
  const v = clamp(+h.v || 0, -1, 1)

  return t || v ? {t, v} : undefined
}


const near = (a, b) => Math.abs(a - b) < 1e-3

export const HANDLE_MODES = ['sym', 'smooth', 'corner']


// Which mode a point's handles are IN: the STORED one where the point carries
// it, else read off the handles.
//
// Stored, which is a reversal (Joseph, 2026-09-02).  Inferred-only meant the
// mode could change under the gesture: a corner dragged near collinear silently
// became smooth, and from then on moving one handle moved the other.  A stored
// mode is what the pair DOES, so it only changes when it is cycled -- and the
// inference stays as the reading for every point saved before the field existed,
// which is also why nothing upgrades.
//
// `null` for a point with no handles at all, which is neither: it is a `c` bend.
// One handle alone is a corner whatever is stored -- sym and smooth are claims
// about a PAIR.
export function handleMode(p) {
  const o = p?.out, i = p?.in
  if (!o && !i) return null
  if (!o || !i)  return 'corner'

  if (HANDLE_MODES.includes(p.mode)) return p.mode

  // Mirrored to a thousandth of the axis, which is under a pixel anywhere this
  // is drawn
  if (near(o.t, -i.t) && near(o.v, -i.v)) return 'sym'

  // Collinear: the cross product of the two offsets, scaled by neither length so
  // a long handle and a short one still read as smooth
  const lo = Math.hypot(o.t, o.v), li = Math.hypot(i.t, i.v)

  return lo && li && Math.abs(o.t * i.v - o.v * i.t) / (lo * li) < 1e-3
    ? 'smooth' : 'corner'
}


// A point list as the format wants it, or null for something that is not a
// shape at all: at least two points, sorted, every field finite and in range.
//
// Sorted rather than refused out of order.  `sampleCurve` binary-searches the
// segment (see segAt), so an unsorted list draws as a shape that was never
// authored -- where a file whose points arrived in the wrong order still says
// perfectly well what was meant.
export function pointsOf(points) {
  if (!Array.isArray(points) || points.length < 2) return null

  const out = points.slice(0, MAX_POINTS).map(p => {
    const q = {t: clamp(+p?.t, 0, 1), v: clamp(+p?.v, 0, 1)}

    // A point is a t and a v.  Everything that shapes the segment leaving it is
    // OPTIONAL and absent means none of it, so a straight, centred, handleless
    // segment serializes as the two numbers and nothing else -- one segment
    // form with optional parameters rather than a field per possible shape.
    const cv = clamp(+p?.c || 0, -1, 1)
    const sk = clamp(+p?.s || 0, -SMAX, SMAX)
    if (cv) q.c = cv
    if (sk) q.s = sk

    // Only where there is one.  A point that carries `out: undefined` and one
    // that carries nothing must serialize the same, or every old shape in every
    // saved project grows two keys it does not use.
    const oh = handleOf(p?.out)
    const ih = handleOf(p?.in)
    if (oh) q.out = oh
    if (ih) q.in  = ih

    // The mode rides with the PAIR it is a claim about, and only then: on a
    // bare point or a single handle it says nothing handleMode does not already
    if (oh && ih && HANDLE_MODES.includes(p?.mode)) q.mode = p.mode

    return q
  })

  if (out.some(p => !Number.isFinite(p.t) || !Number.isFinite(p.v))) return null

  return out.sort((a, b) => a.t - b.t)
}


// A shape reduced to the fewest points that describe it, within `tol` of
// vertical error anywhere: Douglas-Peucker, measured up and down rather than
// perpendicular, because the shape is a FUNCTION and the error that matters is
// the one at a given t.
//
// Which is what makes converting a rendered curve to drawn points worth doing:
// a straight line comes back as two handles rather than as `n` of them sitting
// on a line.  No `c` anywhere -- the bend is in where the points are, and
// fitting an exponential per segment as well would be a second and much harder
// fit for shapes this already describes to a fifth of a percent.
export function fitPoints(vAt, tol = 0.002, n = FIT_POINTS) {
  const v    = Array.from({length: n}, (_, i) => vAt(i / (n - 1)))
  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1

  // An explicit stack: a shape needing every point would recurse n deep
  const todo = [[0, n - 1]]

  while (todo.length) {
    const [a, b] = todo.pop()
    if (b <= a + 1) continue

    // t is uniform, so the chord's slope is per INDEX and needs no division by
    // the step
    const m = (v[b] - v[a]) / (b - a)
    let worst = tol, at = -1

    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(v[i] - (v[a] + m * (i - a)))
      if (worst < d) {worst = d; at = i}
    }

    if (at < 0) continue          // the chord is already inside the tolerance

    keep[at] = 1
    todo.push([a, at], [at, b])
  }

  const out = []
  for (let i = 0; i < n; i++)
    if (keep[i]) out.push({t: i / (n - 1), v: v[i]})

  return out
}


// --- fitting a curve, with handles ------------------------------------------
// The same job `fitPoints` does, but in CUBICS: fewest handles that describe the
// shape rather than fewest straight segments.  Which is what switching a frame to
// drawn mode should give you -- `tanh(3x)` is two Beziers and twenty-six polyline
// points, and the two Beziers are the thing anyone would want to grab.
//
// Schneider's algorithm, reduced to what this format can store.  One cubic per
// segment, its tangent DIRECTIONS taken from the data and its handle LENGTHS
// solved: with the directions fixed the Bezier is linear in the two lengths, so
// that is a 2x2 solve and not an optimizer.  Too much error and the segment
// splits at its worst sample.
//
// Falls back to the polyline outright past `max` segments.  A shape that needs
// more cubics than that is not one anybody is going to shape by hand, and the
// polyline is cheaper to store, cheaper to read and exact where it lands.

// A cubic's Bernstein weights
const B0 = u => (1 - u) ** 3
const B1 = u => 3 * u * (1 - u) ** 2
const B2 = u => 3 * u * u * (1 - u)
const B3 = u => u ** 3


// The handle LENGTHS for one segment, least squares.  `d0`/`d1` are the unit
// tangents -- out of the start and back into the end -- and the parameterization
// is `t` itself, which is uniform here and close enough to arc length for a
// function that a reparameterization pass buys nothing.
function handleFit(v, a, b, span, d0, d1) {
  let c11 = 0, c12 = 0, c22 = 0, x1 = 0, x2 = 0
  const t0 = a / (v.length - 1)

  for (let i = a; i <= b; i++) {
    const u  = (i - a) / (b - a)
    const A0 = [d0[0] * B1(u), d0[1] * B1(u)]
    const A1 = [d1[0] * B2(u), d1[1] * B2(u)]

    c11 += A0[0] * A0[0] + A0[1] * A0[1]
    c12 += A0[0] * A1[0] + A0[1] * A1[1]
    c22 += A1[0] * A1[0] + A1[1] * A1[1]

    // The point, less what the two anchors already contribute
    const w0 = B0(u) + B1(u), w3 = B2(u) + B3(u)
    const rt = i / (v.length - 1) - (t0 * w0 + (t0 + span) * w3)
    const rv = v[i] - (v[a] * w0 + v[b] * w3)

    x1 += rt * A0[0] + rv * A0[1]
    x2 += rt * A1[0] + rv * A1[1]
  }

  const det = c11 * c22 - c12 * c12
  if (Math.abs(det) < 1e-12) return [span / 3, span / 3]

  return [(x1 * c22 - x2 * c12) / det, (c11 * x2 - c12 * x1) / det]
}


// A segment as this format would STORE it, plus the worst vertical error that
// storing it costs.  Measured through `sampleCurve` and not through the fit, so
// what is checked is the shape that will actually be read -- handles clamped into
// their segment and the result clamped to the range, both of which the fit knows
// nothing about.
function segOf(v, a, b, tol) {
  const n    = v.length
  const span = (b - a) / (n - 1)
  const at   = i => i / (n - 1)

  // Tangents from a couple of samples in, so one noisy sample cannot set a
  // direction.  Normalized in (t, v) together: a handle is a 2D offset.
  const dir = (i, step) => {
    const j = Math.min(n - 1, Math.max(0, i + step))
    const dt = at(j) - at(i), dv = v[j] - v[i]
    const l  = Math.hypot(dt, dv)
    return l ? [dt / l, dv / l] : [1, 0]
  }

  const d0 = dir(a, Math.min(2, b - a))
  const d1 = dir(b, -Math.min(2, b - a))
  const [la, lb] = handleFit(v, a, b, span, d0, d1)

  const pts = [
    {t: at(a), v: v[a], out: {t: d0[0] * la, v: d0[1] * la}},
    {t: at(b), v: v[b], in:  {t: d1[0] * lb, v: d1[1] * lb}},
  ]

  let worst = 0, at_ = -1
  for (let i = a + 1; i < b; i++) {
    const e = Math.abs(sampleCurve(pts, at(i)) - v[i])
    if (worst < e) {worst = e; at_ = i}
  }

  return {pts, worst, split: worst <= tol ? -1 : at_}
}


export function fitCurve(vAt, tol = 0.002, n = FIT_POINTS, max = 16) {
  const v      = Array.from({length: n}, (_, i) => vAt(i / (n - 1)))
  const breaks = [0, n - 1]

  // Split until every segment fits, or until there are more cubics than a
  // polyline would be worth
  for (let k = 0; k < breaks.length - 1; ) {
    const {split} = segOf(v, breaks[k], breaks[k + 1], tol)

    if (split < 0) {k++; continue}
    if (max < breaks.length) return fitPoints(vAt, tol, n)

    breaks.splice(k + 1, 0, split)
  }

  // ...and then assembled, each anchor carrying the handle of the segment on
  // either side of it.  A `sym` or `smooth` join is not forced: the two sides are
  // whatever the data asked for, and `handleMode` will read them back as a corner
  // where they disagree (which is what a corner IS).
  const out = breaks.map(i => ({t: i / (n - 1), v: v[i]}))

  for (let k = 0; k < breaks.length - 1; k++) {
    const {pts} = segOf(v, breaks[k], breaks[k + 1], tol)
    if (pts[0].out) out[k].out = pts[0].out
    if (pts[1].in)  out[k + 1].in = pts[1].in
  }

  // ...and only if it is actually WORTH it.  A corner is a straight run either
  // side of a break, which a polyline says in fewer points and says exactly; a
  // line is two points whichever way, and two handles sitting at a third of it
  // are two controls that do nothing.  So the cubics have to win on point count
  // or they lose.
  const bez  = pointsOf(out)
  const poly = fitPoints(vAt, tol, n)

  return bez && bez.length < poly.length ? bez : poly
}


// exp over the only range a bend can ask for.  `c` is clamped to +/-1, so
// k = 6c is within +/-6 and so is k*u: the whole domain is 12 wide and is
// tabulated once, at build.
//
// A table at 512 steps plus a SERIES for the remainder, not an interpolation
// between entries: exp(x0 + dx) = exp(x0) * exp(dx), and over a step this short
// four terms of exp(dx) are good to 1e-8.  Lerping between entries would need
// thousands of them for the same accuracy and the table would stop fitting in
// cache.
//
// And expm1 rather than exp, because the formula wants exp(x) - 1: for a gentle
// bend that subtraction cancels almost everything, and a table accurate to 1e-8
// in exp is only accurate to 1e-3 in exp - 1.  Measured over the whole domain,
// the exp form is out by 2.1e-6 and this by 9.7e-9.
//
// Why at all: a bent segment cost more than the whole rest of the lane put
// together.  64 lanes of two points each, measured end to end through the
// Automation that Lanes replaced (Joseph, 2026-09-19):
//
//    straight            2.5% of a core
//    bent, Math.exp      8.7%
//    bent, this          5.9%
const EXP_K = 6
const EXP_N = 512
const EXP_S = EXP_N / (2 * EXP_K)
const EXP_T = new Float64Array(EXP_N + 1)      // exp at each step...
const EXM_T = new Float64Array(EXP_N + 1)      // ...and exp - 1 at each step

for (let i = 0; i <= EXP_N; i++) {
  EXP_T[i] = Math.exp(i / EXP_S - EXP_K)
  EXM_T[i] = Math.expm1(i / EXP_S - EXP_K)
}


// exp(x) - 1, to 1e-8 over -6..6.  Exact at x = 0: the domain is symmetric and
// the step count even, so 0 is an entry and its remainder is zero -- which is
// what keeps a warped segment passing through its own endpoints exactly.
function expm1K(x) {
  const f  = (x + EXP_K) * EXP_S
  const i  = f < 0 ? 0 : EXP_N < f ? EXP_N : f | 0
  const dx = x - (i / EXP_S - EXP_K)

  // expm1(x0 + dx) = expm1(x0) + exp(x0) * expm1(dx), which never subtracts two
  // numbers that are nearly equal
  return EXM_T[i] +
    EXP_T[i] * dx * (1 + dx * (0.5 + dx * (1 / 6 + dx * (1 / 24))))
}


export function warp(u, c) {
  if (-1e-6 < c && c < 1e-6) return u
  const k = c * 6

  // Both ends through the same table, so u = 1 comes back as exactly 1 whatever
  // the table says: the two are the same number and they divide out
  return expm1K(k * u) / expm1K(k)
}


// Where the bend sits along its segment: the anchor at p = (1 + s) / 2, which
// the warp above is applied AT.  A rational pre-map of the parameter, chosen so
// that it sends p to the middle -- so the curve still passes through exactly
// `warp(0.5, c)` there whatever `s` is, and the editor solves c from a dragged
// value with the same closed form it always has.
//
// Identity at s = 0 by construction (k = 0), which is the point: a shape with no
// skew comes out bit-for-bit what it was before the field existed, so nothing
// upgrades and no saved project moves (cf. the two segment forms in sampleCurve).
// Monotone for every |s| < 1, since k > -1 keeps the denominator positive across
// 0..1; SMAX is well inside that and keeps the anchor grabbable.
export const SMAX = 0.9

export function skew(u, s) {
  if (!s) return u
  const k = 2 * s / (1 - s)
  return u / (k * (1 - u) + 1)
}


// Log-time display warp (editing aid): compresses early time so short attacks
// get more room.  Display-only — never applied to the stored shape or output.
const LOGK = 20
export function timeWarp(t)   {return Math.log1p(t * LOGK) / Math.log1p(LOGK)}
export function timeUnwarp(n) {return Math.expm1(n * Math.log1p(LOGK)) / LOGK}


// A cubic Bezier segment, evaluated at a `t` and not at a parameter: the curve is
// parametric in `s` and a shape has to be a FUNCTION, so t(s) is inverted here.
//
// Newton from s = u, which is exact for handles at a third of the span and never
// far off for any handle a shape can hold -- and t(s) is monotone by the clamp
// below, so there is one root and the iteration cannot walk away from it.
//
// The control points are clamped INTO the segment in t.  Outside it t(s) folds
// back and the shape stops being a function, which a hand-edited file can ask for
// and which no editor should have to be the only thing preventing.  The result is
// clamped to the range too: a Bezier overshoots where a warped segment cannot,
// and 0..1 is what every reader of this format is promised.
function bezAt(a, b, t, span) {
  const t1 = a.t + clamp(a.out?.t ?? 0, 0, span)
  const t2 = b.t + clamp(b.in?.t  ?? 0, -span, 0)
  const v1 = a.v + (a.out?.v ?? 0)
  const v2 = b.v + (b.in?.v  ?? 0)

  let s = 0 < span ? (t - a.t) / span : 0

  for (let k = 0; k < 8; k++) {
    const r  = 1 - s
    const ts = r * r * r * a.t + 3 * r * r * s * t1 +
      3 * r * s * s * t2 + s * s * s * b.t
    const d  = 3 * r * r * (t1 - a.t) + 6 * r * s * (t2 - t1) +
      3 * s * s * (b.t - t2)

    if (Math.abs(ts - t) < 1e-7 || d <= 1e-9) break
    s = clamp(s - (ts - t) / d, 0, 1)
  }

  const r = 1 - s

  return clamp(r * r * r * a.v + 3 * r * r * s * v1 +
    3 * r * s * s * v2 + s * s * s * b.v, 0, 1)
}


// The points with every time -- and every handle's reach in time -- `k` times
// what it was: a shape over 0..1 laid over `k` bars, and back with 1/k
export function scaleTimes(points, k) {
  return points.map(p => {
    const q = {...p, t: p.t * k}
    if (p.out) q.out = {...p.out, t: p.out.t * k}
    if (p.in)  q.in  = {...p.in,  t: p.in.t * k}
    return q
  })
}


// Which segment `phase` is in: the LAST point at or before it, which is what a
// walk from the front arrived at and so what every shape in every saved project
// was authored against.  The tie matters -- a copied run may land exactly on an
// existing point, and taking the last of the two is what makes that pair read as
// a step (see ui/kinds/curve/curveEdit.copyRun).
//
// Sorted input is assumed, as it always was: `pointsOf` sorts, and so does every
// edit that can reorder one.
// Where the last one landed, and in which array.  Nearly every reader of a
// curve SWEEPS it -- a lane sample by sample, a row pixel by pixel -- so the
// answer is usually the last one or the one after it, and both are settled in a
// compare or two.  128 samples of a lane arrive in a row, so a single entry is
// enough for a stack of them (Joseph, 2026-09-19).
//
// It cannot go wrong, only miss: the remembered index is CHECKED against the
// array it is used on, so a jump, a second curve, or an in-place edit under the
// same array falls through to the search rather than answering from a stale
// hint.
let hintPts = null, hintAt = 0

export function segAt(points, phase) {
  const n = points.length

  // The remembered segment, then the one after it.  A phase step can pass any
  // number of points -- a seek, a loop, a transfer curve read at whatever
  // arrives -- so this is a fast path in FRONT of the search and not a
  // replacement for it (Joseph, 2026-09-19).
  if (points === hintPts) {
    const i = hintAt

    if (i < n && points[i].t <= phase &&
        (n - 1 <= i || phase < points[i + 1].t)) return i

    const j = i + 1

    if (j < n && points[j].t <= phase &&
        (n - 1 <= j || phase < points[j + 1].t)) return hintAt = j
  }

  let lo = 0, hi = n - 1

  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (points[mid].t <= phase) lo = mid
    else hi = mid - 1
  }

  hintPts = points
  return hintAt = lo
}


// Held outside the first and last point, wherever they are: a shape over 0..1
// ends on its endpoints, and a curve clip's runs in bars to its furthest point
// (see engine/kinds/CurveKind)
export function sampleCurve(points, phase) {
  const n = points.length
  if (!n) return 0
  if (phase <= points[0].t)     return points[0].v
  if (points[n - 1].t <= phase) return points[n - 1].v

  const i    = segAt(points, phase)
  const a    = points[i]
  const b    = points[i + 1] ?? a
  const span = b.t - a.t

  // Two segment forms, side by side and for good: an exponential bend is not a
  // cubic Bezier, so converting the one to the other would move every shape in
  // every saved project by a little.  A segment with a handle on either end is a
  // Bezier; one with neither is the `c` bend it always was.
  if (a.out || b.in) return bezAt(a, b, phase, span)

  const u = 0 < span ? (phase - a.t) / span : 0

  return a.v + (b.v - a.v) * warp(skew(u, a.s || 0), a.c || 0)
}
