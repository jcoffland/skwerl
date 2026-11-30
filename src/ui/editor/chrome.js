// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {voicePen} from '../voiceColor.js'
import T from '../theme.js'
import {paintVLine} from '../Canvas.js'
import {tickStep}   from '../../engine/transport.js'

// How a lane is DRAWN, and nothing else: every function here takes a context, a
// rect and a lane, and paints one layer of the picture.
//
// Split that way because a stack of lanes is ONE picture, not a row of them.  The
// grid, the loop region, the cursor and the play head run the full height of the
// canvas and are drawn once; only the shape itself, its points and its axis
// labels are per lane.  Drawing them per lane is what cut the picture into boxes,
// clipped a band select at every lane boundary, and did the same work N times for
// one result (see ui/lanes/LaneStack.vue).
//
// A caller maps its own grid positions to pixels and hands them over.  In a stack
// the vertical lines land on the same x in every lane -- that is what a shared
// time axis MEANS -- so mapping them once and drawing them N times is the whole
// saving, and a painter that mapped them itself could not have it.


export const TICKS = [0, 0.25, 0.5, 0.75, 1]   // labelled axis marks


// Labelled marks across a VISIBLE range: 1, 2 or 5 times a power of ten, the
// largest step that still keeps them `minPx` apart.  The value axis used to
// draw the fixed fifths above, which are fractions of the whole shape -- so
// zooming in dropped them one at a time until an axis had none left, and what
// survived was spread by the shape's length rather than by the zoom (Joseph,
// 2026-09-20).
export function axisTicks(lo, hi, px, minPx = 26) {
  const range = hi - lo
  if (!(0 < range) || !(0 < px)) return []

  const want = range / Math.max(1, Math.floor(px / minPx))
  const mag  = Math.pow(10, Math.floor(Math.log10(want)))
  const mul  = want / mag
  const step = (mul <= 1 ? 1 : mul <= 2 ? 2 : mul <= 5 ? 5 : 10) * mag

  const out = []
  // Rounded as it goes: stepping by 0.1 eight times lands on 0.7999999999 and
  // the label reads that way at any precision the formatter asks for
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + 1e-9; i++)
    out.push(+(i * step).toFixed(10))

  return out
}
const FONT    = '10px sans-serif'
const GRIDMIN = 5                  // px between grid lines worth drawing
// How wide a corner readout is taken to be.  It is right-aligned text, so its
// real width is not known until it is measured -- and this is what has to be put
// BACK when the next frame writes a different one, so it is a fixed box wide
// enough for the longest of them (see paintHover).
const READOUT = 200


// The plot's own background.  Over the BOX rather than the rect: in a stack the
// space between two lanes belongs to the lanes, so the picture runs through it.
export function paintPlot(ctx, box) {
  ctx.fillStyle = T.plot
  ctx.fillRect(box.x, box.y, box.w, box.h)
}


// What a lane or a clip switched off is washed with: still there to read,
// plainly not playing (see ui/lanes/LaneStack, ui/kinds/curve/CurveFace)
export const OFF = T.off

// Region markers: a vertical line with a triangle at the top, the way the wave
// editor marks a sample's start and end.  A START points right and an END
// points left, so a pair reads as the bracket it is, and each carries its own
// colour -- what a marker MEANS is not guessable from a line (Joseph,
// 2026-09-19).
// The flags live in a GUTTER above the plot, not over it: over the curve they
// sit exactly where a point near the top of the shape does, and the two fight
// for every press (Joseph, 2026-09-19).  A host that wants markers leaves
// `MARK_H` of top margin for them (see ui/kinds/curve/CurveEditor.margins).
export const MARK_H = 14          // the gutter, and the flag's grab height

export function paintMarkers(ctx, lane, rect, marks) {
  if (!marks?.length) return

  const top = rect.y - MARK_H

  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x - 10, top, rect.w + 20, rect.h + MARK_H)
  ctx.clip()

  for (const m of marks) {
    const at = lane.xOf(m.at)
    if (at < rect.x - 10 || rect.x + rect.w + 10 < at) continue

    // The LINE is snapped to a half pixel, which is what makes a 1px stroke
    // land on one pixel rather than smeared across two.  The FLAG is not: it is
    // a filled diagonal, and forcing its apex onto that same grid is what made
    // its edge climb in steps (Joseph, 2026-09-19).
    const x = Math.round(at) + 0.5
    const w = m.side == 'l' ? MARK_H * 0.8 : -MARK_H * 0.8

    ctx.strokeStyle = m.color
    ctx.fillStyle   = m.color
    ctx.lineWidth   = m.on ? 2 : 1

    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, rect.y + rect.h)
    ctx.stroke()

    // The flag, in the gutter, pointing INTO what it bounds
    ctx.beginPath()
    ctx.moveTo(at, top)
    ctx.lineTo(at + w, top)
    ctx.lineTo(at, top + MARK_H)
    ctx.closePath()
    ctx.fill()
  }

  ctx.restore()
}


