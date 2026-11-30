// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {sampleCurve, scaleTimes} from '../../algo/CurveShape.js'
import {EPS_T, ClipKind} from './ClipKind.js'


// A curve: breakpoints in BARS from its start, and the LOOP it plays, `play:
// {from, bars}` -- in bars, where in the curve it starts and how long it is --
// as a note pattern holds its own (see NoteKind).  The loop is stored and is
// what the lane repeats, so editing the points never moves it (Joseph,
// 2026-10-04); `off` on the clip is a trim's phase inside it, as on any clip.
//
// The curve itself stores no length: it reaches its furthest point, or the
// loop's end where that runs further, holding its last value out to it (see
// extent).  A `.skwerl-curve` is the shape over 0..1 with its length beside it
// (see load, file).
export class CurveKind extends ClipKind {
  static kind  = 'curve'
  static key   = 'points'
  static out   = 'auto'
  static media = 'curve'
  static label = 'Curve'

  // Flat at whatever the lane is already putting out, so a clip drawn into a
  // gap picks up where the one before it left off rather than jumping to zero
  static blank({held, bars = 1} = {}) {
    const v = held ?? 0, b = 0 < bars ? bars : 1
    return {points: [{t: 0, v}, {t: b, v}], play: {from: 0, bars: b}}
  }

  // A file's length, and the file onto a clip: its 0..1 laid over that many
  // bars, looping all of it
  static barsOf(p) {return 0 < p?.bars ? p.bars : 1}

  static load(p, bars) {
    const b = 0 < bars ? bars : 1
    return {points: scaleTimes(p?.points ?? [], b), play: {from: 0, bars: b}}
  }


  // The loop: a pattern's, in bars (see NoteKind.contentBars).  A clip with
  // none yet loops the whole curve.
  static loopOf(clip) {
    const p = clip?.play
    return 0 < p?.bars ? {from: p.from || 0, bars: p.bars}
      : {from: 0, bars: CurveKind.extent(clip) || clip?.len || 1}
  }

  static contentBars(clip) {return 0 < clip?.play?.bars ? clip.play.bars : 0}

  // ...and how far the curve itself reaches
  static extent(clip) {
    const p = clip?.points, l = clip?.play
    const last = p?.length ? p[p.length - 1].t : 0
    return Math.max(last, 0 < l?.bars ? (l.from || 0) + l.bars : 0)
  }

  static valueAt(clip, phase) {
    const {from, bars} = CurveKind.loopOf(clip)
    return sampleCurve(clip.points || [], from + phase * bars)
  }


  // The points over 0..1 of the window [from, from + bars] -- the loop, which
  // is what every view of a clip draws (see ui/kinds/curve/CurveUI.view), or
  // an editor's room -- and back into bars.  A time the edit did not move is
  // the one it had, not the same time there and back: 71 came back
  // 71.00000000000001, a point nobody touched written by every edit (Joseph,
  // 2026-10-04).
  static shape(clip, {from, bars} = CurveKind.loopOf(clip)) {
    const k = 1 / bars
    return scaleTimes((clip.points ?? []).map(p => ({...p, t: p.t - from})), k)
  }

  static unshape(clip, points, {from, bars} = CurveKind.loopOf(clip)) {
    const k   = 1 / bars
    const had = new Map((clip.points ?? []).map(p => [(p.t - from) * k, p]))
    const at  = (t, was) => was !== undefined && t === was * k ? was : t * bars

    return points.map(p => {
      const o = had.get(p.t)
      const q = {...p, t: o ? o.t : from + p.t * bars}
      if (p.out) q.out = {...p.out, t: at(p.out.t, o?.out?.t)}
      if (p.in)  q.in  = {...p.in,  t: at(p.in.t,  o?.in?.t)}
      return q
    })
  }


  // ...and as a curve file has it: 0..1 of how far it reaches, and that
  static file(clip) {
    const bars = CurveKind.extent(clip) || 1
    return {points: CurveKind.shape(clip, {from: 0, bars}), bars}
  }


  // A value on every voice.  Where the head has stopped it holds the value it
  // stopped on, and in a gap -- or before the first clip -- what the clip
  // before it was putting out as it ended.
  static idle = true

  // Over the entry's `bars`, worked out once per edit rather than per sample
  static play(e, at, out, s, st, c) {
    const v = sampleCurve(e.clip.points || [],
      (e.clip.play?.from || 0) + at * e.bars)
    for (let vo = 0; vo < c.voices; vo++) out[vo][s] = v
  }

  static rest(out, s, st, before, c) {
    const v = before ? before.end : 0
    for (let vo = 0; vo < c.voices; vo++) out[vo][s] = v
  }


  // The curve becomes the clip's own `len` of it, looped whole, `off` goes,
  // and it holds every repetition drawn out.  The points inside each
  // repetition are carried over as they stand, bends and all; only where a
  // repetition is CUT is a point invented, and that one is sampled so the
  // value at the cut is what was drawn there.  `bars`, `phase` and `room` are
  // bars of the loop; `t0`, `t1` and `end` share of the clip's length and of
  // the loop's.
  static chop(clip, {bars, end, list}) {
    const pts = clip.points || []
    if (pts.length < 2) return null

    const len  = clip.len
    const from = CurveKind.loopOf(clip).from
    const eps  = EPS_T * bars
    const out  = []
    const vAt  = at => sampleCurve(pts, from + at)

    const add = (t, v, p) => {
      const q = {t: Math.max(0, Math.min(len, t)), v}
      if (p?.c) q.c = p.c
      if (p?.s) q.s = p.s
      if (p?.out) q.out = p.out
      if (p?.in)  q.in  = p.in

      if (!out.length || EPS_T * len / 2 < q.t - out[out.length - 1].t)
        out.push(q)
    }

    for (const {phase, room, t0, t1} of list) {
      // Where a stretch lands exactly ON a source point -- every stretch of a
      // clip that was never trimmed -- that point comes over WHOLE: its bend
      // describes the segment leaving it, and synthesizing a bare point there
      // threw the curvature away (Joseph, 2026-09-19).
      const at0 = pts.find(p => Math.abs(p.t - from - phase) < eps)

      add(t0 * len, at0 ? at0.v : vAt(phase), at0)

      for (const p of pts) {
        const at = p.t - from - phase
        if (at <= eps || room <= at) continue
        add(t0 * len + at, p.v, p)
      }

      // Where the shape STARTS OVER, both sides of it: the last value then the
      // first, a hair apart.  Without the pair the wrap reads as a ramp across
      // the whole next repetition, which is the one thing a repeat is not.
      if (t1 < 1) add((t1 - EPS_T) * len, vAt(phase + room))
    }

    add(len, vAt(end * bars))

    const next = {...clip, points: out, play: {from: 0, bars: len}}
    delete next.off

    return next
  }
}
