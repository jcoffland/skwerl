// A lane, and what an edit to one DOES: the two pure halves of the breakpoint
// curve editor (see ui/kinds/Lane.js and ui/kinds/curve/curveEdit.js).
//
// Worth a test of its own because both used to be methods on a Vue component,
// where the only way to exercise them was to drive a canvas with a mouse.  They
// carry the rules that are easy to get subtly wrong and impossible to see: which
// point a press lands on when two overlap, how far a group may move before a
// member crosses something that does not move with it, and which optional fields
// a drag must not quietly drop.
//
//   node test/lanes.js
import {Lane, contentOf, sampleBuf, segAnchor, segMidVisible, handleAt, HR, EPS}
  from '../src/ui/kinds/Lane.js'
import {Rows, PAD, RIM, PADX} from '../src/ui/lanes/rows.js'
import {clonePoints, insertPoint, movePoint, removeAt, removeSet, groupBounds,
  applyGroup, runOf, copyBounds, copyRun, setBend, straighten, setHandle,
  follow, freshHandles, setMode, cycleHandles, fitHandles, hitPoint, hitCurve,
  hitHandle} from '../src/ui/kinds/curve/curveEdit.js'
import {sampleCurve, handleMode, SMAX} from '../src/algo/CurveShape.js'
import {clipRect} from '../src/ui/Canvas.js'
import {check, done} from './lib/check.js'
import {join} from 'path'
import {installGlobals, WORK} from './lib/harness.js'

await installGlobals()
const {paintWave} = await import(join(WORK, 'ui/kinds/sample/SampleUI.js'))
const {phaseOf, offOf, clampClip, edgeTo, barsOf} =
  await import(join(WORK, 'engine/clips.js'))
const {curveInBars} = await import(join(WORK, 'engine/upgrade.js'))

const near  = (a, b, tol = 1e-9) => Math.abs(a - b) < tol
const RECT  = {x: 40, y: 10, w: 400, h: 200}
const RAMP  = [{t: 0, v: 0}, {t: 1, v: 1}]
const lane  = spec => new Lane({rect: RECT, points: RAMP, ...spec})


// --- the spec ---------------------------------------------------------------
// A host builds a lane by NAMING every field, so any it has nothing for arrives
// as an explicit `undefined` -- and that has to mean "use the default".  It did
// not: `Object.assign` wrote the undefined over the default, `axis` is
// dereferenced rather than tested, and the whole view died on mount for every
// host that did not happen to pass one.
{
  const bare = new Lane({rect: RECT, points: RAMP, axis: undefined,
    view: undefined, snapTo: undefined, gridDiv: undefined, handles: undefined,
    selected: undefined})

  check('a field handed over as undefined takes its default',
    bare.axis?.start === 0 && bare.axis?.end === 1 &&
    bare.view?.t0 === 0 && bare.gridDiv === 16 && bare.handles === 1)
  check('...so the mapping still works',
    near(bare.xOf(0), RECT.x) && near(bare.xOf(1), RECT.x + RECT.w))

  // Every field a host names, against the defaults it would otherwise get
  const spec = new Lane({rect: RECT, points: RAMP, axis: {start: 0, end: 2},
    view: {t0: 0.1, t1: 0.9, v0: 0, v1: 1}, logTime: true, snap: true,
    free: true, snapTo: t => t, gridDiv: 8, handles: 0.5, bezier: true,
    selected: 1})

  check('...and one that is given is kept',
    spec.axis.end === 2 && spec.view.t0 === 0.1 && spec.gridDiv === 8 &&
    spec.handles === 0.5 && spec.bezier && spec.selected === 1 &&
    spec.logTime && spec.snap && spec.free)
}


// --- the mapping ------------------------------------------------------------
{
  const L = lane()

  check('t maps to the plot edges',
    near(L.xOf(0), RECT.x) && near(L.xOf(1), RECT.x + RECT.w))
  check('...and v runs UP the plot',
    near(L.yOf(0), RECT.y + RECT.h) && near(L.yOf(1), RECT.y))

  let ok = true
  for (const t of [0, 0.1, 0.37, 0.5, 0.9, 1]) if (!near(L.tOf(L.xOf(t)), t)) ok = false
  check('...and x -> t is its inverse', ok)

  ok = true
  for (const v of [0, 0.2, 0.63, 1]) if (!near(L.vOf(L.yOf(v)), v)) ok = false
  check('...as is y -> v', ok)

  // The two differ only for a view wider than the curve: past its ends there is
  // a position but nothing of the curve at it
  check('a position off the plot is clamped INTO the curve',
    L.tOf(RECT.x - 50) === 0 && L.tOf(RECT.x + RECT.w + 50) === 1)
  check('...but the raw one is not, which is what a handle follows',
    L.rawT(RECT.x - RECT.w) < 0 && 1 < L.rawV(RECT.y - RECT.h))
}


// A lane shorter than the window its host is looking through: half of it is on
// show, so its own t=0.5 lands at the far edge.  This is what makes a stack of
// lanes of different lengths share one axis.
{
  const L = lane({axis: {start: 0, end: 0.5}})

  check('an axis slice stretches the lane across the plot',
    near(L.xOf(0), RECT.x) && near(L.xOf(0.5), RECT.x + RECT.w))
  check('...and t past it is off the plot', RECT.x + RECT.w < L.xOf(1))

  // Past 1 is the hold: the axis reaches beyond the curve, which a host draws
  // as shaded rather than as curve
  const O = lane({axis: {start: 0.5, end: 2}})
  check('...and an axis past the end leaves the curve inside the plot',
    L.xOf(0.5) > RECT.x && O.xOf(1) < RECT.x + O.rect.w)
}


