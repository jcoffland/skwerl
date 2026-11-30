// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import T from '../theme.js'

// The PLAY LOOP as every content editor draws it -- a sample's in the wave
// editor, a pattern's in the piano roll -- so the one thing reads as one thing
// wherever it is.  The roll had red and green markers of its own (Joseph,
// 2026-09-24).

export const GRAB  = 10      // how near the pointer has to land to take an edge
export const TAB_W = 9       // the handle drawn at the top of an edge
export const TAB_H = 7

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))


// Two flags and the line between them.  Along the top rather than full height
// -- what plays is a property of the clip, and a line down the middle of the
// content would read as something to edit.
//
// `at` is the two edges in px, and `x0..x1` the part of the canvas the content
// is drawn on.  `hover` names the edge under the pointer, and `flags` whether
// there are handles at all: a preview has nothing to grab.
export function paintLoop(ctx, at, {x0, x1, top, h, hover = '', flags = true}) {
  const xs = at.map(x => clamp(x, x0 + 1, x1 - 1))

  ctx.save()
  // The play loop's own colour.  Not either of the selection's: the two are
  // different things and reading them apart at a glance is the whole point of
  // having two.
  ctx.fillStyle = T.clipLoop

  // The span, as a bar across the top -- to the edge where it runs off it,
  // which is true: it carries on out of sight
  ctx.globalAlpha = 0.5
  ctx.fillRect(xs[0], top, xs[1] - xs[0], 2)
  ctx.globalAlpha = 1

  for (let i = 0; i < xs.length; i++) {
    // A marker out of the window is not drawn.  Pinned to the edge it read
    // as a marker THERE -- the loop's end sat on the end of the audio until
    // the view was zoomed out far enough to reach it (Joseph, 2026-09-23).
    // The inset is for one that is ON the edge, by a pixel or so.
    if (at[i] < x0 - 1 || x1 + 1 < at[i]) continue

    paintEdge(ctx, xs[i], {top, h, color: T.clipLoop, end: !!i, flag: flags,
      on: hover == (i ? 'end' : 'start')})
  }

  ctx.restore()
}


// One edge of a region: a line down the content and a flag at the top pointing
// INTO the region, so which end is which is readable without measuring.  The
// loop's two, and a Sampler's `start` and `end` in their own colours.
export function paintEdge(ctx, x, {top, h, color, end = false, on = false,
    flag = true}) {
  ctx.strokeStyle = color
  ctx.fillStyle   = color
  ctx.lineWidth   = on ? 3 : 1
  ctx.beginPath()
  ctx.moveTo(x + 0.5, top)
  ctx.lineTo(x + 0.5, top + h)
  ctx.stroke()
  ctx.lineWidth   = 1

  if (!flag) return

  const w = (on ? TAB_W * 1.6 : TAB_W) * (end ? -1 : 1)

  ctx.beginPath()
  ctx.moveTo(x, top)
  ctx.lineTo(x + w, top)
  ctx.lineTo(x, top + (on ? TAB_H * 1.6 : TAB_H))
  ctx.closePath()
  ctx.fill()
}


// Which of two edges, in px, `x` is on, if either
export function edgeAt(x, [a, b]) {
  const d0 = Math.abs(x - a)
  const d1 = Math.abs(x - b)
  if (GRAB < Math.min(d0, d1)) return null

  return d0 <= d1 ? 'start' : 'end'
}
