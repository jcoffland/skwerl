// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {ItemEdit} from '../../editor/ItemEdit.js'
import {MINDUR} from '../../../engine/note.js'
import {EXPR_DEF} from './noteTools.js'

export const EDGE = 6                  // resize handle width (px)


// Which end of an item from `x0` to `x1` px `x` is on, or null for its body.
// One narrower than the two handles has none: it would be ALL end, resized by
// every press and never moved, which at a lane's zoom is most of them -- so it
// is all body, and resized zoomed in (Joseph, 2026-10-01).
export const endAt = (x0, x1, x) => x1 - x0 < 2 * EDGE ? null
  : x1 - EDGE <= x ? 'r' : x <= x0 + EDGE ? 'l' : null

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// What a NOTE is to the editor base's gestures (see ui/editor/ItemEdit.js): a
// bar at a pitch, taken by its body to move and by its ends to resize, written
// by the Draw tool a step long and sized by the drag, split by Cut, and moved
// up and down in semitones -- onto the scale, where the roll's lock is on.
//
// Also the roll's own: the expression row under it, where a drag writes one
// value of every note it sets (see NoteEditor.drawExpr), and the double-click
// that writes a note.  The host is the roll, and answers `snap`, `snapPitch(n,
// dir)`, `barBeats`, `expr` (the expression row on show), and `audition(note, on)`.
export class NoteEdit extends ItemEdit {
  static noun  = 'note'
  static nouns = 'notes'


  // A note is heard as it plays, so a move is only drawn -- but a length or an
  // expression value is heard as it is set
  heard(d) {return d.mode == 'resize' || d.mode == 'expr'}


  // The note under a point, and whether an end of it (see endAt): the last one
  // drawn wins, as it is the one on top.  In whichever time round of a looping
  // clip it is pressed (see NoteUI.mapOf).
  hit(i, x, y) {
    const m     = this.host.mapOf(i)
    const n     = m.cOf(y)
    const fx    = m.xOf(m.tOf(x))        // x in the first time round
    const notes = this.now(i)

    for (let k = notes.length - 1; 0 <= k; k--) {
      const note = notes[k]
      if (note.note != n) continue

      const x0 = m.xOf(note.t), x1 = m.xOf(note.t + note.dur)
      if (x0 <= fx && fx <= x1) return {k, edge: endAt(x0, x1, fx)}
    }

    return null
  }


  inRegion(n, s) {
    if (n.t + n.dur <= s.t0 || s.t1 <= n.t) return false
    return s.time || s.c0 <= n.note && n.note <= s.c1
  }


  moved(list, set, dt, dc) {
    return list.map((n, k) => !set.has(k) ? n : {...n,
      t:    Math.max(0, n.t + dt),
      note: this.host.snapPitch(clamp(n.note + dc, 0, 127), dc)})
  }


  // Onto the end of the list, which is where the host will put them too: two
  // written inside one round trip would otherwise both claim the same index
  add(list, items) {
    return {list: [...list, ...items.map(n => ({...n}))],
      at: items.map((_, k) => list.length + k)}
  }


  pasted(n, t) {return {...n, t: t + n.t, note: this.host.snapPitch(n.note)}}


  // A cut that would leave nothing on one side of it is not a cut
  cuts(n, at) {return n.t + MINDUR <= at && at <= n.t + n.dur - MINDUR}


  cutList(list, hit) {
    return list.flatMap((n, k) => {
      const at = hit.get(k)
      return at == undefined ? [{...n}]
        : [{...n, dur: at - n.t}, {...n, t: at, dur: n.t + n.dur - at}]
    })
  }


  clampC(c) {return clamp(c, 0, 127)}