{
  const L = lane({view: {t0: 0.25, t1: 0.75, v0: 0, v1: 0.5}})

  check('a zoom window is what the plot shows',
    near(L.xOf(0.25), RECT.x) && near(L.xOf(0.75), RECT.x + RECT.w))
  check('...on the value axis too',
    near(L.yOf(0), RECT.y + RECT.h) && near(L.yOf(0.5), RECT.y))

  const W = lane({logTime: true})
  check('log time is a display warp and round trips',
    near(W.tOf(W.xOf(0.02)), 0.02, 1e-6) && W.xOf(0.02) > lane().xOf(0.02),
    'short attacks get more room')
}


// --- snapping ---------------------------------------------------------------
{
  check('snapping off leaves a position alone',
    lane().snapT(0.137) === 0.137 && lane().snapV(0.137) === 0.137)

  const S = lane({snap: true, gridDiv: 4})
  check('...on, it lands on the division',
    S.snapT(0.3) === 0.25 && S.snapV(0.6) === 0.5)

  // Alt held for this gesture, which turns the snap off without touching the
  // toolbar's toggle
  check('...and `free` ignores it for one gesture',
    lane({snap: true, gridDiv: 4, free: true}).snapT(0.3) === 0.3)

  // A host's own step wins: a Lanes lane is on the song's bars, not on
  // fractions of its own span
  check('a host snap replaces the grid',
    lane({snap: true, snapTo: t => 0.42}).snapT(0.3) === 0.42)
}


// --- what is under the pointer ----------------------------------------------
{
  const pts = [{t: 0, v: 0}, {t: 0.5, v: 0.5}, {t: 1, v: 1}]
  const L   = lane({points: pts})

  check('a press on a point finds it', hitPoint(L, L.xOf(0.5), L.yOf(0.5)) === 1)
  check('...and one nowhere near finds nothing',
    hitPoint(L, L.xOf(0.25), L.yOf(0.9)) < 0)

  // The documented trap: first-in-array-order let an earlier point shadow a
  // later one anywhere their discs overlap, which made the later one
  // unselectable at exactly the spacing where selecting matters
  const tight = [{t: 0, v: 0.5}, {t: 0.006, v: 0.5}, {t: 1, v: 0.5}]
  const T     = lane({points: tight})
  const gap   = T.xOf(0.006) - T.xOf(0)
  check('overlapping points: the NEAREST wins, not the first',
    gap < HR * 2 && hitPoint(T, T.xOf(0.006), T.yOf(0.5)) === 1,
    `${gap.toFixed(1)}px apart, inside one handle`)
}


{
  // A bend dot sits on the drawn curve at the segment's own anchor
  const pts = [{t: 0, v: 0, c: 0.5}, {t: 1, v: 1}]
  const L   = lane({points: pts})
  const tm  = segAnchor(pts[0], pts[1])

  check('the bend anchor is the middle until it is skewed', tm === 0.5)
  check('...and slides with the skew',
    segAnchor({t: 0, v: 0, s: 0.5}, {t: 1, v: 1}) === 0.75)
  check('a press on the bend dot finds its segment',
    hitCurve(L, L.xOf(tm), L.yOf(sampleCurve(pts, tm))) === 0)

  // A flat segment has no bend to show, and a Bezier one's shape is in its own
  // handles -- a `c` dot there is a control that draws and cannot be dragged
  check('a flat segment has no dot',
    !segMidVisible({t: 0, v: 0.5}, {t: 1, v: 0.5}))
  check('...nor has a Bezier one',
    !segMidVisible({t: 0, v: 0, out: {t: 0.3, v: 0.3}}, {t: 1, v: 1}))
}


{
  const pts = [{t: 0, v: 0, out: {t: 0.3, v: 0.2}}, {t: 1, v: 1}]
  const at  = handleAt(pts[0], 'out')

  check('a handle sits at its point plus its offset', at.t === 0.3 && at.v === 0.2)
  check('...and an absent one is nothing', handleAt(pts[1], 'out') === null)

  const B = lane({points: pts, bezier: true, selected: 0})
  check('a press on a handle finds it',
    hitHandle(B, B.xOf(at.t), B.yOf(at.v))?.side == 'out')
  check('...only on the SELECTED point, since only those are drawn',
    hitHandle(lane({points: pts, bezier: true, selected: 1}),
      B.xOf(at.t), B.yOf(at.v)) === null)
  check('...and never in a lane with no Bezier at all',
    hitHandle(lane({points: pts, selected: 0}), B.xOf(at.t), B.yOf(at.v)) ===
      null)
}


// --- the reachable box ------------------------------------------------------
{
  const box = contentOf(RAMP, 0, true)
  check('a plain shape reaches its own unit box',
    box.t0 === 0 && box.t1 === 1 && box.v0 === 0 && box.v1 === 1)

  // A handle is not restricted to its segment, so the box GROWS to include it
  // and the view scrolls over that instead of the shape being rescaled
  const pulled = [{t: 0, v: 1, out: {t: 0.3, v: 0.5}}, {t: 1, v: 0.5}]
  const out    = contentOf(pulled, 0, true)
  check('...and grows to reach a handle outside it',
    out.v1 === 1.5 && out.v0 === 0, 'the shape does not rescale to fit it')
  check('...only where the lane HAS handles',
    contentOf(pulled, 0, false).v1 === 1)
  check('...and only for the SELECTED point, whose handles are the drawn ones',
    contentOf(pulled, 1, true).v1 === 1)
}


