// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {ALGORITHMS, OUT_ADD, FB_IN} from '../algo/dx7.js'

// Who modulates whom in an algorithm, read off the same bus flags the engine
// runs (see algo/dx7.js): each operator's targets, and which ones are carriers.
// Operators are 1..6 here, as the DX7 numbers them.
export function algoGraph(algorithm) {
  const flags   = ALGORITHMS[algorithm - 1]
  const bus     = [null, [], []]       // which operators a bus holds
  const targets = {}
  const carrier = {}
  let fb = 0

  flags.forEach((f, k) => {
    const op  = 6 - k
    const inb = f >> 4 & 3, outb = f & 3
    targets[op] = []

    if (inb) for (const m of bus[inb]) targets[m].push(op)
    if (f & FB_IN) fb ||= op

    if (!outb) carrier[op] = !!(f & OUT_ADD)
    else bus[outb] = f & OUT_ADD ? [...bus[outb], op] : [op]
  })

  return {targets, carrier, fb}
}


// Where each operator sits: carriers along the bottom, left to right, and a
// modulator a row above the highest of what it modulates, over the middle of
// them.  A row's operators are then pushed apart so no two share a column.
export function algoLayout(algorithm) {
  const {targets, carrier, fb} = algoGraph(algorithm)
  const row = {}, col = {}

  for (let op = 1; op <= 6; op++)
    row[op] = carrier[op] ? 0 : 1 + Math.max(...targets[op].map(t => row[t]))

  let x = 0
  for (let op = 1; op <= 6; op++) if (carrier[op]) col[op] = x++

  const rows = Math.max(...Object.values(row))
  for (let r = 1; r <= rows; r++) {
    const ops = [1, 2, 3, 4, 5, 6].filter(op => row[op] == r)
    for (const op of ops)
      col[op] = targets[op].reduce((s, t) => s + col[t], 0) / targets[op].length

    ops.sort((a, b) => col[a] - col[b] || a - b)
    for (let i = 1; i < ops.length; i++)
      col[ops[i]] = Math.max(col[ops[i]], col[ops[i - 1]] + 1)
  }

  // Nothing left of the first column
  const lo = Math.min(...Object.values(col))
  for (const op in col) col[op] -= lo

  return {row, col, rows, cols: Math.max(...Object.values(col)) + 1, targets,
    carrier, fb}
}


// The same drawing on a canvas, fitted and centred in `box`: what the library
// shows for a preset (see components/MediaPreview.vue).  Boxes, lines down to
// what each modulates, the carriers on the output line, the feedback loop.
export function drawAlgo(ctx, algorithm, {x, y, w, h}, hue) {
  const lay  = algoLayout(algorithm)
  const cell = Math.min(28, w / lay.cols, h / (lay.rows + 1.5))
  const box  = cell * 0.72
  const x0   = x + (w - lay.cols * cell) / 2
  const y0   = y + (h - (lay.rows + 1.5) * cell) / 2
  const at   = op => ({cx: x0 + (lay.col[op] + 0.5) * cell,
    top: y0 + (lay.rows - lay.row[op]) * cell + (cell - box) / 2})
  const ops  = [1, 2, 3, 4, 5, 6]
  const outY = y0 + (lay.rows + 1.25) * cell

  ctx.strokeStyle = hue
  ctx.lineWidth   = 1
  ctx.beginPath()

  for (const op of ops) {
    const a = at(op)
    for (const t of lay.targets[op]) {
      ctx.moveTo(a.cx, a.top + box)
      ctx.lineTo(at(t).cx, at(t).top)
    }
    if (lay.carrier[op]) {
      ctx.moveTo(a.cx, a.top + box)
      ctx.lineTo(a.cx, outY)
    }
  }

  const lit = ops.filter(op => lay.carrier[op]).map(op => at(op).cx)
  ctx.moveTo(Math.min(...lit), outY)
  ctx.lineTo(Math.max(...lit), outY)

  if (lay.fb) {
    const a = at(lay.fb), r = box / 2 + 3
    ctx.moveTo(a.cx, a.top)
    ctx.lineTo(a.cx, a.top - 3)
    ctx.lineTo(a.cx + r, a.top - 3)
    ctx.lineTo(a.cx + r, a.top + box + 3)
    ctx.lineTo(a.cx, a.top + box + 3)
  }
  ctx.stroke()

  ctx.font = `${Math.round(box * 0.6)}px monospace`
  ctx.textAlign    = 'center'
  ctx.textBaseline = 'middle'

  for (const op of ops) {
    const {cx, top} = at(op)
    ctx.fillStyle = lay.carrier[op] ? hue : '#111'
    ctx.fillRect(cx - box / 2, top, box, box)
    ctx.strokeRect(cx - box / 2 + 0.5, top + 0.5, box - 1, box - 1)
    ctx.fillStyle = lay.carrier[op] ? '#000' : hue
    ctx.fillText(op, cx, top + box / 2 + 1)
  }
}
