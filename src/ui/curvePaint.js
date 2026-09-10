import {sampleCurve, handleMode} from '../algo/CurveShape.js'
import {voicePen, soloColor, accent, hotColor} from './voiceColor.js'
import {HR, CR, BR, HOT, handleAt, segAnchor, segMidVisible} from './curveLane.js'

// How a lane is DRAWN, and nothing else: every function here takes a context, a
// rect and a lane, and paints one layer of the picture.
//
// Split that way because a stack of lanes is ONE picture, not a row of them.  The
// grid, the loop region, the cursor and the play head run the full height of the
// canvas and are drawn once; only the shape itself, its points and its axis
// labels are per lane.  Drawing them per lane is what cut the picture into boxes,
// clipped a band select at every lane boundary, and did the same work N times for
// one result (see ui/LaneView.vue).
//
// A caller maps its own grid positions to pixels and hands them over.  In a stack
// the vertical lines land on the same x in every lane -- that is what a shared
// time axis MEANS -- so mapping them once and drawing them N times is the whole
// saving, and a painter that mapped them itself could not have it.

export const TICKS = [0, 0.25, 0.5, 0.75, 1]   // labelled axis marks
export const SB    = 9                         // scrollbar thickness (px)
const FONT    = '10px sans-serif'
// How wide a corner readout is taken to be.  It is right-aligned text, so its
// real width is not known until it is measured -- and this is what has to be put
// BACK when the next frame writes a different one, so it is a fixed box wide
// enough for the longest of them (see paintHover).
const READOUT = 200


// The plot's own background.  Over the BOX rather than the rect: in a stack the
// space between two lanes belongs to the lanes, so the picture runs through it.
export function paintPlot(ctx, box) {
  ctx.fillStyle = '#161616'
  ctx.fillRect(box.x, box.y, box.w, box.h)
}


// The one line between two rows.  The rows are contiguous and the same colour --
// which is what makes a stack read as one picture rather than a column of boxes
// -- so without this there is nothing at all to say where one lane ends and the
// next begins.  It used to be a CSS border on the element each lane had.
export function paintEdge(ctx, row) {
  const y = Math.round(row.y) + 0.5

  ctx.strokeStyle = '#222'
  ctx.lineWidth   = 1
  ctx.beginPath()
  ctx.moveTo(row.x, y)
  ctx.lineTo(row.x + row.w, y)
  ctx.stroke()
}


// Beyond the curve's own end, where the window shows more than the curve covers.
// It has to LOOK different: the plot is drawn edge to edge through a clamped `t`,
// so out there it is a flat hold in exactly the colour and weight of real curve
// -- and a click lands on t=1 rather than adding a point.  Without this it reads
// as curve that refuses to be edited.  (An Automation lane extends itself to
// cover the song, so this is mostly a shortened song, or a lane deliberately left
// short.)
// Out to the ROW's edges and not the plot's: the pad at either end of a row is
// further past the curve still, so leaving it clear would draw a stripe of live
// lane where there is none (see curveLane.PADX).
export function paintHold(ctx, lane, box) {
  const a  = lane.axis
  const rx = box.x + box.w
  // Where the curve starts and ends on the row, or the far edge where the window
  // does not reach it at all
  const c0 = 0 < a.end   ? lane.xOf(0) : rx
  const c1 = a.start < 1 ? lane.xOf(1) : box.x

  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
  if (a.start < 0) ctx.fillRect(box.x, box.y, c0 - box.x, box.h)
  if (1 < a.end)   ctx.fillRect(c1, box.y, rx - c1, box.h)
}


// The looped region, the width of the plot -- what shows the alignment when lanes
// are stacked under one ruler
export function paintLoop(ctx, box, x0, x1) {
  ctx.fillStyle = 'rgba(255, 204, 51, 0.09)'
  ctx.fillRect(x0, box.y, x1 - x0, box.h)
}


