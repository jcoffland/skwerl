// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry from '../../../engine/MediaRegistry.js'
import {docPoints} from '../../../engine/frameDoc.js'
import {ClipUI}    from '../ClipUI.js'
import {CurveKind} from '../../../engine/kinds/CurveKind.js'
import {sampleCurve, handleMode} from '../../../algo/CurveShape.js'
import T from '../../theme.js'
import {HR, CR, BR, handleAt, segAnchor, segMidVisible} from '../Lane.js'
import {CurveEdit} from './curveEdit.js'
import {freeform} from '../../pointer.js'

export class CurveUI extends ClipUI {
  static kind   = 'curve'
  static editor = 'CurveEditor'
  static save   = 'Curve'
  static Edit   = CurveEdit
  static inset  = true

  // The stack's snap and value grid.  Each clip's geometry, which is where a
  // curve's hit tests are asked, is every kind's (see LaneStack.itemHost).
  static editHost(stack) {
    return {
      get snap()     {return stack.snap},
      get gridDiv()  {return stack.gridDiv},
      get gridBase() {return stack.gridBase},
    }
  }

  // Its own t across, its value up, through the lane -- which is also where
  // the snap is, the song's on a lane and the grid's in a panel
  static mapOf(L) {
    const r = L.rect
    return {xOf: t => L.xOf(t), tOf: x => L.rawT(x), yOf: v => L.yOf(v),
      cOf: y => L.vOf(y), ch: 0,
      snapT: (t, e, round) => e && freeform(e) ? t : L.snapT(t, round),
      top: r.y, bottom: r.y + r.h, left: r.x, right: r.x + r.w}
  }

  static drawn(edit, i) {return edit.drawn(i)}

  // Over 0..1 of its loop, as every view of a clip draws and edits one; it
  // keeps them in bars (see engine/kinds/CurveKind.shape)
  static view(clip) {return clip.points ? {points: CurveKind.shape(clip)} : {}}

  static stored(clip, items) {return CurveKind.unshape(clip, items)}

  // Flat at zero, as far as it reached, its loop where it was
  static clear(clip) {
    const bars = CurveKind.extent(clip) || clip.len || 1
    return {...clip, points: [{t: 0, v: 0}, {t: bars, v: 0}]}
  }

  // ...and as a curve file has it (see CurveKind.file)
  static saveData(clip) {return CurveKind.file(clip)}

  // As 0..1 of its loop, which the editor places on its own axis (see
  // CurveEditor.heads)
  static headOf(clip, phase) {return phase}

  static body(ctx, args) {
    ClipUI.body(ctx, args)
    const {lane, rect, hue, bipolar, buf} = args
    const top = new Float64Array(buf.length), bot = new Float64Array(buf.length)

    lane.envelope(top, bot)
    paintCurve(ctx, lane, rect, lane.samples(buf), hue, bipolar, top, bot)
  }

  static handles(ctx, {lane, hue, picked}) {
    paintBends(ctx, lane, hue)
    paintPoints(ctx, lane, hue, picked)
    paintHandles(ctx, lane, hue)
  }

  static async read(uri) {
    const json = await registry.json(uri)

    // The polyline, or the one its DOCUMENT derives where the file carries only
    // that -- a curve authored as an expression is still a curve to put on a
    // lane (see engine/mediaSave.SAVABLE.Curve)
    const points = json?.points?.length ? json.points
      : json?.frames?.length ? docPoints(json) : null

    return points ? {points, bars: 0 < json.bars ? json.bars : 1} : null
  }
}

