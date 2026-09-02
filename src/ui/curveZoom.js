// The arithmetic behind the curve editor's zoom: one axis of it, twice.
//
// Here rather than in the component because it is the part that can be wrong in
// a way no build catches and no glance at the screen settles -- an anchor that
// drifts, a window that leaves the content, a thumb that vanishes -- so it is
// where a test can reach it (see test/tools.js).  What stays in the component is
// everything that needs the shape or the canvas: which box the content comes to,
// which scrollbars there are, where they are drawn (see ui/CurveEditor.vue).

// The floor, as a fraction of the content: a hundredth of it either way
const ZMIN = 0.01
// ...and the smallest a thumb may be drawn, so a deep zoom leaves something to
// take hold of
const TMIN = 0.06

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// One axis of a zoom: the span scaled by `f` about `at` -- a fraction of the
// CURRENT view, which is where the pointer is -- then floored, capped at the
// whole content, and moved back inside it.
//
// Holding the anchor is the whole point: what is under the pointer stays under
// it, so a zoom reads as the plot coming toward you rather than as the shape
// sliding about.  At the edges the content wins and the anchor slides, because
// the alternative is a window showing what is not there.
export function zAxis(c0, c1, lo, hi, at, f) {
  const all  = c1 - c0
  const span = clamp((hi - lo) * f, ZMIN * all, all)
  const a    = lo + at * (hi - lo)
  const t0   = clamp(a - at * span, c0, c1 - span)

  return [t0, t0 + span]
}


// A scrollbar's thumb: where along the bar it sits, and how much of it it is.
//
// `axis` is what decides the direction, and it is the half that is easy to get
// backwards: the time bar runs left to right with t, and the value bar runs top
// to bottom against v, so the TOP of the value range is the top of the bar.
export function thumbOf(c0, c1, z0, z1, axis) {
  const all = c1 - c0 || 1
  // The DRAWN length, floor included, because that is what the position has to
  // be clamped against: taken at its true length a deeply zoomed thumb sat at
  // the very end of the bar and then ran a floor's worth past it
  const len = Math.max(TMIN, Math.min(1, (z1 - z0) / all))
  const at  = axis == 'h' ? (z0 - c0) / all : (c1 - z1) / all

  return {at: clamp(at, 0, 1 - len), len}
}