// Grid: minor first, so the heavier lines land on top of it.  Both run the full
// BOX: the pad at either end of the row has no t in it, so no vertical line
// lands there, but it is at the same v as the rest of the lane -- a value line
// stopping short of it would draw the pad as something other than the lane.
export function paintGrid(ctx, box, xs, ys) {
  for (const major of [false, true]) {
    ctx.strokeStyle = major ? '#3a3a3a' : '#242424'
    ctx.lineWidth   = 1
    ctx.beginPath()

    for (const g of xs)
      if (!!g.major == major) {
        ctx.moveTo(g.x, box.y)
        ctx.lineTo(g.x, box.y + box.h)
      }

    for (const g of ys)
      if (!!g.major == major) {
        ctx.moveTo(box.x, g.y)
        ctx.lineTo(box.x + box.w, g.y)
      }

    ctx.stroke()
  }
}


// Zero line (mid) emphasized in bipolar mode.  The width of the box, as the
// value grid is: it is a value, and the pad is at the same one (see paintGrid).
export function paintZero(ctx, lane, box) {
  ctx.strokeStyle = '#556'
  ctx.beginPath()
  ctx.moveTo(box.x, lane.yOf(0.5))
  ctx.lineTo(box.x + box.w, lane.yOf(0.5))
  ctx.stroke()
}


// The shape: one sample per pixel, shared by the fill and the stroke.
//
// These were two loops, each calling tOf() and yOf() per pixel -- and each of
// THOSE built a fresh rect object.  Four allocations and two curve samples a
// pixel, per lane, on every frame of a drag: dragging the horizontal scroll bar
// redraws every lane, so a stack of them was producing garbage by the megabyte
// and stuttering on the collections.
export function paintCurve(ctx, lane, rect, ys, hue, bipolar) {
  const n = ys.length - 1

  // Filled area between the curve and zero (bottom, or centre if bipolar)
  const yBase = lane.yOf(bipolar ? 0.5 : 0)
  ctx.beginPath()
  ctx.moveTo(rect.x, yBase)
  for (let px = 0; px <= n; px++) ctx.lineTo(rect.x + px, ys[px])
  ctx.lineTo(rect.x + rect.w, yBase)
  ctx.closePath()
  ctx.fillStyle = soloColor(hue, 0.18)
  ctx.fill()

  ctx.strokeStyle = soloColor(hue)
  ctx.lineWidth   = 1.5
  ctx.lineJoin    = 'round'
  ctx.beginPath()
  ctx.moveTo(rect.x, ys[0])
  for (let px = 1; px <= n; px++) ctx.lineTo(rect.x + px, ys[px])
  ctx.stroke()
}


// Curvature handles, in the family's accent: they sit ON the curve, so they have
// to be the one thing there that is not its color
export function paintBends(ctx, lane, hue) {
  const pts = lane.points
  const r   = CR * lane.handles
  ctx.fillStyle = accent(hue)

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    if (!segMidVisible(a, b)) continue

    const tm = segAnchor(a, b)
    ctx.beginPath()
    ctx.arc(lane.xOf(tm), lane.yOf(sampleCurve(pts, tm)),
      i === lane.hotBend ? r + HOT : r, 0, 7)
    ctx.fill()
  }
}


// Points, the grouped ones ringed and the one under the pointer lit
export function paintPoints(ctx, lane, hue, picked) {
  const pts = lane.points

  for (let i = 0; i < pts.length; i++) {
    const px = lane.xOf(pts[i].t), py = lane.yOf(pts[i].v)
    const hot = i === lane.hotPoint
    const r   = HR * lane.handles + (hot ? HOT : 0)

    ctx.fillStyle = i === lane.selected ? '#fff'
      : hot ? hotColor(hue) : soloColor(hue)
    ctx.beginPath()
    ctx.arc(px, py, r, 0, 7)
    ctx.fill()

    if (picked?.has(i)) {
      ctx.strokeStyle = '#fff'
      ctx.lineWidth   = 1.5
      ctx.beginPath()
      ctx.arc(px, py, r + 2.5, 0, 7)
      ctx.stroke()
    }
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
  if (!mode) return null

  const px = lane.xOf(sel.t), py = lane.yOf(sel.v)
  ctx.strokeStyle = ctx.fillStyle = soloColor(hue, 1, 75)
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


// The band select, over the whole canvas and not over one lane: it selects
// whatever it covers, so it has to be drawn wherever it has got to
export function paintBand(ctx, d, hue) {
  const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1)
  const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0)

  ctx.fillStyle   = soloColor(hue, 0.08)
  ctx.strokeStyle = soloColor(hue, 0.5)
  ctx.lineWidth   = 1
  ctx.fillRect(x, y, w, h)
  ctx.strokeRect(x + 0.5, y + 0.5, w, h)
}


