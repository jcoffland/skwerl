import Canvas      from './Canvas.js'
import {voicePen}  from './voiceColor.js'

// Waterfall view of a wavetable: every frame drawn as a polyline receding up
// and to the right, with the wave each voice is playing emphasized in front.
// Shared by the front-panel widget and the browser gallery so a table looks
// the same wherever it appears.
//
// Rows are drawn back to front and each fills its own band with the
// background first, so nearer frames occlude the ones behind them.

const DEFAULTS = {
  marks:   [],     // {index 0..1, vo, live}: the waves to emphasize
  skew:    0.34,   // how far the back row shifts right, fraction of width
  depth:   0.5,    // how far it rises, fraction of height
  amp:     0.22,   // wave amplitude, fraction of height
  maxRows: 48,     // cap the line count; small views want fewer
  margin:  3,
  bg:      '#000',
  frame:   [80, 165, 205],   // frame lines, faded by depth
  axis:    '#2a3a44',
}


export default function drawWaveTable(canvas, preview, opts = {}) {
  const o    = {...DEFAULTS, ...opts}
  const cv   = new Canvas(canvas)
  const ctx  = cv.ctx

  cv.clear(o.bg)
  if (!preview?.rows) return

  const m    = o.margin
  const W    = cv.w - 2 * m
  const H    = cv.h - 2 * m
  if (W <= 0 || H <= 0) return

  const rows  = preview.rows
  const cols  = preview.cols
  const data  = preview.data
  const span  = W * (1 - o.skew)         // width of one row
  const ampPx = o.amp * H
  const baseY = cv.h - m - ampPx         // front row's zero line
  const riseY = o.depth * H

  // Row -> screen.  t is depth: 0 at the front, 1 at the back.
  const xOf = (t, c) => m + t * o.skew * W + c * span / (cols - 1)
  const yOf = (t, v) => baseY - t * riseY - v * ampPx

  const step = Math.max(1, Math.ceil(rows / o.maxRows))

  const trace = (t, off) => {
    for (let c = 0; c < cols; c++) {
      const x = xOf(t, c)
      const y = yOf(t, data[off + c])
      if (c) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }
  }

  // Back to front, so each row hides what's behind it
  for (let r = rows - 1; 0 <= r; r -= step) {
    const t    = rows < 2 ? 0 : r / (rows - 1)
    const off  = r * cols
    const fade = 0.22 + 0.5 * (1 - t)

    // Occluding skirt below the wave, clamped to the canvas.  It has to be a
    // separate path from the stroke, or the fill outline draws a box.
    ctx.beginPath()
    trace(t, off)
    const skirt = Math.min(cv.h, yOf(t, -1.2))
    ctx.lineTo(xOf(t, cols - 1), skirt)
    ctx.lineTo(xOf(t, 0), skirt)
    ctx.closePath()
    ctx.fillStyle = o.bg
    ctx.fill()

    ctx.beginPath()
    trace(t, off)
    ctx.strokeStyle = `rgba(${o.frame}, ${fade.toFixed(3)})`
    ctx.lineWidth   = 1
    ctx.stroke()
  }

  // One voice's wave, interpolated between the frames it sits between.  Only
  // the sounding voice gets the axis line: sixteen of them is a smear.
  const mark = m => {
    // Ordered so a NaN index clamps to 0 instead of poisoning every coordinate
    const idx = 0 < m.index ? (1 < m.index ? 1 : m.index) : 0
    const rp  = idx * (rows - 1)
    const r0  = Math.min(rows - 1, rp | 0)
    const r1  = Math.min(rows - 1, r0 + 1)
    const rf  = rp - r0
    const t   = rows < 2 ? 0 : rp / (rows - 1)

    if (m.live) {
      ctx.beginPath()
      ctx.strokeStyle = o.axis
      ctx.lineWidth   = 1
      ctx.moveTo(xOf(t, 0), yOf(t, 0))
      ctx.lineTo(xOf(t, cols - 1), yOf(t, 0))
      ctx.stroke()
    }

    ctx.beginPath()
    for (let c = 0; c < cols; c++) {
      const a = data[r0 * cols + c]
      const v = a + (data[r1 * cols + c] - a) * rf
      const x = xOf(t, c)
      const y = yOf(t, v)
      if (c) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    }

    voicePen(ctx, m.vo, m.live)
    // Over a waterfall this many lines deep, the played wave needs the weight
    if (m.live) ctx.lineWidth = 2
    ctx.stroke()
  }

  // Newest last, so it lands in front of the others
  for (const m of o.marks) mark(m)
}
