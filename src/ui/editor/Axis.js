// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// How far a view may hang over either end of its axis, as a share of itself.
// Without it a marker sitting on zero was half off the canvas, and one on the
// last frame was jammed against whatever is beside the view (Joseph,
// 2026-09-23).  A share and not a pixel count, so it is the same margin at
// every zoom and needs nothing measured.  Only the VIEW overhangs: there is
// still no such thing as a position before zero (see SampleEditor.snapOne).
export const PAD = 1 / 32


// One axis of an editor's view, as the piano roll keeps it: `scale` pixels per
// unit and the unit at the near edge, `start` -- beats across the roll, rows
// down it (see docs/Clip_Kinds.md, The editor base).  The arithmetic, and none
// of the state: a view keeps its own reactive fields and asks this what they
// become, so every editor zooms, pans, fits and clamps the same way.
//
// Units are the view's own and grow away from the near edge.  An axis that
// grows the other way -- a roll's rows, the highest note at the top -- is
// counted from the far end by its view.
export class Axis {
  constructor(scale, start = 0) {
    this.scale = scale
    this.start = start
  }


  span(len)   {return len / this.scale}
  toPx(u)     {return (u - this.start) * this.scale}
  toUnit(p)   {return this.start + p / this.scale}


  // Scaled by `f`, what is under `p` held there: a zoom that did not was a view
  // that crept away from whatever you were looking at.  The scale is held to
  // `lo`..`hi` and the start left for `clamp` to settle.  `at` is the unit to
  // hold, where the view's own mapping says it is somewhere else than the
  // arithmetic would -- a scroll kept on whole pixels (see noteDraw.panX).
  zoomAt(p, f, lo = 0, hi = Infinity, at = this.toUnit(p)) {
    const scale = clamp(this.scale * f, lo, hi)
    return new Axis(scale, at - p / scale)
  }


  // ...about the middle of `len`, as a button zooms
  zoomBy(f, len, lo, hi) {return this.zoomAt(len / 2, f, lo, hi)}


  panBy(px) {return new Axis(this.scale, this.start - px / this.scale)}


  // `u0`..`u1` across `len`, centred, with `pad` of the span either side -- the
  // margin the view may hang over at each end (see clamp)
  fit(u0, u1, len, pad = 0, lo = 0, hi = Infinity) {
    const scale = clamp(len * (1 - 2 * pad) / Math.max(1e-9, u1 - u0), lo, hi)
    return new Axis(scale, (u0 + u1 - len / scale) / 2)
  }


  // Held to what the view may show: never less than `least` px a unit, and
  // scrolled no further than `pad` of the span past either end of `from`..`to`.
  // `whole` keeps the start on a whole unit and counts only whole units shown,
  // as a folded roll's rows are.
  clamp(len, {from = 0, to = 1, pad = 0, least = 0, whole = false} = {}) {
    const scale = Math.max(this.scale, least)
    const span  = whole ? Math.floor(len / scale) : len / scale
    const over  = span * pad
    const start = clamp(whole ? Math.round(this.start) : this.start,
      from - over, Math.max(from - over, to - span + over))

    return new Axis(scale, start)
  }


  // The least scale that shows `from`..`to` whole across `len`, the overhang
  // included
  static least(len, from, to, pad = 0) {
    return len * (1 - 2 * pad) / Math.max(1e-9, to - from)
  }


  // The same content across a box grown or shrunk from `was` to `len`: what
  // was on show stays on show, magnified, from the same near edge
  rescale(was, len, lo = 0, hi = Infinity) {
    return 0 < was ? new Axis(clamp(this.scale * len / was, lo, hi), this.start)
      : this
  }
}
