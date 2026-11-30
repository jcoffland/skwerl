// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {snapPx} from '../Canvas.js'

// Where each row of a stack of lanes is, on one canvas (see Lane.js for
// what is drawn in one).


const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// How far a stacked row's plot is inset from its own top, below the gap, in px:
// enough to clear a point handle, so one at v 1 and one at v 0 on the lane
// above are two whole handles apart rather than touching (see Rows.plot)
export const PAD = 6

// ...and from its bottom and its two ends: next to nothing, so a clip ends where
// the next row's header begins and runs out to the edges of the window (Joseph,
// 2026-09-27).  A curve holds its points clear of the edges itself, inside its
// clip (see Lane `inset`).
export const RIM = 2

// ...and a single lane's plot from its own ends: a point at t 0 or t 1 is
// centred on the edge of the plot, so with none of this the half of it outside
// is clipped away with the row.  8px clears the ring a picked point wears
// (HR + 2.5 + the stroke, see CurveUI.paintPoints).
//
// It is the PLOT that is inset and not the row.  The space is the LANE's -- it
// carries the lane's background and its value grid, a band select starts in it
// and a press in it names that lane -- it simply has no t in it.  Held outside
// the row, it was canvas: black, dead to the pointer, and no wider than the
// margin the host happened to leave (Joseph, 2026-09-06).
export const PADX = 8

// Where each row of a stack sits, and which one a pointer is in.
//
// Its own class, and pure, because this is exactly the arithmetic that goes
// wrong by half a gap and cannot be seen when it does: a press landing one row
// off, a plot overlapping the next one, a row culled while a pixel of it is
// still on screen.  All of it is testable in Node this way (see test/lanes.js).
//
// `rowH` of 0 is the other layout entirely: ONE row, filling the area.  That is
// a single-lane view -- a Curve, a Map, a transfer curve -- and it is the same
// class so that nothing above has to ask which layout it is in.
export class Rows {
  // `layout` is rows of their OWN heights (see Rows.layout), null for every row
  // `rowH` tall.  `scale` is the canvas's bitmap px per CSS px, which puts every
  // edge these answer on the pixel grid (see onGrid); none leaves them as they
  // fall.
  constructor({area, rowH = 0, gap = 0, count = 1, scrollTop = 0,
    layout = null, scale = 0}) {
    this.area   = area
    this.rowH   = rowH
    this.gap    = gap
    this.count  = count
    this.top    = scrollTop
    this.pitch  = rowH + gap
    this.layout = rowH ? layout : null
    this.scale  = scale
  }


  // A rect with its edges on whole bitmap pixels.  Everything drawn from these
  // rows -- a row, its plot, a clip on it and the frame round that -- takes
  // its edges from here, so no two of them can round a shared edge two ways:
  // a curve showed a pixel past its clip's frame, and a line between two rows
  // sat a pixel off at some widths (Joseph, 2026-09-29).
  onGrid(r) {
    const s = this.scale
    if (!s) return r

    const x0 = snapPx(r.x, s), y0 = snapPx(r.y, s)
    return {x: x0, y: y0, w: snapPx(r.x + r.w, s) - x0,
      h: snapPx(r.y + r.h, s) - y0}
  }


  // Rows of their own heights: each `{h, head}`, `h` its `rowH` -- 0 for a row
  // not drawn at all, whose gap goes with it -- and `head` the px of a BAND
  // above its gap, which belongs to no plot (a group's header).  Worked out
  // once, since a Rows is built per read (see ui/lanes/LaneStack.rows).
  static layout(sizes, rowH, gap) {
    if (!sizes) return null

    const tops = [0], h = [], head = []
    for (const s of sizes) {
      const rh = s?.h ?? rowH, bh = s?.head ?? 0

      h.push(rh)
      head.push(bh)
      tops.push(tops[tops.length - 1] + bh + (rh ? gap + rh : 0))
    }

    return {tops, h, head}
  }


  // Row i's own `rowH`, and how far down the stack it starts, its band included
  rh(i)  {return this.layout ? this.layout.h[i] ?? 0 : this.rowH}
  top0(i) {return this.layout ? this.layout.tops[i] : i * this.pitch}


  // Row i: what is PAINTED for that lane, the gap above its plot included.
  // That space belongs to the lanes -- the background, the grid and the play
  // head run through it, so the stack reads as one picture rather than a column
  // of boxes, and a band select can start in it.  A row not drawn is 0 tall.
  row(i) {return this.onGrid(this.rawRow(i))}