// --- the drawn curve --------------------------------------------------------
{
  const pts = [{t: 0, v: 0, c: 0.6}, {t: 1, v: 1}]
  const L   = lane({points: pts})
  const ys  = L.samples(sampleBuf(RECT.w))

  check('one sample per pixel column, plus the last edge',
    ys.length === RECT.w + 1)

  let worst = 0
  for (let px = 0; px <= RECT.w; px++)
    worst = Math.max(worst, Math.abs(ys[px] - L.yOf(sampleCurve(pts, px / RECT.w))))

  check('...and each is the curve at that x', worst < 1e-9,
    `max ${worst.toExponential(1)}px`)

  const buf = sampleBuf(RECT.w)
  check('the scratch buffer is reused where it fits',
    sampleBuf(RECT.w, buf) === buf && sampleBuf(RECT.w + 1, buf) !== buf)
}


// --- cloning ----------------------------------------------------------------
{
  // The trap this exists for: a drag's working copy is made by this, so a field
  // left out is a field the shape loses the moment anything is dragged
  const full = [{t: 0, v: 0.25, c: 0.5, s: 0.3, out: {t: 0.2, v: 0.1},
    in: {t: -0.2, v: -0.1}, mode: 'sym'}, {t: 1, v: 1}]
  const w    = clonePoints(full)

  check('a clone keeps every optional field',
    JSON.stringify(w) === JSON.stringify(full))
  check('...by value, not by reference',
    w[0].out !== full[0].out && w !== full)

  // ...and the format's own rule: absent means none of it
  check('a zero bend is dropped, not carried as a key',
    JSON.stringify(clonePoints([{t: 0, v: 0, c: 0, s: 0}, {t: 1, v: 1}])) ===
    '[{"t":0,"v":0},{"t":1,"v":1}]',
    'this is the gate -- a commit never passes through pointsOf')
}


// --- adding, moving and removing --------------------------------------------
{
  const w = clonePoints(RAMP)
  check('a point goes in where its t puts it',
    insertPoint(w, {t: 0.5, v: 0.9}) === 1 && w.length === 3 && w[1].v === 0.9)

  const e = clonePoints(RAMP)
  check('...and past the last one at the end',
    insertPoint(e, {t: 2, v: 0}) === 2)
}


{
  const w = [{t: 0, v: 0}, {t: 0.5, v: 0.5}, {t: 1, v: 1}]

  movePoint(w, 1, 0.8, 0.2)
  check('a point moves where it is put', w[1].t === 0.8 && w[1].v === 0.2)

  movePoint(w, 1, 2, 0.4)
  check('...but never past a neighbour', near(w[1].t, 1 - EPS))

  movePoint(w, 0, 0.5, 0.7)
  check('...and an endpoint keeps its t, which is what the axis IS',
    w[0].t === 0 && w[0].v === 0.7)
}


{
  const w = [{t: 0, v: 0}, {t: 0.5, v: 0.5}, {t: 1, v: 1}]
  check('an interior point can go', removeAt(w, 1) && w.length === 2)
  check('...and the endpoints are permanent',
    !removeAt(w, 0) && !removeAt(w, w.length - 1) && w.length === 2)

  const g = [{t: 0, v: 0}, {t: 0.3, v: 1}, {t: 0.6, v: 0}, {t: 1, v: 1}]
  check('a group goes as one', removeSet(g, new Set([1, 2])).length === 2)
  check('...minus the endpoints it cannot take',
    removeSet(g, new Set([0, 1, 3])).length === 3)
  check('...and a group of nothing but endpoints is not an edit',
    removeSet(g, new Set([0, 3])) === null)
}


// --- moving a group ---------------------------------------------------------
{
  const o = [{t: 0, v: 0}, {t: 0.2, v: 0.2}, {t: 0.4, v: 0.4},
    {t: 0.8, v: 0.8}, {t: 1, v: 1}]
  const picked = new Set([1, 2])
  const b = groupBounds(o, picked)

  // The members keep their offsets from each other, so the bound is set by
  // whichever of them runs into something first
  check('a group may not cross an unpicked neighbour',
    near(b.lo, EPS - 0.2) && near(b.hi, 0.8 - EPS - 0.4),
    'point 1 hits the start, point 2 hits point 3')

  const w = clonePoints(o)
  applyGroup(w, o, picked, 0.1, 0.05)
  check('...and moves as one, keeping its shape',
    near(w[1].t, 0.3) && near(w[2].t, 0.5) &&
    near(w[1].v, 0.25) && near(w[2].v, 0.45))
  check('...leaving everything else alone',
    w[0].t === 0 && w[3].t === 0.8 && w[4].t === 1)

  // An endpoint in the group moves in v only
  const ends = new Set([0, 4])
  const x    = clonePoints(o)
  applyGroup(x, o, ends, 0.1, -0)
  check('an endpoint in a group still keeps its t',
    x[0].t === 0 && x[4].t === 1)

  const vb = groupBounds(o, new Set([0, 4]))
  check('...and the value bound is what no member may leave the range by',
    near(vb.vlo, -0) && near(vb.vhi, 0))
}


// --- what a gesture carries -------------------------------------------------
// One rule for the group drag and the copy, which is what makes a Ctrl-drag
// take exactly the points a Delete would
{
  const picked = new Map([[0, new Set([1, 2])], [3, new Set([4])]])

  const all = runOf(picked, 0, 1)
  check('a gesture on a selected point carries EVERY lane the selection spans',
    all.size === 2 && JSON.stringify(all.get(0)) === '[1,2]' &&
    JSON.stringify(all.get(3)) === '[4]',
    'a copy used to take only the row it was grabbed in')
  check('...sorted, since a copy is laid down in order',
    JSON.stringify(runOf(new Map([[0, new Set([5, 1, 3])]]), 0, 3).get(0)) ===
    '[1,3,5]')

  const one = runOf(picked, 1, 7)
  check('a gesture on a point OUTSIDE the selection carries that point alone',
    one.size === 1 && JSON.stringify(one.get(1)) === '[7]',
    'grabbing something unselected must not silently take the selection')

  check('...and so does a selection of exactly one',
    JSON.stringify([...runOf(new Map([[0, new Set([2])]]), 0, 2)]) ===
    '[[0,[2]]]')
  check('...and an empty selection', runOf(new Map, 4, 9).get(4)[0] === 9)
}


