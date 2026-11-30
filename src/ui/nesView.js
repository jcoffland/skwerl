// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {RANGE, SEQS} from '../algo/nesInst.js'
import {levels} from '../algo/dpcm.js'
import {base64ToBytes} from '../algo/util.js'

// How an NES instrument's sequences are drawn, on its face and in its panel.

export const LABELS = {
  vol: 'Vol', arp: 'Arp', pitch: 'Pitch', hipitch: 'Hi-pitch', duty: 'Duty'}

// What a row shows before its steps ask for more: the whole of the 4-bit
// ones, and a useful span of the rest.  A step outside it widens the row to
// fit, so nothing stored is ever drawn clipped.
const VIEW = {
  vol: [0, 15], duty: [0, 3], pitch: [-8, 8], hipitch: [-4, 4],
  absolute: [-24, 24], relative: [-12, 12], fixed: [24, 108],
}

export function viewOf(name, seq) {
  let [lo, hi] = VIEW[name == 'arp' ? seq?.mode ?? 'absolute' : name]

  for (const v of seq?.steps ?? []) {
    if (v < lo) lo = v
    if (hi < v) hi = v
  }

  return [Math.max(RANGE[name][0], lo), Math.min(RANGE[name][1], hi)]
}


// One sequence across `w` by `h`: a bar a step from the zero line (or the
// bottom), the loop point as a green line before its step, the release point
// as an orange one after its step, and `at`, the step playing, lit.  `vals`
// stands in for the steps while a drag is running.
export function paintSeq(ctx, name, seq, w, h, {at = -1, vals, cols} = {}) {
  const steps = vals ?? seq?.steps ?? []
  const n     = cols ?? Math.max(1, steps.length)
  const [lo, hi] = viewOf(name, seq)
  const y     = v => h - (v - lo) / (hi - lo || 1) * h
  const base  = y(Math.min(hi, Math.max(lo, 0)))
  const bw    = w / n
  const pad   = 4 <= bw ? 1 : 0

  ctx.fillStyle = '#161616'
  ctx.fillRect(0, 0, w, h)

  // A line a level where there are few enough to tell apart: the 4-bit ones
  if (hi - lo <= 16 && 6 * (hi - lo) <= h) {
    ctx.fillStyle = '#222'
    for (let v = lo + 1; v < hi; v++) ctx.fillRect(0, Math.round(y(v)), w, 1)
  }

  if (0 <= at && at < n) {
    ctx.fillStyle = '#2a3340'
    ctx.fillRect(at * bw, 0, bw, h)
  }

  for (let i = 0; i < steps.length && i < n; i++) {
    const top = y(steps[i])
    const y0  = Math.min(top, base), y1 = Math.max(top, base)
    ctx.fillStyle = i == at ? '#9fd4ff' : '#4a9eff'
    ctx.fillRect(i * bw + pad, y0, Math.max(1, bw - 2 * pad),
      Math.max(1, y1 - y0))
  }

  if (lo < 0 && 0 < hi) {
    ctx.fillStyle = '#555'
    ctx.fillRect(0, Math.round(base), w, 1)
  }

  const mark = (x, color) => {
    ctx.fillStyle = color
    ctx.fillRect(Math.min(w - 2, Math.round(x)), 0, 2, h)
  }

  if (0 <= seq?.loop && seq.loop < n) mark(seq.loop * bw, '#4ade80')
  if (0 <= seq?.release && seq.release < n)
    mark((seq.release + 1) * bw - 2, '#f59e0b')
}


// A DMC sample's level over its length, 0 to 127 bottom to top, with the bit
// playing `at` marked.  A column per pixel, the range of levels in it.
export function paintLevels(ctx, lv, w, h, at = -1) {
  ctx.fillStyle = '#161616'
  ctx.fillRect(0, 0, w, h)
  if (!lv?.length) return

  const cols = Math.max(1, Math.floor(w))
  ctx.fillStyle = '#4a9eff'

  for (let x = 0; x < cols; x++) {
    const a = Math.floor(x * lv.length / cols)
    const b = Math.max(a + 1, Math.floor((x + 1) * lv.length / cols))
    let lo = 127, hi = 0
    for (let i = a; i < b; i++) {
      if (lv[i] < lo) lo = lv[i]
      if (hi < lv[i]) hi = lv[i]
    }
    const y0 = h - (hi + 1) / 128 * h
    ctx.fillRect(x * w / cols, y0, Math.max(1, w / cols), Math.max(1,
      (hi - lo + 1) / 128 * h))
  }

  if (0 <= at && at < lv.length) {
    ctx.fillStyle = '#f59e0b'
    ctx.fillRect(Math.min(w - 1, at / lv.length * w), 0, 1, h)
  }
}


const SHORT = {pulse: 'P', triangle: 'T', noise: 'N', dmc: 'D'}

// A preset at a glance, for a face and a preview: a row for each sequence
// each layer that is on has, labelled, and a DMC layer's sample.
// `steps` is the step each sequence of each layer is on, -1 for none (see
// NESInstrument.update).
export function paintPreset(ctx, preset, w, h, steps = []) {
  const rows = (preset?.layers ?? []).flatMap((l, li) => l.off ? []
    : l.target == 'dmc' ? [[li, null, 'D smp']]
    : SEQS.filter(name => l[name]?.steps.length)
      .map(name => [li, name, `${SHORT[l.target]} ${LABELS[name]}`]))
  const rh = h / Math.max(1, rows.length)
  const lw = 38

  ctx.fillStyle = '#111'
  ctx.fillRect(0, 0, w, h)
  ctx.font         = '9px monospace'
  ctx.textBaseline = 'middle'

  rows.forEach(([li, name, label], r) => {
    const layer = preset.layers[li]
    ctx.save()
    ctx.translate(lw, r * rh + 1)
    if (name) paintSeq(ctx, name, layer[name], w - lw, rh - 2,
      {at: steps[li * SEQS.length + SEQS.indexOf(name)] ?? -1})
    else paintLevels(ctx, levels(base64ToBytes(layer.bytes ?? '')), w - lw,
      rh - 2)
    ctx.restore()

    ctx.fillStyle = '#8a9'
    ctx.fillText(label.slice(0, 6), 1, r * rh + rh / 2)
  })
}