  rawRow(i) {
    const a = this.area
    if (!this.rowH) return a

    const L = this.layout
    if (!L) return {x: a.x, y: a.y + i * this.pitch - this.top, w: a.w,
      h: this.pitch}

    const h = L.h[i] ? this.gap + L.h[i] : 0
    return {x: a.x, y: a.y + L.tops[i] + L.head[i] - this.top, w: a.w, h}
  }


  // ...and the band above it, or null where it has none
  band(i) {
    const a = this.area, bh = this.layout?.head[i]
    if (!bh) return null

    return this.onGrid({x: a.x, y: a.y + this.layout.tops[i] - this.top,
      w: a.w, h: bh})
  }


  // How far along the row the axis runs, which every lane shares: the area less
  // the pad at either end.  Everything in window units is over THIS and not the
  // area -- a grid line, the loop, the cursor -- or the picture would disagree
  // with the shapes drawn on it by the pad (see ui/lanes/LaneStack.xAt).
  span() {
    const a = this.area, px = this.rowH ? RIM : PADX
    return {x: a.x + px, w: Math.max(1, a.w - 2 * px)}
  }


  // ...and its PLOT, which is what 0..1 maps over.  Inset from the row on every
  // side, so nothing can be drawn or dragged into the space between two lanes or
  // past either end of the axis: it is margin that is painted, not axis.  A row
  // too short for one -- folded to its clips' headers -- has a plot 0 tall.
  plot(i) {
    const r = this.rawRow(i), s = this.span()
    if (!this.rowH) return this.onGrid({x: s.x, y: r.y, w: s.w, h: r.h})
    if (!r.h) return this.onGrid({x: s.x, y: r.y, w: s.w, h: 0})

    return this.onGrid({x: s.x, y: r.y + this.gap + PAD, w: s.w,
      h: Math.max(0, this.rh(i) - PAD - RIM)})
  }


  // Which row a y is in.  The whole ROW answers, half-gaps included: a press in
  // the space between two plots belongs to one of them, and the row is what says
  // which.  Clamped, so a press in the margin above or below the stack still
  // names a lane rather than nothing.  A band is its row's; a row not drawn is
  // never the answer, except by its band.
  at(y) {
    if (!this.rowH) return 0

    const yy = y - this.area.y + this.top
    const L  = this.layout
    if (!L) return clamp(Math.floor(yy / this.pitch), 0, this.count - 1)

    // The last row starting at or above it -- which skips every row with no
    // height, since the next starts where it does -- then back off the end
    // past any that are not drawn
    let lo = 0, hi = this.count - 1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (L.tops[m] <= yy) lo = m
      else hi = m - 1
    }

    while (lo && L.tops[lo] == L.tops[lo + 1]) lo--

    return lo
  }


  // The row whose band `y` is in, or -1
  bandAt(y) {
    if (!this.layout) return -1

    const i = this.at(y), b = this.band(i)
    return b && b.y <= y && y < b.y + b.h ? i : -1
  }


  // The rows a canvas `h` px tall actually shows.  This is the saving a canvas
  // per lane could never have: those repaint whether they are scrolled into view
  // or not, and a stack can be a hundred rows deep.  A row not drawn is shown
  // only for its band.
  visible(h) {
    if (!this.rowH) return this.count ? [0] : []

    // `ceil - 1` and not `ceil`: a row whose TOP is at exactly y + h has no
    // pixel on screen, so ceil alone drew one extra row every frame
    const y   = this.top - this.area.y
    const out = []
    const L   = this.layout

    if (!L) {
      const lo = Math.max(0, Math.floor(y / this.pitch))
      const hi = Math.min(this.count - 1, Math.ceil((y + h) / this.pitch) - 1)

      for (let i = lo; i <= hi; i++) out.push(i)
      return out
    }

    for (let i = this.at(this.area.y); i < this.count; i++) {
      if (y + h <= L.tops[i]) break
      if (y < L.tops[i + 1] && L.tops[i] < L.tops[i + 1]) out.push(i)
    }

    return out
  }


  // Every row together, on screen or not -- the canvas clips it.  The transport's
  // own marks run down the whole of it, which is what makes a stack read as one
  // timeline rather than as a column of plots.
  box() {
    const a = this.area
    if (!this.rowH) return a

    const h = this.layout ? this.layout.tops[this.count] : this.count * this.pitch
    return {x: a.x, y: a.y - this.top, w: a.w, h}
  }
}