// --- copying a run ----------------------------------------------------------
{
  const o = [{t: 0, v: 0}, {t: 0.2, v: 1, c: 0.5}, {t: 0.4, v: 0}, {t: 1, v: 1}]

  const {points, copies} = copyRun(o, [1, 2], 0.3)
  check('the run is laid down again, in t alone',
    points.length === 6 && near(copies[0].t, 0.5) && near(copies[1].t, 0.7))
  check('...keeping its values and its bends',
    copies[0].v === 1 && copies[0].c === 0.5 && copies[1].v === 0)
  check('...and the whole list stays sorted',
    points.every((p, i) => !i || p.t >= points[i - 1].t))

  // Stable: where a copy lands on an existing point the original stays first,
  // so the pair reads as a step up or down at that t
  const on = copyRun(o, [1], 0.2)
  check('...and one landing on a point comes after it',
    on.points.indexOf(on.copies[0]) === 3)

  // Inside the curve: a copy landing on an endpoint would be a second point at
  // a t that already has a permanent one.  RETURNED, not applied, so a copy
  // spanning lanes of different lengths can intersect them all first.
  const b = copyBounds(o, [1, 2])
  check('a run may not be laid onto an endpoint',
    near(b.lo, EPS - 0.2) && near(b.hi, 1 - EPS - 0.4))

  const far = copyRun(o, [1, 2], Math.min(5, b.hi))
  check('...so clamped to that, the copies stay inside the curve',
    far.copies.every(p => 0 < p.t && p.t < 1))

  // A copy across lanes.  The simple case is lanes of the SAME length, and
  // there the window delta is just the delta: every lane moves by the same t.
  const twin  = [{t: 0, v: 1}, {t: 0.6, v: 0}, {t: 1, v: 1}]
  const same  = new Map([[0, [1]], [1, [1]]])
  const flat  = {0: o, 1: twin}
  const bound = (src, orig, spans) => {
    let lo = -Infinity, hi = Infinity

    for (const [li, run] of src) {
      const cb = copyBounds(orig[li], run)
      lo = Math.max(lo, cb.lo / spans[li])
      hi = Math.min(hi, cb.hi / spans[li])
    }

    return {lo, hi}
  }

  const eq = bound(same, flat, {0: 1, 1: 1})
  check('equal lanes: the bound is the tightest of them, in their own t',
    near(eq.lo, EPS - 0.2) && near(eq.hi, 1 - EPS - 0.6),
    'point 1 of lane 0 hits the start, point 1 of lane 1 hits the end')

  const lands = (src, orig, spans, dn) => new Map([...src].map(([li, run]) =>
    [li, copyRun(orig[li], run, dn * spans[li]).copies[0].t]))

  const at = lands(same, flat, {0: 1, 1: 1}, 0.3)
  check('...and both copies move by the same amount',
    near(at.get(0), 0.5) && near(at.get(1), 0.9))

  // ...and where a lane HAS been given its own length, the same window delta is
  // a different `dt` in each.  This is the only reason the conversion exists:
  // without it the copies would land at different points on the TIMELINE, which
  // is the one thing a stack on one axis must not do.
  const spans = {0: 1, 1: 0.5}
  const half  = {0: o, 1: [{t: 0, v: 0}, {t: 0.8, v: 1}, {t: 1, v: 0}]}
  const un    = bound(same, half, spans)

  check('unequal lanes: each side is bound by whichever lane runs out first',
    near(un.lo, EPS - 0.2) && near(un.hi, (1 - EPS - 0.8) / 0.5),
    'lane 0 has less room behind it; the half-length lane less ahead')

  const off = lands(same, half, spans, un.hi)
  check('...and the tightest lane is the one that lands ON its limit',
    near(off.get(1), 1 - EPS) && off.get(0) < 1 - EPS,
    'a shared dt would have run the short lane past its endpoint')

  const mid = lands(same, half, spans, 0.3)
  check('...while one window delta is a different t in each of them',
    near(mid.get(0), 0.5) && near(mid.get(1), 0.95),
    'both are 0.3 of a window later, which is the same moment in time')
}


// --- bending ----------------------------------------------------------------
{
  const w = [{t: 0, v: 0}, {t: 1, v: 1}]

  setBend(w[0], w[1], 0.75, 0.5)
  check('the bend is solved from the value under the pointer',
    w[0].c < 0 && near(sampleCurve(w, 0.5), 0.75, 1e-6),
    'the curve passes through exactly where it was dragged')

  setBend(w[0], w[1], 0.75, 0.8)
  check('...and slides along the segment without changing how much it bends',
    near(w[0].s, 0.6) && near(sampleCurve(w, 0.8), 0.75, 1e-6),
    'the anchor is what the warp is applied AT')

  setBend(w[0], w[1], 0.5, 0.5)
  check('a straight, centred segment carries neither field',
    w[0].c === undefined && w[0].s === undefined)

  setBend(w[0], w[1], 0.9, 1)
  check('...and the skew is capped where the dot stays grabbable',
    near(w[0].s, SMAX))

  straighten(w[0])
  check('straightening drops both: a bend of 0 anchored off centre is a ' +
    'straight line whose dot has wandered',
    w[0].c === undefined && w[0].s === undefined)
}


