// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {PORT_PX} from '../engine/portConfig.js'

// Align / distribute geometry for the face editor.  Boxes are {l, t, w, h} in
// face-space px and are repositioned in place; sizes are never changed.
//
// Both take an optional `face` {w, h}: without it the selection is its own
// reference, with it the face is.  A single box only makes sense against the
// face -- there is nothing else to align it to.

// The face is its content box alone.  The strips around it, where edge ports
// hang at negative offsets, are not part of it: elements out there take no
// part in a face-relative layout, and an overhang is not counted.
export const inFace = (b, face) =>
  0 < b.l + b.w && b.l < face.w && 0 < b.t + b.h && b.t < face.h


// A box held where the editor can still reach it: somewhere on the face's
// GRAPH PAPER, which is not the face.  A layout is worked out on the paper
// around it -- an element parked out there is still drawn, still selectable and
// still draggable back -- and the port strip lives out there by rights, a port
// sitting flush outside an edge at l = -w.  Off the paper is off the panel:
// nothing to press on, and the rubber band never reaches it.
//
// `area` is that paper as {l, t, r, b} in FACE px -- screen px divided by the
// zoom, the space the editor works in.  At the 0.3 the zoom bottoms out at, a
// drag a quarter of the way across the screen is eight hundred of them.
//
// The size is the element's own business: a box too big for the paper keeps it
// and lands against the near edge.
export function clampBox(box, area) {
  const at = (pos, size, lo, hi) =>
    Math.max(lo, Math.min(box[pos], hi - box[size]))

  return {...box, l: at('l', 'w', area.l, area.r),
    t: at('t', 'h', area.t, area.b)}
}


// Grid units -> px for one element, preserving what it resolves to: the anchors
// it sets stay the ones it sets, and w/h default to one cell, like UIView.  px
// is the unit the editor works in, so a face converts on its first edit.
//
// A port is the exception both ways: it is a fixed square, so its size is
// neither the element's to say nor a cell's to scale (see UIView.dims).
export function pxGeometry(el, cell) {
  const port = el.ui == 'port'
  const px = port ? {units: 'px', w: PORT_PX, h: PORT_PX}
    : {units: 'px', w: (el.w ?? 1) * cell.w, h: (el.h ?? 1) * cell.h}

  for (const k of ['l', 'r']) if (el[k] != null) px[k] = el[k] * cell.w
  for (const k of ['t', 'b']) if (el[k] != null) px[k] = el[k] * cell.h
  for (const k in px) if (k != 'units') px[k] = Math.round(px[k])

  return px
}


const overlaps = (a, b) =>
  a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h


// The first place a box of `size` fits with nothing already there.  Read the
// way a page is -- top to bottom, then left to right -- and flush against what
// is already on the face rather than on a grid of its own, so a second panel
// lands beside the first instead of a few pixels off it.
//
// This is what lets a new element be added without a position: a toolbar click
// has none, and dropping everything at the top left put it under whatever was
// already sitting there.  A panel is the case that mattered -- it goes to the
// BACK of the draw order, so one that landed under an existing element could
// not be seen at all, let alone grabbed.
//
// `room` is where it may go, measured from the FACE's top left: the graph paper,
// which reaches past the face on every side (see FaceEditor.stageArea).  That is
// what lets a FULL face still take another element -- the scan reaches the rows
// under it and the new one lands there, hanging off the bottom, rather than on
// top of what is already there.  Nothing prefers the face: reading order does
// it, since every spot on the face comes before every spot below it.
//
// Null when nothing fits anywhere in the room, which is the caller's to answer.
export function freeSpot(boxes, size, room) {
  // What is out in the gutters is not in the way: an edge port hangs outside
  // the face's top left corner, which is where the room starts counting
  const on  = boxes.filter(b => inFace(b, room))
  const fit = (vals, span, limit) =>
    [...new Set(vals)].filter(v => 0 <= v && v + span <= limit)
      .sort((a, b) => a - b)

  const xs = fit([0, ...on.map(b => b.l + b.w)], size.w, room.w)
  const ys = fit([0, ...on.map(b => b.t + b.h)], size.h, room.h)

  for (const y of ys)
    for (const x of xs) {
      const box = {l: x, t: y, w: size.w, h: size.h}
      if (!on.some(b => overlaps(b, box))) return {x, y}
    }

  return null
}


// Which face edges an element is ATTACHED to.  One edge glues it to that edge
// when the face is resized; both make the span between them its size, except a
// port, which centres in it instead (see UIView.dims).
//
// `l`/`t` is the default and there is no "attached to neither": an element with
// neither edge of an axis draws at 0 there whatever its box says, so that is not
// a state to represent, let alone one to offer.
export function anchorsOf(el) {
  const a = {l: el?.l != null, r: el?.r != null,
    t: el?.t != null, b: el?.b != null}

  if (!a.l && !a.r) a.l = true
  if (!a.t && !a.b) a.t = true

  return a
}