// Another surface's cursor, so a stack of lanes shows one line down all of them
export function paintCursor(ctx, box, x) {
  ctx.strokeStyle = '#666'
  ctx.lineWidth   = 1
  line(ctx, x, box)
}


// The TRANSPORT's head is white, the same line the ruler draws over the lanes (see
// TimeRuler.paint): a single head handed in by a host is that head, and in the
// phosphor family it read as one more curve in the lane.  Per-voice heads keep the
// family -- saying which voice is their whole job.
export function paintHead(ctx, box, x, vo, live, hue, transport = false) {
  if (transport) {
    ctx.strokeStyle = '#fff'
    ctx.lineWidth   = 1.5
    ctx.lineJoin    = 'round'
  } else voicePen(ctx, vo, live, hue)

  line(ctx, x, box)
}


function line(ctx, x, box) {
  const at = Math.round(x) + 0.5
  ctx.beginPath()
  ctx.moveTo(at, box.y)
  ctx.lineTo(at, box.y + box.h)
  ctx.stroke()
}


// The scrollbars, where there are any.  Drawn with the scene rather than per
// frame -- they move when the view does, and nothing else moves them.
export function paintBars(ctx, bars, rectOf, thumbOf) {
  for (const axis of ['h', 'v']) {
    if (!bars[axis]) continue

    const b = rectOf(axis)
    const t = thumbOf(axis)

    ctx.fillStyle = '#141414'
    ctx.fillRect(b.x, b.y, b.w, b.h)

    ctx.fillStyle = '#4a4a4a'
    if (axis == 'h')
      ctx.fillRect(b.x + t.at * b.w + 1, b.y + 2, t.len * b.w - 2, b.h - 4)
    else
      ctx.fillRect(b.x + 2, b.y + t.at * b.h + 1, b.w - 4, t.len * b.h - 2)
  }
}


// Axis tick labels, each only where there is a margin to put it in: a lane in a
// stack has neither, and the host labels the shared axis once.  Zoomed, the ones
// outside the window go with it.
//
// `fmt` turns a window value -- 0..1 up the lane -- into what to write there.
// A curve is drawn over 0..1 whatever it drives, so the axis is the one place
// that knows what those numbers MEAN, and its caller is the one that knows what
// the curve is wired to (see LaneView.valueText).
export function paintLabels(ctx, lane, rect, margins, fmt) {
  ctx.font      = FONT
  ctx.fillStyle = '#888'

  if (20 < margins.l) {
    ctx.textAlign = 'right'
    for (const v of TICKS) {
      const y = lane.yOf(v)
      if (y < rect.y - 1 || rect.y + rect.h + 1 < y) continue
      ctx.fillText(fmt(v), rect.x - 4, y + 3)
    }
  }

  if (margins.b < 14) return false

  ctx.textAlign = 'center'
  for (const t of TICKS) {
    const x = lane.xOf(t)
    if (rect.x - 1 <= x && x <= rect.x + rect.w + 1)
      ctx.fillText(t.toFixed(2), x, rect.y + rect.h + 12)
  }

  return true
}


// The time scale, bottom left.  Part of the picture: it changes when the host
// says so and never on its own.
export function paintScale(ctx, h, text) {
  if (!text) return

  ctx.font       = FONT
  ctx.fillStyle  = '#aaa'
  ctx.textAlign  = 'left'
  ctx.fillText(text, 2, h - 4)
  ctx.textAlign  = 'left'
}


// ...and what the pointer is over, bottom right.  An OVERLAY, unlike the scale:
// it changes on every pointer move, and rebuilding the picture that often to
// write two numbers in the corner is the whole thing this split exists to stop.
//
// Returns the box it wrote in, so the next frame can put the picture back under
// it (see ui/LaneView.paint).
export function paintHover(ctx, w, h, text) {
  const box = {x: Math.max(0, w - READOUT), y: h - 15, w: READOUT, h: 15}
  if (!text) return box

  ctx.font      = FONT
  ctx.fillStyle = '#888'
  ctx.textAlign = 'right'
  ctx.fillText(text, w - 2, h - 4)
  ctx.textAlign = 'left'

  return box
}