// --- Bezier handles ---------------------------------------------------------
{
  const w = [{t: 0, v: 0}, {t: 0.5, v: 0.5}, {t: 1, v: 1}]

  freshHandles(w, 1)
  check('a fresh pair is symmetric and along the chord',
    handleMode(w[1]) === 'sym' && near(w[1].out.t, -w[1].in.t) &&
    near(w[1].out.v, -w[1].in.v))
  check('...and reaches a third of the shorter span', near(w[1].out.t, 1 / 6))

  // An endpoint has one segment, so it gets one handle: a zero-length one on the
  // other side sat on top of its point and swallowed every press meant for it
  const e = clonePoints(w)
  freshHandles(e, 0)
  check('an endpoint gets ONE handle, on the side there is a segment',
    e[0].out && !e[0].in && e[0].mode === undefined,
    'a mode is a claim about a pair')

  setMode(w, 1, 'smooth')
  const was = Math.hypot(w[1].in.t, w[1].in.v)
  setHandle(w, 1, 'out', {t: 0.3, v: 0.05}, 'smooth')
  check('a smooth join stays in line, keeping its own length',
    near(Math.hypot(w[1].in.t, w[1].in.v), was) &&
    near(w[1].out.t * w[1].in.v - w[1].out.v * w[1].in.t, 0, 1e-9))

  setHandle(w, 1, 'out', {t: 0.2, v: 0.1}, 'sym')
  check('...a symmetric one mirrors exactly',
    near(w[1].in.t, -0.2) && near(w[1].in.v, -0.1))

  const c = clonePoints(w)
  setHandle(c, 1, 'out', {t: 0.2, v: 0.1}, 'corner')
  check('...and a corner leaves the other alone',
    c[1].in.t === w[1].in.t && c[1].in.v === w[1].in.v)

  // The format's own limit and nothing tighter: a handle dragged past its
  // neighbour goes where it is put and stops changing the curve
  setHandle(w, 1, 'out', {t: 9, v: -9}, 'corner')
  check('a handle is held to the format range, not to its segment',
    w[1].out.t === 1 && w[1].out.v === -1)

  const f = [{t: 0, v: 0, out: {t: 5, v: 5}}, {t: 1, v: 1}]
  fitHandles(f, 0)
  check('...which is what fitHandles enforces', f[0].out.t === 1)
}


{
  // Off first, because a point without handles is where every shape starts
  const w = [{t: 0, v: 0}, {t: 0.5, v: 0.5}, {t: 1, v: 1}]
  const seen = []

  for (let k = 0; k < 4; k++) {
    cycleHandles(w, 1)
    seen.push(handleMode(w[1]))
  }

  check('the mode cycles sym -> smooth -> corner -> off',
    JSON.stringify(seen) === '["sym","smooth","corner",null]')
  check('...and off means the keys are gone',
    w[1].out === undefined && w[1].in === undefined && w[1].mode === undefined)

  // A stored mode is what the pair DOES, so `sym` is reachable over unequal
  // spans -- read back off the handles it never was
  const uneven = [{t: 0, v: 0}, {t: 0.1, v: 0.9}, {t: 1, v: 1}]
  cycleHandles(uneven, 1)
  check('sym is reachable over unequal spans, which is why it is STORED',
    uneven[1].mode === 'sym' && handleMode(uneven[1]) === 'sym')
}


{
  // `follow` on its own: it is what keeps a join in its mode while one side of
  // it is dragged
  const p = {t: 0.5, v: 0.5, out: {t: 0.2, v: 0.2}, in: {t: -0.1, v: -0.1}}
  follow(p, 'out', 'sym')
  check('follow mirrors for sym', p.in.t === -0.2 && p.in.v === -0.2)

  const q = {t: 0.5, v: 0.5, out: {t: 0.2, v: 0}, in: {t: -0.1, v: -0.1}}
  const len = Math.hypot(q.in.t, q.in.v)
  follow(q, 'out', 'smooth')
  check('...and keeps the length for smooth',
    near(Math.hypot(q.in.t, q.in.v), len) && near(q.in.v, 0))

  const r = {t: 0.5, v: 0.5, out: {t: 0.2, v: 0}, in: {t: -0.1, v: -0.1}}
  follow(r, 'out', 'corner')
  check('...and does nothing for a corner', r.in.t === -0.1)
}


