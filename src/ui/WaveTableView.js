// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Canvas      from './Canvas.js'
import {voicePen, voiceColor, PHOSPHOR} from './voiceColor.js'

// Waterfall view of a wavetable: every frame drawn as a polyline receding up
// and to the right, with the wave each voice is playing emphasized in front.
// Shared by the front-panel widget and the browser gallery so a table looks
// the same wherever it appears.
//
// Rows are drawn back to front and each fills the band under its own wave
// first, so nearer frames stand in front of the ones behind them.  That fill
// is translucent, so what it covers still shows through -- and stacks, so the
// further back a row is the more of them are over it.

const DEFAULTS = {
  // {index 0..1, vo, live, preview}: the waves to emphasize, each read from
  // `preview` where it has one -- a voice on another bank of a Wavetable
  marks:   [],
  skew:    0.3,   // how far the back row shifts right, fraction of width
  // How the height is shared out: the back row rises by `depth` and a wave
  // swings `amp` either side of its own row.  Only the ratio matters -- they
  // are scaled to fill the height exactly, so the box fits at any size.
  depth:   0.5,
  amp:     0.4,
  maxRows: 48,     // cap the line count; small views want fewer
  margin:  0.04,   // inset all round, fraction of the shorter side
  bg:      '#000',
  bipolar: true,   // off: the signal is 0..1, so its zero is the box floor
  curtain: 0.25,   // fill under the wave being played
  hue:     PHOSPHOR.cyan,   // the family the waves are drawn in (see voiceColor)
}


// The WIREFRAME, per family: the rows behind, the box around them and the band
// under a wave.  It follows the waves, or a gold distortion would be gold lines
// in a cyan cage -- and it is written out per family rather than derived from
// the hue because these are RGB (they are faded channel-wise by depth) and the
// cyan set has to come out byte for byte what an oscillator has always drawn.
const WIRE = {
  [PHOSPHOR.cyan]: {
    frame: [80, 165, 205],           // frame lines, faded by depth
    edge:  [80, 100, 120],           // the box around them, faded the same way
    skirt: 'rgba(0, 15, 17, 0.5)',   // the band under a wave, over the rows behind
  },
  [PHOSPHOR.gold]: {
    frame: [205, 165, 80],
    edge:  [120, 100, 80],
    skirt: 'rgba(17, 13, 0, 0.5)',
  },
  [PHOSPHOR.green]: {
    frame: [90, 205, 130],
    edge:  [80, 120, 95],
    skirt: 'rgba(0, 17, 8, 0.5)',
  },
}


