// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {selTables, toolModes} from '../../editor/tools.js'

// What a selection of notes can be transformed BY, as the toolbar that drives
// it and the keys that reach it.  One list, so a command is stated once: the
// glyph, the two words beside it, the key that runs it, and the method on the
// editor that applies it (see ui/kinds/note/NoteEditor.vue).
//
// Every one of them acts on THE SELECTION, ELSE THE WHOLE PATTERN, which is
// Live's rule and worth copying: none of these needs a target chosen first,
// and there is no per-command scope UI to explain.
//
// `label` is the glyph, `name` the words: a menu of sentences is a menu nobody
// reads, and a menu of glyphs alone is a puzzle (see ui/barTools.js).  `icon`,
// a lucide name, is drawn in place of the glyph where there is one.
const TOOLS = [
  {label: 'Q', name: 'Quantize',  key: 'q', fn: 'quantize',
    hint: 'starts onto the snap grid'},
  {label: '≈', name: 'Humanize', fn: 'humanize', icon: 'PersonStanding',
    hint: 'nudge timing and velocity a little'},
  // Not the obvious Ctrl-L, which sets the loop from a time selection, nor
  // Ctrl-T, which the browser keeps for a new tab and never hands over
  // (Joseph, 2026-10-06): G, for glue
  {label: '⇥', name: 'Legato',    key: 'g', fn: 'legato',
    hint: 'each runs to the next'},
  // The ONE way to double: the selected time again after itself, else the
  // pattern and its loop.  It was three -- this, a Duplicate of the selected
  // notes and a Duplicate time button (Joseph, 2026-10-06).  Not `⧉`, which
  // the bank cluster uses for duplicating a BANK.
  {label: '×2', name: 'Duplicate', key: 'd', fn: 'double',
    hint: 'the selected time again after itself, else the whole pattern'},
  {label: '⋈', name: 'Join',      key: 'j', fn: 'join', icon: 'Merge',
    hint: 'events that touch or overlap into one'},
  {label: '✂', name: 'Chop',      key: 'e', fn: 'chop',
    hint: 'split at every grid line'},
  {sep: true},
  {label: '↕', name: 'Invert',   fn: 'invert',
    hint: 'mirror the pitches about the middle'},
  {label: '↔', name: 'Reverse',  fn: 'reverse',  hint: 'mirror the timing',
    icon: 'Repeat'},
]

export default TOOLS


// The same commands by the key that runs them, for the editor's keyboard.
// Ctrl carries them, so this is only asked once Ctrl is down.
export const BY_KEY =
  Object.fromEntries(TOOLS.filter(t => t.key).map(t => [t.key, t]))


// ...and what the LEFT BUTTON does, in the roll's words (see
// ui/editor/tools.toolModes).  The keys still audition and the expression
// row still writes values whichever it is.
export const MODES = toolModes({
  point: 'drag selects, double-click writes an event',
  time:  'drag selects a span of time, every pitch in it',
  draw:  'click writes an event, drag either way sizes it',
  cut:   'click splits at the snap, Alt where the pointer is',
})


// The expression lanes the strip under the roll offers, in the order it offers
// them: what each is called, its glyph, and what a note that has never been
// given one rests at.  `chance` is 1 -- a note plays unless you say otherwise
// -- and everything else is 0 but velocity.
export const EXPRS = [
  {id: '',       name: 'None',      icon: 'ban'},
  {id: 'vel',    name: 'Vel',       icon: 'signal',         def: 0.8},
  {id: 'pres',   name: 'Press',     icon: 'hand-pointer-o', def: 0},
  {id: 'glide',  name: 'Glide',     icon: 'line-chart',     def: 0},
  {id: 'chance', name: 'Chance',    icon: 'random',         def: 1},
  {id: 'range',  name: 'Vel range', icon: 'arrows-v',       def: 0},
]

export const EXPR_DEF = Object.fromEntries(EXPRS.map(l => [l.id, l.def ?? 0]))


// The tool dropdown, where a mode's PLACE in the list is the digit that picks
// it -- stated here and nowhere else
export const MODE_SEL = selTables(MODES, (m, i) => i + 1)
export const EXPR_SEL = selTables(EXPRS)