// --- where the rows are -----------------------------------------------------
{
  const AREA = {x: 40, y: 0, w: 400, h: 300}
  const rows = o => new Rows({area: AREA, rowH: 60, gap: 4, count: 8, ...o})
  const R    = rows()

  check('a row is the lane plus its gap', R.pitch === 64)
  check('...and they are contiguous, which is what makes one picture',
    R.row(0).y === 0 && R.row(1).y === R.row(0).y + R.row(0).h)

  // The plot is inset by the gap and the pad above and the rim below, so two
  // plots either side of a boundary are a whole handle clear of each other
  const p0 = R.plot(0), p1 = R.plot(1)
  check('a plot is inset inside its row',
    p0.y === 4 + PAD && p0.h === 60 - PAD - RIM)

  // ...and by the rim at either END.  The ROW still runs the full width: the
  // rim is painted lane, not margin.
  check('a plot is inset from the ends of its row too',
    p0.x === AREA.x + RIM && p0.w === AREA.w - 2 * RIM)
  check('...but the row it is drawn in is not',
    R.row(0).x === AREA.x && R.row(0).w === AREA.w)

  // A curve holds its points a dot's radius clear of its rect's top and bottom
  // instead, so a point at v 0 or v 1 touches the edge of the clip that clips it
  const C = new Lane({rect: p0, handles: 0.5, inset: true})
  check('an inset curve keeps a point whole at either end of its values',
    C.yOf(1) - p0.y === HR / 2 && p0.y + p0.h - C.yOf(0) === HR / 2)
  check('...and reads back what it draws', Math.abs(C.rawV(C.yOf(0.3)) - 0.3) < 1e-9)
  check('...while one without the inset runs edge to edge',
    new Lane({rect: p0}).yOf(1) === p0.y)
  check('every lane shares that span', R.span().x === p0.x && R.span().w === p0.w)
  check('...so a point at v 0 and one at v 1 below it stay two handles apart',
    2 * HR <= p1.y - (p0.y + p0.h),
    `${p1.y - (p0.y + p0.h)}px of clearance`)
  check('...and nothing maps into the space between them',
    p0.y + p0.h < R.row(1).y && R.row(0).y + R.row(0).h < p1.y)

  // Which lane a press is in.  The ROW answers, so the gap belongs to one of
  // them and there is nowhere a press lands on no lane at all.
  let ok = true
  for (let i = 0; i < 8; i++) {
    const r = R.row(i)
    for (const y of [r.y, r.y + r.h / 2, r.y + r.h - 1])
      if (R.at(y) !== i) ok = false
  }
  check('every y in a row names that row', ok)

  check('...the whole gap included', R.at(p0.y + p0.h + 1) === 0)
  check('...and past the ends it clamps rather than answering nothing',
    R.at(-500) === 0 && R.at(9999) === 7)

  // Scrolled, the rows move under a canvas that stays put
  const S = rows({scrollTop: 100})
  check('scrolling moves the rows, not the canvas', S.row(0).y === -100)
  check('...and a press still names the row under it',
    S.at(0) === 1 && S.at(S.row(3).y + 1) === 3)

  check('the box is every row together', R.box().h === 8 * 64 && R.box().y === 0)
  check('...and moves with the scroll', S.box().y === -100)

  // Culling: the rows a viewport shows, and nothing else
  check('only the rows on screen are drawn',
    JSON.stringify(R.visible(130)) === '[0,1,2]',
    'two whole rows and the sliver of a third')
  check('...counted from where the scroll is',
    JSON.stringify(S.visible(130)) === '[1,2,3]')
  check('...never past the last one',
    JSON.stringify(rows({scrollTop: 8 * 64 - 64}).visible(300)) === '[7]')
  check('...and a row one pixel on screen is still drawn',
    rows({scrollTop: 63}).visible(1)[0] === 0,
    'culling a row with a pixel showing is a row that flickers')

  // Rows of their own heights: a folded lane, a group's band over a folded
  // group whose lanes are not drawn, and a band over an open one
  const sizes = [{}, {h: 8}, {h: 0, head: 16}, {h: 0}, {head: 16}, {}]
  const V = new Rows({area: AREA, rowH: 60, gap: 4, count: 6,
    layout: Rows.layout(sizes, 60, 4)})
  check('a folded row is its gap and its own height',
    V.row(1).y === 64 && V.row(1).h === 12 && V.plot(1).h === 0)
  check('...a row not drawn is 0 tall, under its band',
    V.row(2).h === 0 && V.band(2).y === 76 && V.band(2).h === 16 &&
    V.row(3).h === 0)
  check('...and a band pushes its row down',
    V.band(4).y === 92 && V.row(4).y === 108 && V.row(5).y === 172)
  check('a band names its own row, never one not drawn',
    V.at(80) === 2 && V.bandAt(80) === 2 && V.at(95) === 4 &&
    V.bandAt(95) === 4 && V.bandAt(110) === -1)
  check('...and the rows under it name themselves',
    V.at(64) === 1 && V.at(75) === 1 && V.at(110) === 4 && V.at(999) === 5)
  check('the rows shown skip those not drawn',
    JSON.stringify(V.visible(300)) === '[0,1,2,4,5]')
  check('...and the box is all of them', V.box().h === 236)
  const E = new Rows({area: AREA, rowH: 60, gap: 4, count: 3,
    layout: Rows.layout([{}, {h: 0, head: 16}, {h: 0}], 60, 4)})
  check('past a folded group at the end, the band answers',
    E.at(999) === 1)

  // The other layout: one lane, filling the area
  const F = new Rows({area: AREA, count: 1})
  check('rowH 0 is ONE row filling the area',
    F.row(0) === AREA && F.box() === AREA)
  check('...whose plot keeps the pad at either end, as a stacked one does',
    F.plot(0).x === AREA.x + PADX && F.plot(0).w === AREA.w - 2 * PADX &&
    F.plot(0).y === AREA.y && F.plot(0).h === AREA.h)
  check('...where every press is that lane', F.at(-99) === 0 && F.at(999) === 0)
  check('...and it is always drawn', JSON.stringify(F.visible(1)) === '[0]')
}