// The shape: one sample per pixel, shared by the fill and the stroke.
//
// These were two loops, each calling tOf() and yOf() per pixel -- and each of
// THOSE built a fresh rect object.  Four allocations and two curve samples a
// pixel, per lane, on every frame of a drag: dragging the horizontal scroll bar
// redraws every lane, so a stack of them was producing garbage by the megabyte
// and stuttering on the collections.
// `ys` is the curve at each column and `top`/`bot` the most and least of it
// over what the column covers (see Lane.envelope).  The line goes
// through `ys`; a column holding more of the curve than the line crosses there
// gets a bar from one extreme to the other -- so a shape repeated faster than
// the pixels can follow is drawn as the range it sweeps, not sampled into
// slower copies of itself.
export function paintCurve(ctx, lane, rect, ys, hue, bipolar, top, bot) {
  const n = ys.length - 1

  // Filled area between the curve and zero (bottom, or centre if bipolar), out
  // to whichever extreme of a column is further from it
  const yBase = lane.yOf(bipolar ? 0.5 : 0)
  const far   = px => !top ? ys[px]
    : Math.abs(bot[px] - yBase) < Math.abs(top[px] - yBase) ? top[px] : bot[px]

  ctx.beginPath()
  ctx.moveTo(rect.x, yBase)
  for (let px = 0; px <= n; px++) ctx.lineTo(rect.x + px, far(px))
  ctx.lineTo(rect.x + rect.w, yBase)
  ctx.closePath()
  ctx.fillStyle = T.fill(hue)
  ctx.fill()

  ctx.strokeStyle = T.line(hue)
  ctx.lineWidth   = 1.5
  ctx.lineJoin    = 'round'
  ctx.beginPath()
  ctx.moveTo(rect.x, ys[0])
  for (let px = 1; px <= n; px++) ctx.lineTo(rect.x + px, ys[px])

  // What the line crosses at a column runs half way to either neighbour
  for (let px = 0; top && px <= n; px++) {
    const l = (ys[Math.max(0, px - 1)] + ys[px]) / 2
    const r = (ys[Math.min(n, px + 1)] + ys[px]) / 2

    if (Math.min(l, r, ys[px]) - 1 <= top[px] &&
      bot[px] <= Math.max(l, r, ys[px]) + 1) continue

    ctx.moveTo(rect.x + px, top[px])
    ctx.lineTo(rect.x + px, bot[px])
  }

  ctx.stroke()
}


// Curvature handles, in the family's accent: they sit ON the curve, so they have
// to be the one thing there that is not its color.  Outlined and lit as a
// point is (see paintPoints).
export function paintBends(ctx, lane, hue) {
  const pts = lane.points

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    // Only what PLAYS: a point outside the loop window is part of the curve and
    // not part of what this clip does (see Lane.inLoop)
    if (!segMidVisible(a, b) || !lane.inLoop(a.t)) continue

    const tm = segAnchor(a, b)
    paintDot(ctx, lane.xOf(tm), lane.yOf(sampleCurve(pts, tm)), CR, T.bend(hue),
      hue, i === lane.hotBend)
  }
}


// One dot that can be taken hold of: filled, outlined in the line's color, and
// black -- not bigger, not ringed -- where the pointer is on it or it is
// selected (Joseph, 2026-09-29).  A curve's points and bends, and an
// envelope's handles.
export function paintDot(ctx, x, y, r, fill, hue, on) {
  ctx.fillStyle   = on ? T.dotOn : fill
  ctx.strokeStyle = T.line(hue)
  ctx.lineWidth   = 1
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.fill()
  ctx.stroke()
}


// Points, the grouped ones ringed and the one under the pointer lit
// As dots, lit where the pointer is on one or it is selected (see paintDot)
export function paintPoints(ctx, lane, hue, picked) {
  const pts = lane.points

  for (let i = 0; i < pts.length; i++) {
    if (!lane.inLoop(pts[i].t)) continue

    paintDot(ctx, lane.xOf(pts[i].t), lane.yOf(pts[i].v), HR, T.point(hue), hue,
      i === lane.hotPoint || i === lane.selected || picked?.has(i))
  }
}


// ...and the selected point's Bezier handles, which are its alone: drawn for
// every point they would be a thicket, and only one is being edited.
//
// The mark says what the pair DOES: filled mirrors, hollow stays in line, square
// is independent.  Returns the mode, which is the one thing the readout says that
// nothing else here knows.
export function paintHandles(ctx, lane, hue) {
  const sel  = lane.bezier ? lane.points[lane.selected] : null
  const mode = sel && handleMode(sel)
  if (!mode || !lane.inLoop(sel.t)) return null

  const px = lane.xOf(sel.t), py = lane.yOf(sel.v)
  ctx.strokeStyle = ctx.fillStyle = T.handle(hue)
  ctx.lineWidth   = 1

  for (const side of ['out', 'in']) {
    const at = handleAt(sel, side)
    if (!at) continue

    const hx = lane.xOf(at.t), hy = lane.yOf(at.v)
    ctx.beginPath()
    ctx.moveTo(px, py)
    ctx.lineTo(hx, hy)
    ctx.stroke()

    ctx.beginPath()
    if (mode == 'corner') ctx.rect(hx - BR, hy - BR, BR * 2, BR * 2)
    else ctx.arc(hx, hy, BR, 0, 7)

    if (mode == 'smooth') ctx.stroke()
    else ctx.fill()
  }

  return mode
}
