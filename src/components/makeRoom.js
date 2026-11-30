// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// Shifting components out of the way of one that is growing.  Pure geometry in
// grid cells, so it can be reasoned about -- and tested -- without a grid.
//
// A component grows along one axis.  Everything it would run into moves by the
// same amount, and so does whatever THAT would run into: the push is transitive
// or it just relocates the overlap.
//
// A SHRINK moves nothing.  What a grow pushed out stays out: the layout is the
// user's, and a component sliding back under the pointer for a reason they did
// not ask for is not a correction (Joseph, 2026-09-06).  Undo still puts
// everything back, because the push it inverts is a recorded move.
//
// Contact is a gap smaller than the step, measured along the growth axis, with
// an overlap across it.  A component with room to spare does not move: "push
// what is in the way", not "insert a column".
//
// `cells` is the grid being worked in -- the caller's, since a compound's
// canvas is not the project's -- and nothing here imports it, which is what
// keeps this testable on its own.

import {layoutOf} from '../engine/layout.js'


// A component's box, in the {x, y, w, h} the maths here wants.  The one place
// a component is read at all: everything below is boxes (see engine/layout.js).
const boxOf = c => {
  const at = layoutOf(c)
  return {x: at.x, y: at.y, w: at.width, h: at.height}
}


// Do two boxes overlap?
const hits = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h


// Do these overlap across `axis` -- i.e. could one be in the other's way?
const acrossOf = (a, b, axis) => axis == 'x'
  ? a.y < b.y + b.h && b.y < a.y + a.h
  : a.x < b.x + b.w && b.x < a.x + a.w


// Gap from a's far edge to b's near edge along `axis`, negative if b is behind
const gapOf = (a, b, axis) => axis == 'x'
  ? b.x - (a.x + a.w) : b.y - (a.y + a.h)


// Which components a growth of `step` cells reaches, transitively
function touched(boxes, id, step, axis) {
  const reach = step
  const set   = new Set([id])
  const queue = [id]

  while (queue.length) {
    const from = boxes[queue.shift()]

    for (const [cid, box] of Object.entries(boxes)) {
      if (set.has(cid)) continue

      const gap = gapOf(from, box, axis)
      if (0 <= gap && gap < reach && acrossOf(from, box, axis)) {
        set.add(cid)
        queue.push(cid)
      }
    }
  }

  set.delete(id)
  return set
}


// Where everything has to go for `id` to change size by (dx, dy).  Returns the
// moves as {id: {x, y}} -- empty when nothing is in the way -- or null when
// they will not fit, which is the caller's cue to refuse the whole edit.
//
// Only what moves is returned; the grower resizes itself.
export function makeRoom(comps, id, dx, dy, cells) {
  if (!comps[id] || (!dx && !dy)) return {}
  if (dx && dy) throw new Error('makeRoom: one axis at a time')

  // Nothing has to move for a component to take up less room, and nothing is
  // pulled back in behind it
  if (dx < 0 || dy < 0) return {}

  const axis  = dx ? 'x' : 'y'
  const step  = dx || dy
  const boxes = {}
  for (const [cid, c] of Object.entries(comps)) boxes[cid] = boxOf(c)

  const moves = {}

  for (const cid of touched(boxes, id, step, axis)) {
    const c  = boxOf(comps[cid])
    const at = {x: c.x, y: c.y, [axis]: c[axis] + step}

    // The far edge is the one a push runs out of grid on
    if (cells.x < at.x + c.w || cells.y < at.y + c.h) return null

    moves[cid] = at
  }

  // The grower itself has to fit, growing or not
  const g = boxOf(comps[id])
  if (cells.x < g.x + g.w + dx || cells.y < g.y + g.h + dy) return null

  return moves
}