// --- the overlay's restore rects --------------------------------------------
// What puts the cached picture back under a mark that moved.  Worth its own
// checks because getting it wrong does not throw: `drawImage` with a source rect
// reaching outside the image draws nothing at all, so the mark's last position
// simply stays on screen.
{
  const W = 400, H = 200
  const at = r => clipRect(r, W, H)

  check('a rect inside is snapped out to whole pixels',
    JSON.stringify(at({x: 10.4, y: 20.6, w: 5.2, h: 8.1})) ===
    JSON.stringify({x: 10, y: 20, w: 6, h: 9}),
    'snapping IN would leave half a pixel of the old mark behind')

  const l = at({x: -3, y: 0, w: 5, h: H})
  check('...one over the left edge keeps the part that is inside',
    l.x === 0 && l.w === 2)

  const r = at({x: W - 2, y: 0, w: 5, h: H})
  check('...and one over the right edge likewise',
    r.x === W - 2 && r.x + r.w === W,
    'unclamped, drawImage draws nothing and the head smears')

  const b = at({x: 0, y: H - 10, w: 5, h: 999})
  check('...and past the bottom', b.y + b.h === H)

  check('a rect wholly outside is nothing at all',
    at({x: -50, y: 0, w: 10, h: H}) === null &&
    at({x: W + 5, y: 0, w: 10, h: H}) === null &&
    at({x: 0, y: -99, w: 10, h: 20}) === null)
  check('...as is an empty one', at({x: 10, y: 10, w: 0, h: 0}) === null)

  // A mark strip has to cover the line it is putting back: drawn at
  // round(x) + 0.5 with a 1.5px pen, so it touches round(x) - 1 .. round(x) + 1
  let ok = true
  for (const x of [0.1, 5.5, 5.9, 120.49, 120.51, 399]) {
    const s = at({x: Math.floor(x) - 2, y: 0, w: 5, h: H})
    const lo = Math.round(x) - 1, hi = Math.round(x) + 1
    if (!s || s.x > Math.max(0, lo) || Math.min(W, hi + 1) > s.x + s.w) ok = false
  }
  check('a mark strip covers the whole pen it puts back', ok)
}


// --- a region that runs past the end of the shape ---------------------------
// `off` is a phase offset, so a loop can start late and come round: a left
// trim leaves exactly that.  The lane has to fold TWICE, as phaseOf does --
// into the window, and then into the shape.
// Folding into the window alone sampled past t=1, where sampleCurve clamps, and
// the clip drew the shape's last value held flat over three quarters of itself.
console.log('\na region that wraps round the end of the curve')
{
  const c = clampClip(curveInBars(
    {at: 0, len: 8, bars: 4, off: 3, span: 4, points: RAMP}))
  const b = barsOf(c), o = offOf(c) / b, reg = 1

  const L = lane({axis: {start: o, end: o + c.len / b},
    loop: {from: o, to: o + reg}, repeat: reg + 1e-9 < c.len / b})

  check('the region does run past the shape', 1 < o + reg)

  // Every drawn column agrees with what the DSP plays at the same place
  let worst = 0
  for (let i = 0; i <= 64; i++) {
    const x = c.at + i * c.len / 64
    const d = Math.abs(L.fold(o + (x - c.at) / b) - phaseOf(c, x))
    worst = Math.max(worst, Math.min(d, Math.abs(d - 1)))
  }
  check('the lane folds to exactly the phase the DSP plays', worst < 1e-9, worst)

  // ...and nothing lands outside the shape, which is what read as flat
  let out = 0
  for (let i = 0; i <= 64; i++)
    if (1 + EPS < L.fold(o + i / 64 * (c.len / b))) out++
  check('nothing is sampled past the end of the shape', out === 0, out)

  // A point before the region is still in what plays, one shape further along
  check('a point the wrap reaches is in the loop', L.inLoop(0.2))
  check('...and one it does not reach is not',
    !lane({loop: {from: 0.75, to: 1.2}}).inLoop(0.3))
}


// --- where the repeat boundary goes -----------------------------------------
// The dashed line has to land where the shape actually comes round, which is
// where the DSP's phase drops.  It used to be drawn from `reps` -- offsets
// anchored to the period, which is what puts a POINT in its k-th copy and says
// nothing about where anything restarts.  Dragging a left edge out slid a line
// in from the right while the place the curve really started over had none.
console.log('\nthe repeat boundary lands where the shape comes round')
{
  const clipLane = c => {
    const b = barsOf(c), o = offOf(c) / b, reg = 1

    return lane({axis: {start: o, end: o + c.len / b},
      loop: {from: o, to: o + reg}, repeat: reg + 1e-9 < c.len / b})
  }

  // Where the DSP restarts the shape, as bars on the lane -- the oracle
  const restarts = c => {
    const out = []
    for (let x = c.at + 1e-6; x < c.at + c.len - 1e-6; x += 0.005)
      if (phaseOf(c, x) < phaseOf(c, x - 0.005) - 1e-9) out.push(+x.toFixed(1))

    return out.filter(x => c.at < x)          // the left edge is the frame's
  }

  // ...each written as it was before curves were in bars (see
  // upgrade.curveInBars)
  const agrees = (name, old) => {
    const c  = curveInBars(old)
    const b  = barsOf(c), o = offOf(c) / b
    const at = u => +(c.at + (u - o) * b).toFixed(1)

    check(name, `${clipLane(c).bounds(0).map(at)}` === `${restarts(c)}`,
      `${clipLane(c).bounds(0).map(at)} vs ${restarts(c)}`)
  }

  const C = curveInBars({at: 4, len: 4, bars: 4, span: 4, points: RAMP})

  agrees('a left edge dragged out marks where the curve starts over',
    edgeTo(C, 'l', 2))
  agrees('...and one dragged out of a clip that already repeated',
    edgeTo(curveInBars({at: 8, len: 8, bars: 2, span: 2, points: RAMP}), 'l',
      5))
  agrees('a curve repeating whole is marked every time round',
    {at: 0, len: 8, bars: 2, span: 2, points: RAMP})
  agrees('a region shorter than its curve is marked every loop',
    {at: 0, len: 8, bars: 4, off: 1, span: 2, points: RAMP})
  agrees('an offset off the grid keeps its boundaries',
    {at: 0, len: 9, bars: 3, off: 1.5, span: 3, points: RAMP})

  // bass-grinder-2's ADSREnvelope Decay: a whole-curve loop whose `off` is a
  // rounding error short of the curve's start
  agrees('a region starting a rounding error short of the curve is marked',
    {at: 16, len: 8, bars: 1, span: 1, off: 0.9999999999999982, points: RAMP})

  check('a clip that does not repeat has no boundary at all',
    clipLane(C).bounds(0).length === 0)
}