  // Up and down a semitone, an octave with Shift; along by the snap, a bar
  // with Shift
  nudgeBy(e) {
    const h = this.host, s = e.shiftKey
    switch (e.key) {
    case 'ArrowUp':    return [0, s ? 12 : 1]
    case 'ArrowDown':  return [0, -(s ? 12 : 1)]
    case 'ArrowRight': return [s ? h.barBeats : h.snap, 0]
    case 'ArrowLeft':  return [-(s ? h.barBeats : h.snap), 0]
    }
    return null
  }


  // --- pressing ----------------------------------------------------------------
  // A note's END resizes it -- the selection with it, every one by the same
  // amount
  startItem(i, hit, e) {
    super.startItem(i, hit, e)
    if (hit.edge) Object.assign(this.drag, {mode: 'resize', edge: hit.edge})
  }


  // The Draw tool's press: a note of one step, which the drag then sizes from
  // whichever end it is pulled
  startCreate(i, x, y, e) {
    const m    = this.host.mapOf(i)
    const t    = Math.max(0, m.snapT(m.tOf(x), e, Math.floor))
    const note = this.written(m, t, y)

    this.picked = new Map
    this.drag   = {mode: 'create', i, t0: t, end: t + note.dur, note,
      orig: this.now(i)}
    this.lay(this.drag)
    this.host.audition(note.note)              // heard while it is drawn
  }


  // What a note written at `t`, at `y` up the rows, is: a step long
  written(m, t, y) {
    return {t, note: clamp(this.host.snapPitch(m.cOf(y)), 0, 127),
      dur: this.host.snap, vel: 0.8}
  }


  // On the roll, the Pointer's double-click writes a note -- which is what
  // leaves its plain drag free to select, as Live's and Bitwig's do.  Never
  // over an existing note: that is a double-click on an OBJECT.
  dbl(e, x, y, i) {
    if (this.host.tool != 'point' || this.hit(i, x, y)) return

    const m = this.host.mapOf(i)
    this.addNote(i, this.written(m,
      Math.max(0, m.snapT(m.tOf(x), e, Math.floor)), y))
  }


  // The note being drawn, laid as the last of the list, selected
  lay(d) {
    const {list, at} = this.add(d.orig, [d.note])
    d.work = list
    d.made = new Set(at)
  }


  // The expression row: the selection, else the note under x, set to the
  // value the pointer is at
  startExpr(i, x, y) {
    const targets = this.exprTargets(i, x)
    if (!targets) return false

    this.at   = i
    this.drag = {mode: 'expr', i, targets, val: this.host.exprVal(y),
      orig: this.now(i)}
    this.exprWork(this.drag)
    return true
  }


  // What the row reads off a note, and what it puts back when it is reset.
  // One table, so a row added is named once.
  field(n) {return n[this.host.expr] ?? EXPR_DEF[this.host.expr] ?? 0}


  exprHit(i, x) {
    const m     = this.host.mapOf(i)
    const notes = this.now(i)

    for (let k = notes.length - 1; 0 <= k; k--) {
      const n = notes[k]
      if (m.xOf(n.t) <= x && x <= m.xOf(n.t + n.dur)) return k
    }

    return -1
  }


  // Which notes a row gesture sets: the selection, else the note under x
  exprTargets(i, x) {
    if (this.pickedIn(i).size) return this.picks(i)
    const k = this.exprHit(i, x)
    return k < 0 ? null : [k]
  }


  exprWork(d) {
    const key = this.host.expr
    const set = new Set(d.targets)
    d.work = d.orig.map((n, k) => set.has(k) ? {...n, [key]: d.val} : n)
  }


  // The row's value for note k, as it is drawn: the drag's, while one is on it
  exprValue(i, k) {
    const n = this.shown(i)[k]
    return n ? this.field(n) : 0
  }


