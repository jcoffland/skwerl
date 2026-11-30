// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A list of {id, name, icon} as the tables a Select wants (see
// components/Select.vue).  Two of these sit on the roll's bar and the play
// mode's is a third, so the four lines are written once.
export const selTables = (list, hint) => ({
  choices: list.map(m => m.id),
  labels:  Object.fromEntries(list.map(m => [m.id, m.name])),
  icons:   Object.fromEntries(list.map(m => [m.id, m.icon])),
  hints:   hint && Object.fromEntries(list.map((m, i) => [m.id, hint(m, i)])),
})


// What the LEFT BUTTON does, which is a mode and not a command: picking one
// changes what a drag IS rather than doing anything (see docs/Mouse_Input.md,
// Tools).  Its place in this list is the digit that picks it, so the label
// carries the number and the key needs no table of its own.
//
// The same five in every editor on the base (see ui/editor/ItemEdit.js); each
// says what they do to what IT holds -- a note, a point.
//
// Only the content reads the mode: the ruler still zooms, the gutter still
// scrolls, and every modifier means what it means everywhere -- middle pans,
// right removes, Alt ignores the snap.
export const toolModes = hint => [
  {id: 'point', name: 'Pointer', cursor: 'default', icon: 'mouse-pointer',
    hint: hint.point},
  // `time` still, the id a stored tool is: SELECT is what it is called, a span
  // of time being what it selects (Joseph, 2026-10-06)
  {id: 'time',  name: 'Select',  cursor: 'text', icon: 'i-cursor',
    hint: hint.time},
  {id: 'draw',  name: 'Draw',    cursor: 'crosshair', icon: 'pencil',
    hint: hint.draw},
  {id: 'erase', name: 'Erase',   cursor: 'cell', icon: 'eraser',
    hint: 'click deletes, drag sweeps'},
  {id: 'cut',   name: 'Cut',     cursor: 'col-resize', icon: 'scissors',
    hint: hint.cut},
]


// What a span of TIME can be done to, as against what the items in it can be:
// these move time itself, which nothing else in an editor does.  On the
// toolbar, acting on the Select span, else on the time the selection covers
// -- they were a menu on the right button inside a span, and nothing on
// screen said so (Joseph, 2026-10-06).  `icon` is a lucide name, else `label`
// a glyph, as the commands have it (see noteTools).  Duplicating
// it is the editor's one Duplicate (see noteTools, CurveEditor.double).
export const TIME_TOOLS = [
  {fn: 'loopToSel',     label: '↔',
    title: 'Set the loop to the selected time (Ctrl-L)'},
  {fn: 'deleteTime',    icon: 'FoldHorizontal',
    title: 'Delete the selected time, closing the gap'},
  {fn: 'insertTime',    icon: 'UnfoldHorizontal',
    title: 'Insert as much time as is selected, at its start'},
]