// Beyond the curve's own end, where the window shows more than the curve covers.
// It has to LOOK different: the plot is drawn edge to edge through a clamped `t`,
// so out there it is a flat hold in exactly the colour and weight of real curve
// -- and a click lands on t=1 rather than adding a point.  Without this it reads
// as curve that refuses to be edited.  (A lane of clips never gets this: what
// it puts out past a clip is the gaps' answer -- see ui/lanes/LaneStack.renderScene.)
// Out to the ROW's edges and not the plot's: the pad at either end of a row is
// further past the curve still, so leaving it clear would draw a stripe of live
// lane where there is none (see rows.PADX).
export function paintHold(ctx, lane, box) {
  const a  = lane.axis
  const rx = box.x + box.w
  // Where the curve starts and ends on the row, or the far edge where the window
  // does not reach it at all
  const c0 = 0 < a.end   ? lane.xOf(0) : rx
  const c1 = a.start < 1 ? lane.xOf(1) : box.x

  ctx.fillStyle = T.hold
  if (a.start < 0) ctx.fillRect(box.x, box.y, c0 - box.x, box.h)
  if (1 < a.end)   ctx.fillRect(c1, box.y, rx - c1, box.h)
}


// The looped region, the width of the plot -- what shows the alignment when lanes
// are stacked under one ruler
export function paintLoopTint(ctx, box, x0, x1) {
  ctx.fillStyle = T.loop
  ctx.fillRect(x0, box.y, x1 - x0, box.h)
}


// Grid: minor first, so the heavier lines land on top of it.  Both run the full
// BOX: the pad at either end of the row has no t in it, so no vertical line
// lands there, but it is at the same v as the rest of the lane -- a value line
// stopping short of it would draw the pad as something other than the lane.
// The vertical ones on the pixel the ruler's are (see Canvas.paintVLine): a
// stroke at the raw x lit floor(x) where the ruler lit round(x), one px apart on
// every other line (Joseph, 2026-10-07).
export function paintGrid(ctx, box, xs, ys) {
  for (const major of [false, true]) {
    const color = major ? T.gridMajor : T.grid

    for (const g of xs)
      if (!!g.major == major) paintVLine(ctx, g.x, box.y, box.y + box.h, color)

    ctx.strokeStyle = color
    ctx.lineWidth   = 1
    ctx.beginPath()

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
  ctx.strokeStyle = T.zero
  ctx.beginPath()
  ctx.moveTo(box.x, lane.yOf(0.5))
  ctx.lineTo(box.x + box.w, lane.yOf(0.5))
  ctx.stroke()
}


// The band select, over the whole canvas and not over one lane: it selects
// whatever it covers, so it has to be drawn wherever it has got to
export function paintBand(ctx, d, hue) {
  const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1)
  const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0)

  ctx.fillStyle   = T.band(hue)
  ctx.strokeStyle = T.bandEdge(hue)
  ctx.lineWidth   = 1
  ctx.fillRect(x, y, w, h)
  ctx.strokeRect(x + 0.5, y + 0.5, w, h)
}


// Another surface's cursor, so a stack of lanes shows one line down all of them
export function paintCursor(ctx, box, x) {
  ctx.strokeStyle = T.cursor
  ctx.lineWidth   = 1
  line(ctx, x, box)
}


// The TRANSPORT's head is white, the same line the ruler carries on up through
// the timeline (see ui/editor/timeline.js): a single head handed in by a host is that
// head, and in the phosphor family it read as one more curve in the lane.
// Per-voice heads keep the family -- saying which voice is their whole job.
// The transport's hands back where it landed across, its middle.
export function paintHead(ctx, box, x, vo, live, hue, transport = false) {
  if (transport) return paintVLine(ctx, x, box.y, box.y + box.h, T.head)

  voicePen(ctx, vo, live, hue)
  line(ctx, x, box)
}


function line(ctx, x, box) {
  const at = Math.round(x) + 0.5
  ctx.beginPath()
  ctx.moveTo(at, box.y)
  ctx.lineTo(at, box.y + box.h)
  ctx.stroke()
}


