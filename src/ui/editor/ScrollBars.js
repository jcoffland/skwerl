// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import T from '../theme.js'

// A view's scrollbars, drawn on its own canvas: where the thumb is, how
// long it is, and the bars themselves.


export const SB = 9                    // scrollbar thickness (px)

// The smallest a thumb may be drawn, so a deep zoom leaves something to take
// hold of
const TMIN = 0.06

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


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


// One scrollbar, drawn: along the bottom (`h`) or the right (`v`) of a view, in
// `rect`, over the ROOM the view may scroll through, `c0`..`c1` in the view's
// own units, with `z0`..`z1` of it on show.  The view keeps its own state; this
// says where the thumb is, what a press on it hits, and where the view goes
// when it is dragged (see ui/editor/Axis.js).
//
// `flip` is an axis that grows toward the near end of the bar -- values up the
// right of a plot, the top of the bar the top of the range.  The roll's rows
// grow down, as time grows right, and are not.
export class ScrollBar {
  constructor(axis, rect, c0, c1, z0, z1, flip = false) {
    Object.assign(this, {axis, rect, c0, c1, z0, z1, flip})
  }


  thumb() {
    return thumbOf(this.c0, this.c1, this.z0, this.z1, this.flip ? 'v' : 'h')
  }


  // Where a press at `x`, `y` lands along the bar, 0..1, and whether it is on
  // the thumb -- or null off the bar
  hit(x, y) {
    const b = this.rect
    if (x < b.x || b.x + b.w < x || y < b.y || b.y + b.h < y) return null

    const along = this.axis == 'h' ? (x - b.x) / b.w : (y - b.y) / b.h
    const t     = this.thumb()

    return {at: clamp(along, 0, 1),
      onThumb: t.at <= along && along <= t.at + t.len}
  }


  // The view's near edge, in its units, for a press at `along` holding the
  // thumb `grab` of the way in: a half for a jump, where it was taken for a
  // drag
  startFor(along, grab) {
    const t   = this.thumb()
    const f   = clamp(along - grab * t.len, 0, 1 - t.len)
    const all = this.c1 - this.c0

    return this.flip ? this.c1 - f * all - (this.z1 - this.z0)
      : this.c0 + f * all
  }


  paint(ctx) {
    const b = this.rect, t = this.thumb()

    ctx.fillStyle = T.bar
    ctx.fillRect(b.x, b.y, b.w, b.h)

    ctx.fillStyle = T.thumb
    if (this.axis == 'h')
      ctx.fillRect(b.x + t.at * b.w + 1, b.y + 2, t.len * b.w - 2, b.h - 4)
    else ctx.fillRect(b.x + 2, b.y + t.at * b.h + 1, b.w - 4, t.len * b.h - 2)
  }
}
