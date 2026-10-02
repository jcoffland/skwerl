import {sampleCurve} from '../../algo/CurveShape.js'
import {EPS_T, ClipKind} from './ClipKind.js'

const clamp01 = t => t < 0 ? 0 : 1 < t ? 1 : t


// A curve: breakpoints over 0..1 of its own length, exactly a `.skwerl-curve`.
export class CurveKind extends ClipKind {
  static kind  = 'curve'
  static key   = 'points'
  static out   = 'auto'
  static media = 'curve'
  static label = 'Curve'

  // Flat at whatever the lane is already putting out, so a clip drawn into a
  // gap picks up where the one before it left off rather than jumping to zero
  static blank({held} = {}) {
    const v = held ?? 0
    return {points: [{t: 0, v}, {t: 1, v}]}
  }

  static barsOf(p) {return 0 < p?.bars ? p.bars : 1}

  static valueAt(clip, phase) {return sampleCurve(clip.points || [], phase)}


  // A value on every voice.  Where the head has stopped it holds the value it
  // stopped on, and in a gap -- or before the first clip -- what the clip
  // before it was putting out as it ended.
  static idle = true

  static play(e, at, out, s, st, c) {
    const v = CurveKind.valueAt(e.clip, at)
    for (let vo = 0; vo < c.voices; vo++) out[vo][s] = v
  }

  static rest(out, s, st, before, c) {
    const v = before ? before.end : 0
    for (let vo = 0; vo < c.voices; vo++) out[vo][s] = v
  }


  // `bars` becomes `len`, `off` goes, and the curve holds every repetition
  // drawn out.  The points inside each repetition are carried over as they
  // stand, bends and all; only where a repetition is CUT is a point invented,
  // and that one is sampled so the value at the cut is what was drawn there.
  static chop(clip, {bars, end, list}) {
    const pts = clip.points || []
    if (pts.length < 2) return null

    const out = []
    const vAt = ph => sampleCurve(pts, ph)

    const add = (t, v, from) => {
      const p = {t: clamp01(t), v}
      if (from?.c) p.c = from.c
      if (from?.s) p.s = from.s
      if (from?.out) p.out = from.out
      if (from?.in)  p.in  = from.in

      if (!out.length || EPS_T / 2 < p.t - out[out.length - 1].t) out.push(p)
    }

    for (const {phase, room, t0, t1} of list) {
      // Where a stretch lands exactly ON a source point -- every stretch of a
      // clip that was never trimmed -- that point comes over WHOLE: its bend
      // describes the segment leaving it, and synthesizing a bare point there
      // threw the curvature away (Joseph, 2026-09-19).
      const at0 = pts.find(p => Math.abs(p.t * bars - phase) < EPS_T * bars)

      add(t0, at0 ? at0.v : vAt(phase / bars), at0)

      for (const p of pts) {
        const at = p.t * bars - phase
        if (at <= EPS_T * bars || room <= at) continue
        add(t0 + at / clip.len, p.v, p)
      }

      // Where the shape STARTS OVER, both sides of it: the last value then the
      // first, a hair apart.  Without the pair the wrap reads as a ramp across
      // the whole next repetition, which is the one thing a repeat is not.
      if (t1 < 1) add(t1 - EPS_T, vAt((phase + room) / bars))
    }

    add(1, vAt(end))

    const next = {...clip, bars: clip.len, points: out}
    delete next.off

    return next
  }
}
