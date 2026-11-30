// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import T from '../theme.js'
import {paintBox} from '../Canvas.js'

// How the Lanes stack's own chrome is drawn: the label column, group bands,
// the add button, a clip's frame and header, the gaps between clips, the
// line between rows.


// A CLIP's own chrome: the frame that says where it starts and stops, the name
// strip along its top, and a dashed line at every repeat boundary inside it.
//
// The frame is what makes a lane of clips readable at all -- the plot runs edge
// to edge and a gap looks exactly like a flat stretch of curve without it (see
// paintGaps, which is the other half of the same answer).
//
// The dashes are where the shape starts over.  They are drawn from the LANE's
// own repetitions rather than from a count, so a clip trimmed off its content
// origin still shows them where the curve actually restarts (see
// Lane.reps).
// The header sits in the ROW GAP, above the plot: over the plot it would share
// its pixels with the points, and a grip that has to be aimed between points is
// not a grip (Joseph, 2026-09-19).
export const CLIP_BAR = 11        // what a header wants, in px

// A lane's cell in the gutter beside the stack: the box that folds it and its
// name, wrapped to as many lines as the row has room for.  Drawn with the rows
// and from the same scroll, so the two cannot come apart -- they were HTML
// beside the canvas, which the browser scrolled a frame or more ahead of it
// (Joseph, 2026-09-24).  A lane in a group is indented by `indent`.
export const FOLD_W = 16          // the fold box's share of the cell, in px

// A lane's COLOR, where it has one: '#rrggbb' mixed `a` of the way up from the
// dark it is drawn over, so a pale one and a deep one both read as a tint and
// not as a light switched on -- and the ink that reads on top of that.
// '#rgb' is the same color: read as two digits it was NaN, and every tint
// mixed from a plot written that way went with it (Joseph, 2026-10-01).
const rgbOf = hex => {
  if (hex.length == 4) hex = hex.replace(/[0-9a-f]/gi, d => d + d)
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
}
const BASE   = rgbOf(T.plot)
const tintOf = (hex, a) =>
  rgbOf(hex).map((c, i) => Math.round(BASE[i] + (c - BASE[i]) * a))
const css    = ([r, g, b]) => `rgb(${r}, ${g}, ${b})`
const inkOn  = ([r, g, b]) => 140 < 0.299 * r + 0.587 * g + 0.114 * b
  ? T.inkDark : T.inkLight

export function paintLabel(ctx, full, {text, hint, on, drop, off, hot, color,
  folded, indent = 0, group, last}) {
  const tint = color && tintOf(color, on ? T.labelTintOn : T.labelTint)

  // A lane in a group is its whole cell indented, flush with the group's band
  // on the right, and sits on the group's header, which runs down the indent
  // to its last lane (Joseph, 2026-09-29)
  const cell = {x: full.x + indent, y: full.y, w: full.w - indent, h: full.h}
  if (indent) paintBox(ctx, {...full, w: indent},
    fillOf(groupTint(group), group?.on), T.labelEdge, last ? 'lb' : 'l')

  labelCell(ctx, cell, tint, on, last)
  if (off) ctx.globalAlpha = 0.4

  // The name, or what the lane drives where it has none -- drawn alike, since
  // either is what the lane is called
  const name = text || hint || ''
  const fold = tint ? inkOn(tint) : hot ? T.foldHot : T.fold
  const ink  = tint ? inkOn(tint) : T.labelInk

  // Folded, the row is its clips' headers, which shrink with the lane: one
  // line down its middle, in what font it has room for
  if (folded) paintLine(ctx, cell, true, name, lineFont(cell.h), fold, ink)
  else {
    paintFold(ctx, cell.x + 4, cell.y + 5, false, fold)

    // ...a line at a time
    const n = Math.max(1, Math.floor((cell.h - 8) / LINE_H))

    ctx.font         = '11px sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillStyle    = ink
    wrapText(ctx, name, cell.w - FOLD_W - 4, n).forEach((line, k) =>
      ctx.fillText(line, cell.x + FOLD_W, cell.y + 5 + LINE_H * k))
  }

  endCell(ctx, cell, drop)
}