// Axis tick labels, each only where there is a margin to put it in: a lane in a
// stack has neither, and the host labels the shared axis once.  Zoomed, the ones
// outside the window go with it.
//
// `fmt` turns a window value -- 0..1 up the lane -- into what to write there.
// A curve is drawn over 0..1 whatever it drives, so the axis is the one place
// that knows what those numbers MEAN, and its caller is the one that knows what
// the curve is wired to (see ui/kinds/curve/CurveCanvas.valueText).
// `timeFmt` is what the T axis reads in, where 0..1 is not what it means: a
// clip's shape runs over a number of BARS and saying 0.25 about it tells the
// reader nothing they can act on (Joseph, 2026-09-19).  Absent, it is the
// fraction it always was.
// `gut` is the room reserved under the plot for a scrollbar, which the time
// labels have to clear -- they are drawn below the plot and the bar is between
// (see ui/kinds/curve/CurveCanvas.plot).
// `timeTs` is where the time labels go, in the lane's own t.  The caller picks
// them so they land on the grid lines it drew heavy; absent, they are the fixed
// fifths of the whole shape, which is all a view with no grid of its own can
// say (see ui/kinds/curve/CurveCanvas.gridTs).
export function paintLabels(ctx, lane, rect, margins, fmt, timeFmt, gut = 0,
  timeTs = null) {
  ctx.font      = FONT
  ctx.fillStyle = T.axisText

  // Over what the view actually SHOWS, so a zoom subdivides rather than losing
  // the marks one by one (see axisTicks)
  if (20 < margins.l) {
    ctx.textAlign = 'right'
    let was = null

    for (const v of axisTicks(lane.view.v0, lane.view.v1, rect.h)) {
      const y = lane.yOf(v)
      if (y < rect.y - 1 || rect.y + rect.h + 1 < y) continue

      // The formatter decides how fine the axis can READ, whatever step it is
      // marked at: a zoom past two decimals would otherwise label three marks
      // running 0.50 (see CurveCanvas.valueText, and `fmt` is the host's units)
      const text = fmt(v)
      if (text == was) continue

      ctx.fillText(text, rect.x - 4, y + 3)
      was = text
    }
  }

  if (margins.b < 14) return false

  ctx.textAlign = 'center'
  let last = null

  for (const t of timeTs ?? TICKS) {
    const x = lane.xOf(t)
    if (x < rect.x - 1 || rect.x + rect.w + 1 < x) continue

    // As on the value axis: the formatter decides how fine the axis can READ,
    // and a zoom finer than that would write the same label three times
    const text = timeFmt ? timeFmt(t) : t.toFixed(2)
    if (text == last) continue

    ctx.fillText(text, x, rect.y + rect.h + gut + 12)
    last = text
  }

  return true
}


// The TIME grid of an editor that works in beats: the snap first, then the
// beats and the bars over it.  Three passes and not one loop, because a triplet
// or a dotted snap does not divide a beat -- a single step lands on 1/3 and
// never on 1, so the beat lines would simply not be drawn.
//
// The beats go only where the snap is at least as fine as one.  A half or a
// whole-note snap is COARSER, and drawing every beat over it says the grid is
// something a note cannot land on -- so there it stands in for the beat and
// takes its weight (Joseph, 2026-09-11).
//
// `g` is where it goes: `xOf` a beat's x, `start` the beat at the left edge and
// `ppb` px a beat, the lines from `x0` to `x1` and down `y0`..`y1`, the `snap`
// and a `bar`, in beats.
export function paintTimeGrid(ctx, g) {
  const fine = g.snap <= 1

  ctx.lineWidth = 1
  timeLines(ctx, g, snapStep(g), fine ? T.gridSnap : T.gridBeat)
  if (fine) timeLines(ctx, g, 1, T.gridBeat)
  timeLines(ctx, g, g.bar, T.gridBar)
}


// What the snap grid is DRAWN at: the snap itself, halved in density until
// its lines are far enough apart to read.  Zoomed out, a 1/32 grid that
// simply dropped left nothing between the beats; this leaves 1/16, then
// 1/8, and only then hands over to the beat (Joseph, 2026-09-11).
//
// Every step it passes through is still a place a note can land, the
// triplets included -- every other 1/3 is a 2/3.
function snapStep(g) {
  let step = g.snap
  // ...to the bar and no further: past that the bar pass has it covered
  while (g.ppb * step < GRIDMIN && step < g.bar) step *= 2
  return step
}