// --- Making room for something being PLACED ---------------------------------
//
// The other half of the same idea.  A component is being dragged -- off the
// palette, out of the library, or across the grid -- and whatever it would land
// on parts for it, live, so the drop can be seen before it is taken.
//
// Everything overlapping the dragged boxes moves along ONE axis, away from the
// anchor: the middle of the component under the pointer.  Which way each one
// goes is decided from the anchor rather than by each for itself, so the two
// sides part instead of scattering, and nothing is ever pushed into anything
// coming the other way.  A push is transitive -- whatever a moving component
// runs into moves the same way.
//
// Sideways FIRST, always.  The grid is far wider than it is tall -- 192 cells
// by 64 -- so x is where the room is, and a fixed preference is what makes the
// preview readable: the same drop parts the same way every time, rather than
// swapping axis for a cheaper answer as the pointer crosses a cell.
//
// Down is the fallback, taken only where sideways will not fit -- which is what
// keeps a drop against the right-hand edge from being refused for want of a
// direction it never needed.  Neither fitting is a refusal, exactly as a drop
// onto something is refused today (see Grid.canPlaceComponent).
//
// Nothing here mutates its input, and the caller recomputes from the layout as
// it was BEFORE the drag on every move.  Never from the last preview: the
// pushes would accumulate, and dragging across the grid would leave a wake.


// Where `id` has to go to clear the dragged boxes and everything already
// settled ahead of it, along `axis` in `dir` -- or null where it is clear.
// Each obstacle is tested against the position the last one pushed it to, so
// one call clears all of them.
function clearOne(now, id, boxes, settled, axis, size, dir) {
  const me = now[id]
  let to   = me[axis]

  const past = o => {
    if (!hits({...me, [axis]: to}, o)) return
    to = dir < 0 ? o[axis] - me[size] : o[axis] + o[size]
  }

  for (const o of boxes) past(o)
  for (const oid of settled) past(now[oid])

  return to == me[axis] ? null : to
}


// Everything that has to move along `axis` for `boxes` to be where they are, or
// null where it cannot be done.
function pushOut(comps, boxes, anchor, axis, cells) {
  const size  = axis == 'x' ? 'w' : 'h'
  const limit = axis == 'x' ? cells.x : cells.y
  const now   = {}
  const dir   = {}

  for (const [id, c] of Object.entries(comps)) {
    now[id] = boxOf(c)
    // Which way each one parts, decided once from the anchor: everything on one
    // side goes the same way, so nothing is ever pushed into something coming
    // the other way.
    dir[id] = now[id][axis] + now[id][size] / 2 < anchor[axis] ? -1 : 1
  }

  // In the order the push TRAVELS -- nearest the anchor first, whichever way it
  // is going.  That is what keeps a row a row: a component clears its neighbour
  // in one jump, so one that moved before its neighbour lands PAST it and the
  // two come out in the other order.  Going outward, everything a component
  // runs into is still where it started when its turn comes.
  //
  // One pass is enough for the same reason: a component only ever pushes what
  // is further out than itself, and that has not been settled yet.
  const order = Object.keys(now).sort((a, b) =>
    dir[a] * now[a][axis] - dir[b] * now[b][axis])

  for (let i = 0; i < order.length; i++) {
    const id = order[i]
    const to = clearOne(now, id, boxes, order.slice(0, i), axis, size, dir[id])
    if (to == null) continue

    now[id][axis] = to
    if (to < 0 || limit < to + now[id][size]) return null
  }

  // Nothing may be left overlapping.  Two components straddling the anchor can
  // be parted into a third that had no reason to move, and a layout with an
  // overlap in it is not an answer -- it is the other axis's turn.
  const out = {}

  for (const [id, b] of Object.entries(now)) {
    const was = layoutOf(comps[id])
    if (b.x == was.x && b.y == was.y) continue

    for (const o of boxes) if (hits(b, o)) return null
    for (const oid of Object.keys(now))
      if (oid != id && hits(b, now[oid])) return null

    out[id] = {x: b.x, y: b.y}
  }

  return out
}


// Where everything has to go for `boxes` to be placed, as {id: {x, y}} -- empty
// when nothing is in the way -- or null when it cannot be done, which is the
// caller's cue to refuse the drop.
//
// `comps` is everything NOT being dragged, `boxes` the dragged components where
// they would land, and `anchor` the middle of the one under the pointer.
export const clearFor = (comps, boxes, anchor, cells) =>
  pushOut(comps, boxes, anchor, 'x', cells) ??
  pushOut(comps, boxes, anchor, 'y', cells)
