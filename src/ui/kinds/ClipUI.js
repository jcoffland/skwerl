// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {KINDS} from '../../engine/kinds/index.js'
import T from '../theme.js'

// How a clip is DRAWN on a lane, and which editor opens it.  One class per
// kind, keyed by the same name `engine/kinds/` uses.
//
// Two files and not one, because they belong to different sides.  What a clip
// HOLDS and what it is WORTH is the engine's -- the worker imports it to play a
// lane, and a canvas painter has no business in that bundle.  What it LOOKS
// like is the UI's and needs the painters.  The kind NAME is the
// join, and `test/lanescomp.js` checks it from both ends.
//
// Each answers these questions:
//
//   view     the fields it draws FROM, read off a clip
//   body     draw one pass of the clip's content into its rect
//   overlay  ...and whatever of it can be grabbed, drawn once per REPETITION
//   editor   the panel component that opens when the block is opened
//   Edit     the gestures it is edited with where it lies, if any, and what
//            they are handed: `editHost`, `mapOf`, `drawn`
//
// The split between body and overlay is the repetition, and the kind knows
// which side it falls on: a curve's body repeats per PIXEL inside `samples`, so
// it is drawn once for the whole rect, while a point is drawn at its own t and
// has to be laid down again in every copy.  Walking the repetitions is the
// view's.
//
// A painter reads the fields its own `view(clip)` hands over and nothing else,
// so the block on a lane and the ghost on the pointer are drawn from the same
// fields by the same code.  They were not: the ghost built a lane carrying
// `points` alone, so a sample or a pattern being dragged previewed as an empty
// curve and then landed as something else again (Joseph, 2026-09-20).
//
// `view` is HERE and not on the engine's half, where it started: what a painter
// reads is the painter's own business, and only up here can it reach what the UI
// knows -- the library's picture of a file, and how many beats a bar is.


export class ClipUI {
  static kind   = 'clip'
  static editor = null

  // Where under a clip its editor is opened: the clip itself, unless the kind
  // keeps its content under a key of its own (see panels/Lanes.vue)
  static payload = []

  // The GESTURES a clip of this kind is edited with where it lies on a lane --
  // the same ones its editor has (see ui/editor/ItemEdit.js) -- or null where
  // a double-click opening the editor is all it offers, as a sample's is (see
  // ui/lanes/LaneStack.vue).
  static Edit = null

  // Whether its values are held a dot's radius clear of a stacked row's top
  // and bottom, so a point at either is whole (see Lane.inset)
  static inset = false

  // The narrowest repetition its overlay is still drawn in, in px.  A curve's
  // points are handles, and a handle a few px from the next one is nothing to
  // grab; notes and steps are what the clip IS, and a clip drawn empty because
  // its loop is short reads as one with nothing in it.
  static minRep = 6

  // ...what they ask of the stack beyond what every kind does: a curve's grid,
  // a pattern's snap in beats
  static editHost(stack) {return {}}

  // ...where its items are on a lane, as the gestures' map (see ItemEdit):
  // `lane` the clip's geometry, `spec` what the stack was handed for it
  static mapOf(lane, spec) {return null}

  // ...and what its painter is handed while they are at work: the drag's
  // working list, and what is selected
  static drawn(edit, i) {return {}}

  // ...and a list they committed, as the clip stores it: as drawn, but for a
  // curve, drawn over 0..1 of a length it keeps in bars (see CurveUI.view)
  static stored(clip, items) {return items}

  // The fields `body`, `overlay` and `handles` read, as a flat bag.  `ctx` is
  // what the clip cannot say for itself: `beats` is how many beats a bar is,
  // which is the song's and not the clip's.
  static view(clip, ctx) {return {}}

  // What the clip HOLDS, in two halves by how it repeats: `body` is drawn once
  // across the clip and folds its own repeats per pixel, `overlay` is drawn at
  // its own t and so once per repetition (see ui/lanes/LaneStack).
  static body(ctx, {rect}) {
    ctx.fillStyle = T.clipBody
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h)
  }

  static overlay(ctx, view) {}

  // ...and what can be GRABBED in it, drawn only where it can be: the panel's
  // own clips, not the face and not the clip on the pointer.  Split from `overlay` because the two were one method --
  // content for a note clip, handles for a curve -- so the face could draw a
  // note clip's notes only by drawing a curve's breakpoints with them (Joseph,
  // 2026-09-23).
  static handles(ctx, view) {}


  // How long a loaded file is, IN BARS.  Usually the payload says -- a curve
  // carries its length, a MIDI pattern its loop -- so this hands the question
  // straight to the engine half, and is here for the kind whose answer is in
  // the file itself rather than in anything read out of it.
  static async barsOf(uri, load, {beats = 4, bpm = 120} = {}) {
    return KINDS[this.kind]?.barsOf(load, beats) ?? 1
  }


  // A library file as this kind's payload, or null where the file is not one.
  //
  // The READING lives here and not on the engine's half, because it is I/O and
  // that half is imported by the worker to play a lane.  A curve and a sequence
  // are JSON; a MIDI file and a sample are binary, and asking the registry for
  // json on either throws on the first byte -- `MThd` is not valid JSON
  // (Joseph, 2026-09-20).  A caller deciding which to use would be the switch
  // this design exists to delete, so the kind decides.
  //
  // `song` is what `barsOf` is handed, for a payload whose length depends on
  // the bar: a MIDI file's loop is a whole number of them.
  static async read(uri, song) {return null}

  // ...and the other way: which entry of the library's writers a clip of this
  // kind is SAVED by, handed the clip as its data (see engine/mediaSave.SAVABLE).
  // Null where there is none yet.  The Lanes clip menu sent every clip out as a
  // curve, so a sample was written as an empty `.skwerl-curve` (Joseph,
  // 2026-09-23); a kind with no writer is now refused rather than written as
  // something it is not.
  static save = null

  // ...and what that writer is handed: the clip, unless the kind's file is
  // something made FROM the clip
  static saveData(clip) {return clip}


  // The clip with its content emptied and its placement kept, or null where
  // emptying means nothing -- a sample IS its file (see LanesEditor.resetLane)
  static clear(clip) {return null}


  // Where a position in the clip's content, 0..1 of one time round, falls in
  // the units its editor draws a play head in -- or -1 for an editor that keeps
  // its own (see panels/Lanes.vue)
  static headOf(clip, phase, beats) {return -1}
}


// How long a clip's CONTENT is, in bars -- the same rule the lane specs place a
// block by (see LanesEditor.laneSpecs).  `bars` is the content and `len` is how
// much lane it covers; they are equal until a clip is trimmed or repeated.

// A kind with no painter here.  It draws NOTHING rather than guessing: the
// block's frame, its name strip and its repeat boundaries are the view's and go
// down either way, so an unknown clip is still a visible, selectable, movable
// block -- just an empty one.  The same bargain `ClipKind.UnknownKind` makes.
export class BlankUI extends ClipUI {}
