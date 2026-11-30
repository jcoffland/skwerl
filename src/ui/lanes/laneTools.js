// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {selTables} from '../editor/tools.js'

// The same five on an AUTOMATION lane, where the material is CLIPS.  Same
// digits, same glyphs, same verbs -- what changes is only what they are aimed
// at, so nothing about the roll has to be learned twice (Joseph, 2026-09-19).
//
// `time` has no meaning on a lane of clips and is not dropped for it: the
// digit that picks a tool is its PLACE in the list, so leaving a hole would
// move every tool after it and the two editors would answer different keys.
// It selects across lanes instead, which is what a time range is here.
export const CLIP_MODES = [
  {id: 'point', name: 'Pointer', cursor: 'default', icon: 'mouse-pointer',
    hint: 'drag selects, double-click writes a clip'},
  {id: 'time',  name: 'Time',    cursor: 'col-resize', icon: 'arrows-h',
    hint: 'drag a span of time across every lane'},
  {id: 'draw',  name: 'Draw',    cursor: 'crosshair', icon: 'pencil',
    hint: 'click writes a clip'},
  {id: 'erase', name: 'Erase',   cursor: 'cell', icon: 'eraser',
    hint: 'click deletes the clip under it'},
  {id: 'cut',   name: 'Cut',     cursor: 'col-resize', icon: 'scissors',
    hint: 'click splits a clip at the snap, Alt where the pointer is'},
]


export const CLIP_SEL = selTables(CLIP_MODES, (m, i) => i + 1)