// A stack of lanes in little: a row per lane, a line per clip where it sits,
// in its lane's color -- `rows` of {color, spans: [{x0, x1, off}]} in px.  A
// shape per clip would be a few pixels of squiggle; what says what the stack
// IS is the arrangement.  The library's picture of a Lanes, and a group's band
// (see components/MediaPreview, ui/lanes/LaneStack).
export function paintStrips(ctx, rect, rows) {
  const rh = rect.h / Math.max(1, rows.length)
  const lw = Math.max(1, Math.min(4, Math.round(rh / 3)))

  rows.forEach(({color, spans}, i) => {
    const y = Math.round(rect.y + i * rh + (rh - lw) / 2)
    ctx.fillStyle = color ?? T.strip

    for (const s of spans) {
      ctx.globalAlpha = s.off ? 0.35 : 1
      ctx.fillRect(s.x0, y, Math.max(1, s.x1 - s.x0 - 1), lw)
    }
  })

  ctx.globalAlpha = 1
}


// ...and a GROUP's, in the band over its first lane: its fold box and its
// name, in its color
export function paintGroup(ctx, cell, {text, on, drop, off, hot, color,
  folded, last}) {
  const tint = groupTint({color, on})

  labelCell(ctx, cell, tint, on, last)
  if (off) ctx.globalAlpha = 0.4

  const ink = tint ? inkOn(tint) : hot ? T.foldHot : T.groupInk
  paintLine(ctx, cell, folded, text || 'Group', 'bold 11px sans-serif',
    ink, ink)

  endCell(ctx, cell, drop)
}


// A group's color as its header is tinted with, and as its lanes sit on it
const groupTint = g =>
  g?.color && tintOf(g.color, g.on ? T.labelTintOn : T.groupTint)


// A cell's background and its border -- one plain one, where a dark top and a
// lighter right read as a bevel (see Canvas.paintBox) -- clipped to it until
// endCell.  The `last` cell in the column closes it along its bottom.
function labelCell(ctx, cell, tint, on, last) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(cell.x, cell.y, cell.w, cell.h)
  ctx.clip()

  // Its top and sides: the cell below it draws the line under it, so two
  // stacked cells have one between them and not two
  paintBox(ctx, cell, fillOf(tint, on), T.labelEdge, last ? 'trbl' : 'trl')
}


const fillOf = (tint, on) => tint ? css(tint) : on ? T.labelOn : T.label


// A cell that is one line: its fold box and `text` down its middle
function paintLine(ctx, cell, folded, text, font, fold, ink) {
  paintFold(ctx, cell.x + 4, cell.y + (cell.h - 9) / 2, folded, fold)

  ctx.font         = font
  ctx.textBaseline = 'middle'
  ctx.fillStyle    = ink
  ctx.fillText(wrapText(ctx, text, cell.w - FOLD_W - 4, 1)[0] ?? '',
    cell.x + FOLD_W, cell.y + cell.h / 2 + 1)
}


function endCell(ctx, cell, drop) {
  ctx.globalAlpha = 1
  if (drop) paintBox(ctx, cell, null, T.drop)
  ctx.restore()
}


// The label column's own buttons: under the last label, one that adds a lane;
// in the corner above them all, one that folds every lane and group and one
// that opens them, each in a rounded box (Joseph, 2026-09-30).  Where each is
// comes from here for drawing it and for what a press is on (see
// ui/lanes/LaneStack.gutterAt); `hot` is the part under the pointer.
export const ADD_H = 18           // the add button's row, under the last label
const BTN     = 17                // the add button's square, in px...
const SIGN    = 9                 // ...and the + in it
const ALL_BTN  = 15               // the corner's pair, a bit smaller...
const ALL_SIGN = 7
const BTN_GAP  = 6                // ...and between them

// The add button's square, centred in its row
export function addBox(cell) {
  return {part: 'add', x: Math.round(cell.x + (cell.w - BTN) / 2),
    y: Math.round(cell.y + (cell.h - BTN) / 2), w: BTN, h: BTN}
}

