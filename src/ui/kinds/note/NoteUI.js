// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {KINDS} from '../../../engine/kinds/index.js'
import {midiPattern} from '../../../engine/mediaDrop.js'
import {ClipUI}    from '../ClipUI.js'
import {NoteEdit}  from './noteEdit.js'
import {freeform}  from '../../pointer.js'
import {paintBox}  from '../../Canvas.js'
import T from '../../theme.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Notes as bars across the clip, pitch up the row -- and edited there with the
// roll's own gestures, a few pixels to a semitone (see NoteEdit, `mapOf`).
//
// An OVERLAY, because a note is at its own t.  It was a body, so a repeating
// clip drew its notes in the first repetition and nothing in the rest -- the
// same mistake the sample block made in the other direction (Joseph,
// 2026-09-20).  The body is only the ground they sit on.
export class NoteUI extends ClipUI {
  static kind   = 'note'
  static editor = 'NoteEditor'
  static save   = 'PianoRoll'     // a `.mid` of the one pattern
  static Edit   = NoteEdit
  static minRep = 0

  // A pattern's snap in beats -- the stack's own grid, whatever it is set to
  // -- and none of the roll's pitch machinery: no scale to snap to, no
  // expression row under it, nothing heard
  static editHost(stack) {
    return {
      get snap()     {return stack.snapBeats},
      get barBeats() {return stack.barBeats},
      expr: '', snapPitch: n => n, audition() {}, exprVal: () => 0,
    }
  }


  // Where a note is on a lane: its beats into the loop across -- in whichever
  // time round the pointer is in, since every one is the same pattern -- and
  // its pitch up the rows the pattern's own range lays out, as it is drawn
  // (see noteRows).  Snapped where the song's grid falls.
  static mapOf(L, spec) {
    const from = L.from, len = L.beats
    const rows = noteRows(spec?.notes, L.rect)
    const r    = L.rect

    return {
      xOf: t => L.xOf((t - from) / len), tOf: x => L.tOf(x) * len + from,
      yOf: n => rows.yOf(n), cOf: y => rows.noteAt(y), ch: rows.h,
      snapT: (t, e, round) => e && freeform(e) ? t
        : L.snapT((t - from) / len, round) * len + from,
      top: r.y, bottom: r.y + r.h, left: r.x, right: r.x + r.w,
    }
  }


  static drawn(edit, i) {return {notes: edit.shown(i), picked: edit.pickedIn(i)}}

  static saveData(clip) {
    return {banks: [{notes: clip.notes ?? [], play: clip.play}]}
  }

  static clear(clip) {return {...clip, notes: []}}

  // Beats into the pattern, which is what the roll's axis is: its loop's start
  // and a share of the loop's length (see NoteKind.loop)
  static headOf(clip, phase, beats) {
    const {from, len} = KINDS.note.loop(clip, beats)
    return from + phase * len
  }

  // A note's `t` is in BEATS, and the axis it is drawn on is 0..1 of the
  // LOOP -- so what turns one into the other is where the loop starts and how
  // many beats it is (see NoteKind).  The notes go as they are stored, so what
  // a painter reads is what an edit writes back (see mapOf).
  // It was `clip.len`, which is bars: the same clip drew its notes right on the
  // pointer, where a freshly read pattern still carried its length in beats,
  // and four times too wide once it had landed.
  static view(clip, {beats = 4} = {}) {
    const {from, len} = KINDS.note.loop(clip, beats)
    return {notes: clip.notes, from, beats: len}
  }

  static overlay(ctx, {lane, rect, hue, picked}) {
    paintNotes(ctx, lane, rect, hue, picked)
  }

  // A `.mid`, through the same parser the roll's own import uses: every track
  // flattened into one pattern, since a clip has nowhere to ask which, and a
  // loop over all of it in the song's bars (see engine/mediaDrop.midiPattern)
  //
  // How long one time round is, is then the loop it came with (see
  // NoteKind.barsOf).  Never a `len`, which in a pattern was BEATS,
  // and spread onto a clip it became the clip's length in BARS -- a two-bar
  // file went down eight bars long, playing four times over (Joseph,
  // 2026-09-23).
  static async read(uri, {beats = 4} = {}) {
    const pat = await midiPattern(uri, beats)

    return pat.notes.length ? pat : null
  }
}