export default function drawWaveTable(canvas, preview, opts = {}) {
  const wire = WIRE[opts.hue] ?? WIRE[PHOSPHOR.cyan]
  const o    = {...DEFAULTS, ...wire, ...opts}
  const cv   = new Canvas(canvas)
  const ctx  = cv.ctx

  cv.clear(o.bg)
  if (!preview?.rows) return

  const m    = o.margin * Math.min(cv.w, cv.h)
  const W    = cv.w - 2 * m
  const H    = cv.h - 2 * m
  if (W <= 0 || H <= 0) return

  const rows  = preview.rows
  const cols  = preview.cols
  const data  = preview.data
  const span  = W * (1 - o.skew)         // width of one row

  // The drawing stands `2 * amp + depth` tall in its own units, so that is
  // what a height buys.  Sized any other way it outgrows the canvas as the
  // canvas gets taller -- a constant margin cannot hold a fraction that is
  // over 1 -- and the back of the box climbs out of view.  Width needs no
  // such thing: skew and span are a fraction and its complement.
  const vh    = H / (2 * o.amp + o.depth)
  const ampPx = o.amp * vh
  const baseY = cv.h - m - ampPx         // front row's zero line
  const riseY = o.depth * vh

  // Row -> screen.  t is depth: 0 at the front, 1 at the back.  `n` columns
  // across the row, which a mark from another table may have its own count of.
  const xOf = (t, c, n = cols) => m + t * o.skew * W + c * span / (n - 1)
  const yOf = (t, v) => baseY - t * riseY - v * ampPx

  // Where the signal's zero is.  Unipolar output is the same wave shifted and
  // halved, which lands in exactly the same place on screen -- what moves is
  // the zero it swings about, from the middle of the box to its floor.
  const zero = o.bipolar ? 0 : -1

  // How bright a line at depth t is drawn
  const fadeAt = t => 0.22 + 0.5 * (1 - t)
  const pen    = (a, rgb = o.frame) => {
    ctx.strokeStyle = `rgba(${rgb}, ${a.toFixed(3)})`
    ctx.lineWidth   = 1
  }

  const step = Math.max(1, Math.ceil(rows / o.maxRows))

  const trace = (t, off) => {
    for (let c = 0; c < cols; c++) {
      const x = xOf(t, c)
      const y = yOf(t, data[off + c])
      if (c) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
  }

  // The box the waves live in: the columns wide, +/-1 tall, front row to back
  // deep.  All twelve edges, drawn over the rows -- each row's skirt paints
  // out whatever is behind it, so a box under them is a box with holes in it.
  const box = () => {
    const face = t => {
      ctx.beginPath()
      ctx.moveTo(xOf(t, 0),        yOf(t,  1))
      ctx.lineTo(xOf(t, cols - 1), yOf(t,  1))
      ctx.lineTo(xOf(t, cols - 1), yOf(t, -1))
      ctx.lineTo(xOf(t, 0),        yOf(t, -1))
      ctx.closePath()
      pen(fadeAt(t), o.edge)
      ctx.stroke()
    }

    face(1)

    for (const c of [0, cols - 1])
      for (const v of [1, -1]) {
        const x0 = xOf(0, c), y0 = yOf(0, v)
        const x1 = xOf(1, c), y1 = yOf(1, v)
        const g  = ctx.createLinearGradient(x0, y0, x1, y1)

        // Along its length it is at every depth at once, so it fades like one
        for (const t of [0, 1])
          g.addColorStop(t, `rgba(${o.edge}, ${fadeAt(t)})`)

        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.lineTo(x1, y1)
        ctx.strokeStyle = g
        ctx.lineWidth   = 1
        ctx.stroke()
      }

    face(0)
  }

  // Back to front, so each row hides what's behind it
  for (let r = rows - 1; 0 <= r; r -= step) {
    const t    = rows < 2 ? 0 : r / (rows - 1)
    const off  = r * cols
    const fade = fadeAt(t)

    // The band from the wave down to the floor of the box, which is as far as
    // it can reach: preview() clamps every sample to +/-1.  It has to be a
    // separate path from the stroke, or the fill outline draws a box.
    ctx.beginPath()
    trace(t, off)
    const foot = yOf(t, -1)
    ctx.lineTo(xOf(t, cols - 1), foot)
    ctx.lineTo(xOf(t, 0), foot)
    ctx.closePath()
    ctx.fillStyle = o.skirt
    ctx.fill()

    ctx.beginPath()
    trace(t, off)
    pen(fade)
    ctx.stroke()
  }

  box()

  // One voice's wave, interpolated between the frames it sits between -- of
  // its own table, at the same depth as it would be in this one
  const mark = m => {
    const {rows: R, cols: C, data: D} = m.preview ?? preview

    // Ordered so a NaN index clamps to 0 instead of poisoning every coordinate
    const idx = 0 < m.index ? (1 < m.index ? 1 : m.index) : 0
    const rp  = idx * (R - 1)
    const r0  = Math.min(R - 1, rp | 0)
    const r1  = Math.min(R - 1, r0 + 1)
    const rf  = rp - r0
    const t   = R < 2 ? 0 : idx

    const path = () => {
      for (let c = 0; c < C; c++) {
        const a = D[r0 * C + c]
        const v = a + (D[r1 * C + c] - a) * rf
        const x = xOf(t, c, C)
        const y = yOf(t, v)
        if (c) ctx.lineTo(x, y)
        else ctx.moveTo(x, y)
      }
    }

    // Curtain from the wave down to its own zero line, so a voice reads as a
    // shape against the wireframe behind it.  Nonzero winding fills either
    // side of zero, so a wave crossing it fills both.  Faded like the pen it
    // belongs to, or sixteen voices would be one wash of color.
    ctx.beginPath()
    path()
    ctx.lineTo(xOf(t, C - 1, C), yOf(t, zero))
    ctx.lineTo(xOf(t, 0, C), yOf(t, zero))
    ctx.closePath()
    ctx.fillStyle = voiceColor(m.vo, o.curtain * (m.live ? 1 : 0.45), 62, o.hue)
    ctx.fill()

    ctx.beginPath()
    path()

    voicePen(ctx, m.vo, m.live, o.hue)
    // Over a waterfall this many lines deep, the played wave needs the weight
    if (m.live) ctx.lineWidth = 2
    ctx.stroke()
  }

  // Newest last, so it lands in front of the others
  for (const m of o.marks) mark(m)
}