// ...and the corner's pair, - and +, centred in the corner
export function allBoxes(cell) {
  const s = ALL_BTN
  const x = Math.round(cell.x + (cell.w - 2 * s - BTN_GAP) / 2)
  const y = Math.round(cell.y + (cell.h - s) / 2)

  return [{part: 'foldAll', x, y, w: s, h: s},
    {part: 'openAll', x: x + s + BTN_GAP, y, w: s, h: s}]
}


export function paintAdd(ctx, cell, hot, off) {
  const r = addBox(cell)

  if (off) ctx.globalAlpha = 0.4
  paintSign(ctx, r, SIGN, true, hot && !off ? T.foldHot : T.fold)
  ctx.globalAlpha = 1
}


export function paintAllFolds(ctx, cell, hot) {
  for (const r of allBoxes(cell)) {
    const ink = hot == r.part ? T.foldHot : T.fold

    ctx.strokeStyle = ink
    ctx.lineWidth   = 1
    ctx.beginPath()
    ctx.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 3)
    ctx.stroke()
    paintSign(ctx, r, ALL_SIGN, r.part == 'openAll', ink)
  }
}


// A + or a - `n` px across, in the middle of the square `r`: both odd, so the
// sign has a middle pixel and lands on whole ones
function paintSign(ctx, r, n, plus, ink) {
  const x = r.x + (r.w - n) / 2, y = r.y + (r.h - n) / 2
  const m = (n - 1) / 2

  ctx.fillStyle = ink
  ctx.fillRect(x, y + m, n, 1)
  if (plus) ctx.fillRect(x + m, y, 1, n)
}


// - open, + folded, in the 9px square at `x, y` -- with no box round it
// (Joseph, 2026-09-29)
function paintFold(ctx, x, y, folded, ink) {
  x = Math.round(x)
  y = Math.round(y)

  ctx.fillStyle = ink
  ctx.fillRect(x + 2, y + 4, 5, 1)
  if (folded) ctx.fillRect(x + 4, y + 2, 1, 5)
}


const LINE_H = 13

// The font a line `h` px tall has room for: 11px down to 8
const lineFont = h =>
  `${Math.max(8, Math.min(11, Math.floor(h) - 2))}px sans-serif`


// `text` broken at spaces into at most `n` lines `w` px wide, the last one cut
// short where the rest does not fit
function wrapText(ctx, text, w, n) {
  const out = []
  let line  = ''

  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (!line || ctx.measureText(next).width <= w) line = next
    else {
      out.push(line)
      line = word
    }
  }

  if (line) out.push(line)
  if (n < out.length) out.splice(n - 1, Infinity, out.slice(n - 1).join(' '))

  return out.map(l => fitText(ctx, l, w))
}


// ...one line held to `w`, cut with an ellipsis where it is longer
function fitText(ctx, s, w) {
  if (ctx.measureText(s).width <= w) return s
  while (s && w < ctx.measureText(s + '…').width) s = s.slice(0, -1)
  return s + '…'
}


// A clip's header fill alone: what `paintClip` puts under the name, and what is
// laid back down under a clip over it so the two combine (see LaneStack).
// `over` are the stretches [x0, x1, n] where it lies over n other headers,
// sorted.  There the colors mix -- a colored header is opaque, so it goes down
// at `clipStack` -- and a wash lightens it once for every layer under it: the
// clips on one lane share a color, and mixed with itself a color says nothing
// (Joseph, 2026-10-01).
export function paintClipHead(ctx, bar, {on, color, over = []} = {}) {
  const tint = color && tintOf(color, on ? T.clipTintOn : T.clipTint)
  const fill = tint ? css(tint) : on ? T.clipHeadOn : T.clipHead

  let x = bar.x
  for (const [a, b, n] of [...over, [bar.x + bar.w, bar.x + bar.w, 0]]) {
    if (x < a) paintBox(ctx, {...bar, x, w: a - x}, fill)
    if (!n) break

    const seg = {...bar, x: a, w: b - a}
    ctx.globalAlpha = tint ? T.clipStack : 1
    paintBox(ctx, seg, fill)
    ctx.globalAlpha = 1
    for (let k = 0; k < n; k++) paintBox(ctx, seg, T.clipWash)
    x = b
  }
}