// One box as the geometry keys a given set of anchors asks for: the same place
// on the face, said the way those edges say it.
//
// Which edges an element is attached to is the one thing about its geometry that
// moving it must NOT decide.  Re-expressing every box as `l`/`t` -- which is
// what the editor used to write, to be sure an anchor could not derive a
// conflicting size -- silently turns a stretched element into a fixed one and an
// edge port into an offset from the left, and it does it on the first drag.
//
// `w`/`h` go out either way, even on an axis whose span the anchors derive: it is
// the size that axis goes back to when it is released.
export function anchorGeom(box, edges, face) {
  const g = {units: 'px', w: Math.round(box.w), h: Math.round(box.h)}

  const axis = (lo, hi, size, span) => {
    g[lo] = edges[lo] ? Math.round(box[lo]) : undefined
    g[hi] = edges[hi] ? Math.round(span - box[lo] - box[size]) : undefined
  }

  axis('l', 'r', 'w', face.w)
  axis('t', 'b', 'h', face.h)

  return g
}


// ...and that set with one edge attached or released.  Null where there is
// nothing to do, which is releasing the last edge of an axis: see anchorsOf.
export function anchorSet(el, edge, on) {
  const edges = anchorsOf(el)
  if (edges[edge] == on) return null

  const other = {l: 'r', r: 'l', t: 'b', b: 't'}[edge]
  if (!on && !edges[other]) return null

  return {...edges, [edge]: on}
}


// Align to the outermost edge of the selection (or its center line).  Against
// the face the selection moves as one block, keeping its internal layout.
export function alignBoxes(boxes, edge, face) {
  if (boxes.length < (face ? 1 : 2)) return false

  let l = Math.min(...boxes.map(b => b.l))
  let t = Math.min(...boxes.map(b => b.t))
  let r = Math.max(...boxes.map(b => b.l + b.w))
  let b = Math.max(...boxes.map(b => b.t + b.h))

  if (face) {
    // Clip the block to the face: what hangs outside doesn't move it
    l = Math.max(0, l)
    t = Math.max(0, t)
    r = Math.min(face.w, r)
    b = Math.min(face.h, b)

    let dx = 0, dy = 0

    switch (edge) {
    case 'left':   dx = -l;                         break
    case 'center': dx = (face.w - (r - l)) / 2 - l; break
    case 'right':  dx = face.w - r;                 break
    case 'top':    dy = -t;                         break
    case 'middle': dy = (face.h - (b - t)) / 2 - t; break
    case 'bottom': dy = face.h - b;                 break
    default: return false
    }

    for (const box of boxes) {
      box.l += dx
      box.t += dy
    }

    return true
  }

  for (const box of boxes)
    switch (edge) {
    case 'left':   box.l = l;                   break
    case 'center': box.l = (l + r - box.w) / 2; break
    case 'right':  box.l = r - box.w;           break
    case 'top':    box.t = t;                   break
    case 'middle': box.t = (t + b - box.h) / 2; break
    case 'bottom': box.t = b - box.h;           break
    default: return false
    }

  return true
}


// Even out the gaps along `axis` ('h' or 'v').  Across the selection the two
// outermost boxes stay put; across the face the run spans the whole face, so
// two boxes are already enough to have a gap between them.
// Push them together along an axis: the order they are in already, laid end to
// end from where the first one starts.  Distribute spreads a selection over the
// room it has; this takes the room OUT of it, which is what a row of knobs
// wants once they are the right size.
//
// The other axis is not touched -- packing is one decision, and a row that also
// jumped into line would be two.
export function packBoxes(boxes, axis) {
  if (boxes.length < 2) return false

  const pos  = axis == 'h' ? 'l' : 't'
  const size = axis == 'h' ? 'w' : 'h'

  const order = [...boxes].sort((a, b) => a[pos] - b[pos])

  let at = order[0][pos]
  for (const box of order) {
    box[pos] = at
    at += box[size]
  }

  return true
}


export function distributeBoxes(boxes, axis, face) {
  if (boxes.length < (face ? 2 : 3)) return false

  const pos  = axis == 'h' ? 'l' : 't'
  const size = axis == 'h' ? 'w' : 'h'

  const order = [...boxes].sort((a, b) => a[pos] - b[pos])
  const last  = order[order.length - 1]
  const used  = order.reduce((n, b) => n + b[size], 0)

  const start = face ? 0 : order[0][pos]
  const span  = face ? (axis == 'h' ? face.w : face.h)
    : last[pos] + last[size] - start
  const gap   = (span - used) / (order.length - 1)

  let at = start
  for (const box of order) {
    box[pos] = at
    at += box[size] + gap
  }

  return true
}
