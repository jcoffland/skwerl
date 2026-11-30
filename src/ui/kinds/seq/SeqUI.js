// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import registry from '../../../engine/MediaRegistry.js'
import {SeqKind}  from '../../../engine/kinds/SeqKind.js'
import {NoteUI}   from '../note/NoteUI.js'
import {SeqEdit}  from './seqEdit.js'
import T from '../../theme.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// A sequence's events as bars along the clip, each as tall as it is struck
// hard -- what a drum lane looks like at a glance.  A note pattern less the
// pitch, so what a clip is and where its loop falls are NoteUI's; what differs
// is the one painter both the lane and the editor draw an event with (see
// paintEvent, ui/kinds/note/noteDraw.drawEvent).
export class SeqUI extends NoteUI {
  static kind   = 'seq'
  static editor = 'SeqEditor'
  static save   = 'BeatSeq'       // a `.skwerl-seq` of the one sequence
  static Edit   = SeqEdit
  static minRep = 0


  // As a pattern's, with velocity up the row where the pitch was: an event is
  // taken anywhere in its column, and a drag up and down is how hard (see
  // SeqEdit)
  static mapOf(L, spec) {
    const r = L.rect, top = r.y + 1, h = Math.max(1, r.h - 2)
    return {...NoteUI.mapOf(L, spec), yOf: v => top + (1 - v) * h, ch: 0,
      cOf: y => clamp(1 - (y - top) / h, 0, 1)}
  }

  static saveData(clip) {
    return {banks: [{notes: clip.notes ?? [], play: clip.play}]}
  }

  static overlay(ctx, {lane, rect, hue, picked}) {
    paintEvents(ctx, lane, rect, hue, picked)
  }

  // A `.skwerl-seq` is a LIST of sequences, a Beat Seq's banks, and a clip
  // holds one: the first -- a row of steps as the events it plays, where the
  // file is older than events (see SeqKind.patternsOf)
  static async read(uri, {beats = 4} = {}) {
    const [seq] = SeqKind.patternsOf(await registry.json(uri), beats)
    return seq ?? null
  }
}


// One event in `box`: its whole column dim, and as much of it from the bottom
// lit as `vel` says -- so a quiet one is a short bar in a tall slot, and a row
// of them still reads as where every event is.  Outlined where it is selected
// (`on`), dashed where it may not play (`may`, its chance below one).
export function paintEvent(ctx, box, vel, {hue, on = false, may = false}) {
  const lit = Math.max(1, Math.round(box.h * Math.max(0, Math.min(1, vel))))
  const w   = Math.max(1, box.w)

  ctx.fillStyle   = T.steps(hue)
  ctx.globalAlpha = 0.18
  ctx.fillRect(box.x, box.y, w, box.h - lit)
  ctx.globalAlpha = 1
  ctx.fillRect(box.x, box.y + box.h - lit, w, lit)

  if (!on && !may || w < 3) return

  if (may) ctx.setLineDash([3, 2])
  ctx.strokeStyle = on ? T.noteEdgeOn : T.noteChance
  ctx.lineWidth   = 1
  ctx.strokeRect(box.x + 0.5, box.y + 0.5, w - 1, box.h - 1)
  if (may) ctx.setLineDash([])
}


// A sequence as a block on a lane: each event at its own t, as the editor draws
// it.  The lane's `from` and `beats` are where its loop starts and how long it
// is, so an event's time can be put on an axis that runs over 0..1 of it (see
// NoteUI.view).  A pixel in from each end, so two in a row read as two.
export function paintEvents(ctx, lane, rect, hue, picked) {
  const events = lane.notes ?? []
  const from   = lane.from, beats = lane.beats
  if (!events.length || !(0 < beats)) return

  events.forEach((n, k) => {
    const t = (n.t - from) / beats
    if (!lane.inLoop(t)) return

    const x0 = Math.round(lane.xOf(t))
    const x1 = Math.round(lane.xOf(t + Math.max(0, n.dur ?? 0) / beats))

    paintEvent(ctx, {x: x0 + 1, y: rect.y + 1, w: x1 - x0 - 2,
      h: Math.max(1, rect.h - 2)}, n.vel ?? 0.8,
    {hue, on: picked?.has(k), may: (n.chance ?? 1) < 1})
  })
}