export function paintClip(ctx, lane, rect, head, {name, on, color, over,
  sides} = {}) {
  const bar  = head ?? {x: rect.x, y: rect.y, w: rect.w, h: 0}
  const tint = color && tintOf(color, on ? T.clipTintOn : T.clipTint)

  // Wherever the shape comes round INSIDE the clip -- the loop's own wrap and
  // the curve's, whichever of them is a jump (see Lane.bounds).  The
  // edges are the frame's, which is why nothing is drawn at either end.
  const bounds = lane?.bounds(6) ?? []     // none for a clip that is not placed

  // The frame reaches a pixel past the clip's end, so a clip starting where
  // this one stops draws its left edge on this one's right: one line between
  // the two and not two (Joseph, 2026-09-29)
  const box = {x: rect.x, y: bar.y, w: rect.w + 1, h: rect.y + rect.h - bar.y}

  ctx.save()
  ctx.beginPath()
  ctx.rect(box.x, box.y, box.w, box.h)
  ctx.clip()

  // The header first, and the boundaries below it: over the header a line
  // crosses the name (Joseph, 2026-09-29).
  // On the pixel grid the frame round it is on
  paintClipHead(ctx, bar, {on, color, over})

  if (name && 24 < bar.w && 6 < bar.h) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(bar.x + 2, bar.y, bar.w - 4, bar.h)
    ctx.clip()
    ctx.fillStyle    = tint ? inkOn(tint) : T.clipName
    ctx.font         = '9px sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(name, bar.x + 3, bar.y + bar.h / 2 + 0.5)
    ctx.restore()
  }

  ctx.beginPath()
  for (const u of bounds) {
    const x = Math.round(lane.xOf(u)) + 0.5
    ctx.moveTo(x, rect.y)
    ctx.lineTo(x, rect.y + rect.h)
  }

  // Dark under, white dashes over -- so the gaps in the dash are a colour of
  // their own rather than whatever is behind them.  A 28% white dash over a lit
  // phosphor line is the same colour as the line, so the boundary disappeared
  // exactly where the curve crossed it, which is where it is worth reading.
  ctx.lineWidth   = 1
  ctx.strokeStyle = T.repeat
  ctx.setLineDash([])
  ctx.stroke()

  ctx.strokeStyle = T.repeatDash
  ctx.setLineDash([3, 3])
  ctx.stroke()
  ctx.setLineDash([])

  // The frame round the whole of it: header and body (Joseph, 2026-09-29),
  // in a selected note's color where the clip is selected (Joseph, 2026-10-01)
  // -- `sides` where one is the edge a selected neighbour draws
  paintBox(ctx, box, null, on ? T.clipFrameOn : T.clipFrame, sides)

  ctx.restore()
}


// What a lane is putting out where no clip is: the value the one before it left
// behind, drawn as the flat line it IS rather than left as empty plot.  Dimmer
// than curve, because it is not something that can be edited out there -- it is
// what the lane holds until the next clip starts.
export function paintGaps(ctx, lane, row, gaps) {
  if (!gaps?.length) return

  ctx.save()
  ctx.strokeStyle = T.gap
  ctx.lineWidth   = 1
  ctx.setLineDash([2, 2])
  ctx.beginPath()

  for (const g of gaps) {
    const y = Math.round(lane.yOf(g.v)) + 0.5
    ctx.moveTo(g.x0, y)
    ctx.lineTo(g.x1, y)
  }

  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
}


// The one line between two rows.  The rows are contiguous and the same colour --
// which is what makes a stack read as one picture rather than a column of boxes
// -- so without this there is nothing at all to say where one lane ends and the
// next begins.  It used to be a CSS border on the element each lane had.
export function paintRowEdge(ctx, row) {
  const y = Math.round(row.y) + 0.5

  ctx.strokeStyle = T.rowEdge
  ctx.lineWidth   = 1
  ctx.beginPath()
  ctx.moveTo(row.x, y)
  ctx.lineTo(row.x + row.w, y)
  ctx.stroke()
}
