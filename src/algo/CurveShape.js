// Piecewise curve with per-segment exponential curvature.  Shared by the Curve
// component's DSP and its editor UI.  points: sorted [{t, v, c}] with t,v in
// 0..1 and c in -1..1 (curvature of the segment starting at this point; 0 =
// linear, >0 slow-then-fast, <0 fast-then-slow).  Endpoints sit at t=0 and t=1.

export function warp(u, c) {
  if (-1e-6 < c && c < 1e-6) return u
  const k = c * 6
  return (Math.exp(k * u) - 1) / (Math.exp(k) - 1)
}


// Log-time display warp (editing aid): compresses early time so short attacks
// get more room.  Display-only — never applied to the stored shape or output.
const LOGK = 20
export function timeWarp(t)   {return Math.log1p(t * LOGK) / Math.log1p(LOGK)}
export function timeUnwarp(n) {return Math.expm1(n * Math.log1p(LOGK)) / LOGK}


export function sampleCurve(points, phase) {
  const n = points.length
  if (!n) return 0
  if (phase <= 0)  return points[0].v
  if (1 <= phase)  return points[n - 1].v

  let i = 0
  while (i < n - 1 && points[i + 1].t <= phase) i++

  const a    = points[i]
  const b    = points[i + 1] ?? a
  const span = b.t - a.t
  const u    = 0 < span ? (phase - a.t) / span : 0

  return a.v + (b.v - a.v) * warp(u, a.c || 0)
}
