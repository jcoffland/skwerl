// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {KINDS} from '../../engine/kinds/index.js'
import {barsOf, offOf} from '../../engine/clips.js'
import {Lane, sampleBuf} from './Lane.js'
import {CurveUI}    from './curve/CurveUI.js'
import {NoteUI}    from './note/NoteUI.js'
import {SeqUI}    from './seq/SeqUI.js'
import {SampleUI}    from './sample/SampleUI.js'
import {BlankUI}    from './ClipUI.js'

// The UI half of every kind, by the name a clip carries (see ClipUI.js),
// and the one way a clip is drawn anywhere but the lane editor.


// A clip's CONTENT drawn into `rect`: its kind's painter, the body once and
// what sits at its own t once per repetition, and nothing that can be grabbed.
//
// The one way a clip is drawn anywhere but the lane editor itself -- the Lanes
// face, the clip on the pointer, the library's preview, a Curve's own face --
// so a clip looks the same wherever it is shown.  The library drew every kind
// with drawing of its own, and a curve, a pattern and a sequence each looked
// one way there and another on a lane (Joseph, 2026-09-23).
//
// `spec` is what the view knows: what `clipSpec` makes of a clip, or only a
// kind and its painter's fields where there is no clip -- a Curve's shape.
// `buf` is scratch the caller keeps between draws, and the one used comes back.
export function drawClip(ctx, spec, rect, {hue, bipolar = false, logTime = false,
    buf} = {}) {
  const lane  = new Lane({rect, view: FULL, axis: spec.axis ?? {start: 0, end: 1},
    points: spec.points, notes: spec.notes, from: spec.from, peaks: spec.peaks,
    audio: spec.audio, beats: spec.beats, repeat: spec.repeat,
    loop: spec.loop, logTime})
  const paint = uiOf(spec.kind)
  const arg   = {lane, rect, hue, bipolar}

  buf = sampleBuf(rect.w, buf)
  paint.body(ctx, {...arg, buf, beats: spec.beats})

  // Translated rather than re-mapped, the axis being affine in exactly that
  // coordinate (see Lane.reps)
  const first = lane.xOf(0)

  for (const k of lane.repeat ? lane.reps(Math.min(2, paint.minRep)) : [0]) {
    ctx.save()
    if (k) ctx.translate(lane.xOf(k) - first, 0)
    paint.overlay(ctx, arg)
    ctx.restore()
  }

  return buf
}

// The whole of a clip's axis across its rect, and 0..1 up it: none of these
// views zooms (see ui/lanes/LaneStack, whose window is the same -- its host
// moves each lane's axis instead)
const FULL = {t0: 0, t1: 1, v0: 0, v1: 1}


// What a view needs to DRAW one clip, in the clip's own units: which painter,
// what that painter reads, the window its content repeats over, and how far
// along that the clip runs.  WHERE it goes on the view -- its `span` -- is the
// view's own business and is not in here.
//
// One place, so the panel and the face draw a clip the same way.  The face drew
// every lane as Automation drew its curves -- the lane's value, sampled across
// the song -- so a sample or a note clip was a line along the bottom and a gap
// was the held value (Joseph, 2026-09-23).
//
// `key` is how the fetch tracks this clip's bag, which is what lets a sample
// block draw the audio that went to the DSP rather than a likeness of the file
// (see engine/MediaResolve.bagKey).  `rate` is what the file's frames are
// counted in, which is the one thing a painter cannot work out for itself.
export function clipSpec(c, {key, beats = 4, bpm = 120, rate = 48000} = {}) {
  const paint = uiOf(c.kind)
  // How long ONE TIME ROUND of the content is, asked of the kind: a sample's
  // is its document's loop and is not on the clip, a pattern's or a curve's
  // its own loop (see clips.barsOf).  What repeats is that loop, so the axis
  // runs in its units and the view folds into it (see Lane.fold).
  const bars  = barsOf(c, beats)
  const o     = offOf(c, beats) / bars   // INTO the content -- see clips.offOf

  return {
    // What it HOLDS, which is what draws it and what opens it.  Absent on a
    // curve, as the format has it.
    kind:   c.kind,
    // A flat line, for a kind with no points: what the gap after it holds
    points: FLAT,
    // ...and exactly the fields its painter reads.  ONE answer, shared with
    // the ghost, so a clip looks the same being dragged as it does once dropped
    ...paint.view(c, {beats, key, bpm, rate}),
    name:   c.name,
    bars,
    loop:   {from: o, to: o + 1},
    axis:   {start: o, end: o + c.len / bars},
    // It repeats when the slice it shows CROSSES a boundary, not merely when it
    // is longer than its content: a clip started part-way into one (`off`)
    // reaches the next boundary before it is a whole content long, and drew
    // neither the line nor the points past it until it was (Joseph,
    // 2026-09-19).
    repeat: 1 + 1e-9 < c.len / bars,
  }
}

const FLAT = [{t: 0, v: 0}, {t: 1, v: 0}]


const UIS = {
  curve:  CurveUI,
  note:   NoteUI,
  seq:    SeqUI,
  sample: SampleUI,
}

export const CURVE = CurveUI
export const BLANK = BlankUI

// How to draw a clip of this kind.  No kind at all is a curve, which is what
// every clip written before kinds existed is.
export const uiOf = kind =>
  kind == undefined ? CurveUI : UIS[kind] ?? BlankUI


// The painter for a LIBRARY kind, or null -- which is what a lane asks when a
// file is dropped on it.  The engine's half says which media each kind is made
// of, so that mapping is written once (see ClipKind.takes).
export const uiForMedia = media => {
  const k = Object.values(KINDS).find(k => k.takes.includes(media))
  return k ? uiOf(k.kind) : null
}