  // --- dragging ------------------------------------------------------------------
  dragTo(d, x, y, e) {
    const m = this.host.mapOf(d.i)

    if (d.mode == 'expr') {
      d.val = this.host.exprVal(y)
      return this.exprWork(d)
    }

    // The raw distance, each end snapped as it lands (see resized).  Not
    // until the pointer has gone somewhere, as a move waits: a click on an end
    // is not an edit, and snapping it where it stood would be one.
    if (d.mode == 'resize') {
      if (!d.moved) return
      d.dDur = m.tOf(x) - m.tOf(this.x0)
      d.snap = (v, round = Math.round) => m.snapT(v, e, round)

      const set = new Set(this.picks(d.i))
      d.work = d.orig.map((n, k) =>
        set.has(k) ? {...n, ...this.resized(n, d)} : n)
      return
    }

    // Pulled right the note grows from where it was written; pulled left of
    // that the START moves and the end holds, so a note can be drawn out
    // either way without going back for the left edge afterwards
    if (d.mode == 'create') {
      const snap = this.host.snap
      const b    = m.snapT(m.tOf(x), e, x < this.x0 ? Math.floor : Math.ceil)

      const t = b < d.t0 ? Math.max(0, b) : d.t0

      d.note = {...d.note, t,
        dur: Math.max(snap, b < d.t0 ? d.end - t : b - d.t0)}
      this.lay(d)
    }
  }


  // New start and duration for a note under a resize: the END BEING DRAGGED
  // snaps as a move does -- the map's grid, Alt free, and none where the
  // host's snap is off; it rounded to the grid whatever the lane's lock said
  // (Joseph, 2026-10-01) -- the other one holds.
  //
  // Never shorter than to the grid line nearest the other end, where there is
  // a grid: snapping onto the other end itself left a note MINDUR long, which
  // reads as none (Joseph, 2026-10-06).  MINDUR where there is no grid, and a
  // note already inside one cell is never stretched by it.
  resized(n, d) {
    if (!d.dDur) return {t: n.t, dur: n.dur}     // not dragged yet
    const end  = n.t + n.dur
    const snap = d.snap

    if (d.edge != 'l') {
      const least = Math.min(snap(n.t + MINDUR, Math.ceil),
        Math.max(end, n.t + MINDUR))
      return {t: n.t, dur: Math.max(least, snap(end + d.dDur)) - n.t}
    }

    const most = Math.max(snap(end - MINDUR, Math.floor),
      Math.min(n.t, end - MINDUR))
    const t = clamp(snap(n.t + d.dDur), 0, most)
    return {t, dur: end - t}
  }


  // --- releasing -------------------------------------------------------------------
  release(d) {
    if (d.mode == 'create') {
      this.host.audition(d.note.note, false)   // stop the audition, then commit
      this.commit(d.i, d.work, d.orig, 'add note')
      return this.setPicks(d.i, d.made)
    }

    if (d.mode == 'expr') {
      const key = this.host.expr
      if (d.targets.some(k => d.work[k][key] !== d.orig[k][key]))
        this.commit(d.i, d.work, d.orig, 'set ' + key)
      return this.host.redraw()
    }

    if (d.mode == 'resize' && d.work?.some((n, k) =>
      n.t != d.orig[k].t || n.dur != d.orig[k].dur))
      return this.commit(d.i, d.work, d.orig, 'resize notes')

    this.host.redraw()
  }


  cancelled(d) {
    if (d.mode == 'create') this.host.audition(d.note.note, false)
  }


  // One note onto the end of the pattern, selected.  Every way of writing one
  // lands here but the Draw drag: a Pointer double-click, a step, a take.
  addNote(i, note, desc = 'add note') {
    const was = this.now(i)
    const {list, at} = this.add(was, [note])

    this.commit(i, list, was, desc)
    this.setPicks(i, new Set(at))
  }


  // The row's values back to what a note that was never given one rests at
  resetExpr(i, x) {
    const targets = this.exprTargets(i, x)
    if (!targets) return

    const d = {targets, val: EXPR_DEF[this.host.expr] ?? 0, orig: this.now(i)}
    this.exprWork(d)
    this.commit(i, d.work, d.orig, 'set ' + this.host.expr)
  }
}