// One line every `step` beats across the grid, skipped entirely where they
// would be closer together than GRIDMIN and so read as a wash.
//
// On a half-pixel, so a 1px line lands ON one pixel instead of blurring
// across two at half the intensity it was asked for.
function timeLines(ctx, g, step, color) {
  if (step * g.ppb < GRIDMIN) return

  ctx.strokeStyle = color
  ctx.beginPath()

  for (let i = Math.floor(g.start / step); ; i++) {
    const x = g.xOf(i * step)
    if (g.x1 < x) break
    if (x < g.x0) continue

    const px = Math.round(x) + 0.5
    ctx.moveTo(px, g.y0)
    ctx.lineTo(px, g.y1)
  }

  ctx.stroke()
}


// THE ruler: the song's bars between `x0` and `x1`, from `top` to `bot` -- beat
// lines, then bar lines over them, then the numbered ones, each level only
// while it is far enough apart to read (see transport.tickStep).  `xOf` is a
// beat's x, `start`..`end` the beats in view, `bar` the beats in a bar and
// `pulses` the beats counted in one.  The song's ruler and every editor's (see
// editor/timeline.js, paintRuler): they were two painters with two looks, and a
// minutes-long sample turned the editors' into a smear of numbers.
export function paintTicks(ctx, r) {
  const pulses = r.pulses || r.bar
  const {step, bars, beats} = tickStep(r.xOf(r.bar) - r.xOf(0), pulses)
  const first = Math.floor(r.start / r.bar), last = Math.ceil(r.end / r.bar)

  ctx.save()
  ctx.beginPath()
  ctx.rect(r.x0, r.top, r.x1 - r.x0, r.bot - r.top)
  ctx.clip()

  if (beats)
    for (let k = first; k <= last; k++)
      for (let i = 1; i < pulses; i++)
        paintVLine(ctx, r.xOf((k + i / pulses) * r.bar), r.top, r.bot,
          T.rulerBeat)

  ctx.font      = '10px sans-serif'
  ctx.textAlign = 'left'

  for (let k = first; k <= last; k++) {
    const major = !(k % step)
    if (!major && !bars) continue

    const x = paintVLine(ctx, r.xOf(k * r.bar), major ? r.top : r.bot - 5,
      r.bot, major ? T.rulerBar : T.rulerBarDim)

    if (major && 0 <= k) {
      ctx.fillStyle = T.rulerText
      ctx.fillText(`${k + 1}`, x + 3, r.top + 10)
    }
  }

  ctx.restore()
}


// ...as an editor's numbered strip, across the top of the box `r` ({w, h})
// right of `x0`, with an edge along its foot
export function paintRuler(ctx, r) {
  ctx.fillStyle = T.ruler
  ctx.fillRect(0, 0, r.w, r.h)

  paintTicks(ctx, {...r, x1: r.w, top: 0, bot: r.h})

  ctx.strokeStyle = T.rulerEdge
  ctx.lineWidth   = 1
  ctx.beginPath()
  ctx.moveTo(0, r.h - 0.5)
  ctx.lineTo(r.w, r.h - 0.5)
  ctx.stroke()
}


// The time scale, bottom left.  Part of the picture: it changes when the host
// says so and never on its own.
export function paintScale(ctx, h, text) {
  if (!text) return

  ctx.font       = FONT
  ctx.fillStyle  = T.scaleText
  ctx.textAlign  = 'left'
  ctx.fillText(text, 2, h - 4)
  ctx.textAlign  = 'left'
}


// ...and what the pointer is over, bottom right.  An OVERLAY, unlike the scale:
// it changes on every pointer move, and rebuilding the picture that often to
// write two numbers in the corner is the whole thing this split exists to stop.
//
// Returns the box it wrote in, so the next frame can put the picture back under
// it (see ui/kinds/curve/CurveCanvas.paint).
// Top RIGHT of the plot, not bottom right: the bottom is where a scrollbar and
// the axis labels already are, and the top is clear.  Inside the plot, so it
// sits under whatever gutter the host left above it for markers.
export function paintHover(ctx, area, margins, text) {
  const right = area.x + area.w
  const box   = {x: right - READOUT, y: area.y, w: READOUT, h: 15}
  if (!text) return box

  ctx.font      = FONT
  ctx.fillStyle = T.hoverText
  ctx.textAlign = 'right'
  ctx.fillText(text, right - 3, area.y + 11)
  ctx.textAlign = 'left'

  return box
}