// A note pattern as a block on a lane: one bar per note, laid along the time
// axis at the pitch it sounds.
//
// Not a piano roll.  A lane is a few dozen pixels tall and the editor is where
// a note is aimed at; what this has to say is WHERE the notes are and roughly
// how high, so the block reads as the pattern it is rather than as an empty box
// with a name on it.
//
// The pitch range is the pattern's OWN, not 0..127: a bass part and a hi-hat
// would otherwise both draw as a line a couple of pixels from the edge.  One
// note, or a chord all on one pitch, sits in the middle.
// `beats` is how long the pattern is, so a note's time can be put on an axis
// that runs in the CONTENT's own 0..1.  Without it a note at beat 1 drew a
// whole content-length to the right and the block came out empty (Joseph,
// 2026-09-20).
//
// INSIDE the lines: a pixel in from the rect on every side, which is where a
// clip's frame is drawn, and a pixel in from each end of every note so that two
// in a row read as two.  Laid out to the rect's own edges, the lowest note and
// the first and last sat ON the frame, and a run of notes was one bar (Joseph,
// 2026-09-23).
export function paintNotes(ctx, lane, rect, hue, picked) {
  const notes = lane.notes ?? []
  const from  = lane.from, beats = lane.beats
  if (!notes.length || !(0 < beats)) return

  const rows = noteRows(notes, rect)

  notes.forEach((n, k) => {
    const t = (n.t - from) / beats
    if (!lane.inLoop(t)) return

    const x0 = Math.round(lane.xOf(t))
    const x1 = Math.round(lane.xOf(t + Math.max(0, n.dur ?? 0) / beats))

    // Drawn as the roll draws it, so a pattern is the same thing on a lane as
    // in the editor it is opened in -- selected as it is there
    paintNote(ctx, {x: x0 + 1, y: rows.yOf(n.note ?? 60),
      w: Math.max(1, x1 - x0 - 2), h: rows.h}, n, {on: picked?.has(k)})
  })
}


// ONE note in `box`, wherever a note is drawn -- a lane's block and the roll
// both (see paintNotes, noteDraw.drawNote).  As bright as it is struck,
// lighter where selected (`on`), duller off the scale in use (`off`); framed
// where there is room for a frame and still a fill inside it, broken where it
// may not sound -- not by its alpha, which already says how hard it is struck
// -- and NAMED where the name fits.  Light text and not dark: the fill under it
// is the velocity's, and dark text disappears on a quiet note.
const EDGEH  = 4          // px of note before it is framed
const LABELH = 9          // ...and before it is named

export function paintNote(ctx, box, n, {on = false, off = false, name = ''} = {}) {
  ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, n.vel ?? 0.8)
  paintBox(ctx, box, off ? on ? T.noteOffOn : T.noteOff : on ? T.noteOn : T.notes)
  ctx.globalAlpha = 1
  if (box.h <= EDGEH) return

  const may = (n.chance ?? 1) < 1
  if (may) ctx.setLineDash([3, 2])
  paintBox(ctx, box, null, on ? T.noteEdgeOn : may ? T.noteChance : T.noteEdge)
  if (may) ctx.setLineDash([])

  if (!name || box.h < LABELH) return
  ctx.font = '9px sans-serif'
  if (box.w < ctx.measureText(name).width + 6) return

  ctx.fillStyle    = T.noteName
  ctx.textBaseline = 'middle'
  ctx.fillText(name, box.x + 3, box.y + box.h / 2)
  ctx.textBaseline = 'alphabetic'
}


// The rows a pattern's own pitch range lays out in `rect`: a pitch's y, the
// pitch at a y, and how tall a row is drawn.  The middle for a pattern on ONE
// pitch, which is what the comment above always said and the arithmetic did
// not.  Shared by the painter and the gestures, so a note is taken where it is
// drawn.
export function noteRows(notes, rect) {
  let lo = Infinity, hi = -Infinity
  for (const n of notes ?? []) {
    lo = Math.min(lo, n.note ?? 60)
    hi = Math.max(hi, n.note ?? 60)
  }
  if (hi < lo) lo = hi = 60

  const top  = rect.y + 1
  const room = Math.max(1, rect.h - 2)
  const span = hi - lo
  const h    = Math.max(1, Math.min(4, room / (span + 1)))
  const up   = note => span ? (note - lo) / span : 0.5

  return {h,
    yOf: note => top + (room - h) * (1 - up(note)),
    noteAt: y => span ? clamp(Math.round(lo + (1 - (y - top - h / 2) /
      Math.max(1, room - h)) * span), lo, hi) : lo}
}