console.log('\na clip longer than its content repeats what is DRAWN in it')
{
  // The pixel walk a body paints from.  A waveform is indexed by 0..1 of its
  // content, so this is what makes five bars of a one-bar sample five copies of
  // the file rather than one stretched over all five -- which is what a sample
  // clip drew, with its five repeat lines around it drawn correctly (Joseph,
  // 2026-09-20).  A curve never showed it: its own painter has folded since the
  // clip spine existed, and a second body was written that did not.
  const L  = lane({axis: {start: 0, end: 5}, repeat: true,
    loop: {from: 0, to: 1}})
  const ts = L.phases(sampleBuf(RECT.w))

  // Over the columns a painter DRAWS, which is the rect's width: the buffer
  // carries one more, and that one is the clip's end -- the start of a
  // repetition that is not in it, a clip covering its start and not its end
  // (see clips.clipAt)
  let back = 0
  for (let i = 1; i < RECT.w; i++) if (ts[i] < ts[i - 1]) back++

  check('the walk starts over once per repetition', back == 4, `${back}`)
  check('...from the top of the content each time', near(ts[0], 0))
  check('...so the middle of the clip is the middle of the content',
    near(ts[Math.round(RECT.w / 2)], 0.5, 0.01),
    `${ts[Math.round(RECT.w / 2)]}`)

  // ...and every column covers a slice of the same size, which is what stops a
  // repetition being drawn wider or narrower than its neighbours
  const step = ts[1] - ts[0]
  let even = true
  for (let i = 1; i < ts.length; i++) {
    const d = ts[i] - ts[i - 1]
    if (0 < d && !near(d, step, 1e-9)) even = false
  }
  check('...at one rate throughout', even, `${step}`)

  // A clip that does not repeat sweeps its content once, which is what every
  // clip did before this and has to go on doing
  const once = lane({axis: {start: 0, end: 1}})
  const os   = once.phases(sampleBuf(RECT.w))
  let mono = true
  for (let i = 1; i < os.length; i++) if (os[i] < os[i - 1]) mono = false

  check('a clip that does not repeat sweeps it once', mono)
  check('...end to end', near(os[0], 0) && near(os[os.length - 1], 1, 0.01),
    `${os[0]}..${os[os.length - 1]}`)
}


// --- zoomed out past what the pixels can follow ------------------------------
// A kick every beat, zoomed out, drew as slowed down, stretched and reversed
// kicks: each column showed the content at ONE phase, the one at its edge, and
// the phase at every column's edge walks through the content at a stride the
// zoom sets (Joseph, 2026-09-29).  Every column has to show all it covers.
console.log('\nzoomed out, a column shows everything it covers')
{
  // A kick: a spike that decays, as interleaved min/max pairs
  const cols  = 200
  const peaks = new Float32Array(cols * 2)
  for (let i = 0; i < cols; i++) {
    peaks[i * 2]     = -Math.exp(-i / 12)
    peaks[i * 2 + 1] =  Math.exp(-i / 12)
  }

  // What a column covers, read densely off the fold -- the oracle
  const truth = (L, px) => {
    let hi = 0
    for (let k = 0; k < 400; k++) {
      const t = L.fold(L.uAt(px + k / 400))
      hi = Math.max(hi, peaks[Math.min(cols - 1, Math.floor(t * cols)) * 2 + 1])
    }
    return hi
  }

  // What paintWave drew, back from the rects it filled
  const drawn = L => {
    const hs = [], mid = RECT.y + RECT.h / 2
    paintWave({fillRect: (x, y) => hs.push((mid - y) / (RECT.h / 2))}, L, RECT,
      0, sampleBuf(RECT.w))
    return hs
  }

  for (const per of [0.25, 0.9, 1.5]) {
    const L  = lane({axis: {start: 0, end: RECT.w * per}, repeat: true,
      loop: {from: 0, to: 1}, peaks})
    const hs = drawn(L)
    let worst = 0
    for (let px = 0; px < RECT.w; px++)
      worst = Math.max(worst, Math.abs(hs[px] - truth(L, px)))

    check(`a wave at ${per} of a time round a column is drawn as what it covers`,
      worst < 0.02, worst)
  }

  // ...and a curve's line gets the range it sweeps
  const saw = [{t: 0, v: 1}, {t: 0.2, v: 0}, {t: 1, v: 0}]
  const L   = lane({points: saw, axis: {start: 0, end: RECT.w * 0.9},
    repeat: true, loop: {from: 0, to: 1}})
  const top = new Float64Array(RECT.w + 1), bot = new Float64Array(RECT.w + 1)
  L.envelope(top, bot)

  let worst = 0
  for (let px = 1; px < RECT.w; px++) {
    let hi = -Infinity, lo = Infinity
    for (let k = 0; k < 4000; k++) {
      const v = sampleCurve(saw, L.fold(L.uAt(px - 0.5 + k / 4000)))
      hi = Math.max(hi, v)
      lo = Math.min(lo, v)
    }
    worst = Math.max(worst, Math.abs(top[px] - L.yOf(hi)),
      Math.abs(bot[px] - L.yOf(lo)))
  }
  check('a curve at 0.9 of a time round a column is the range it covers',
    worst < 1, `${worst}px`)
}


done('lanes')
