// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {selTables} from '../../editor/tools.js'

// What the pointer does in the WAVE editor.  Here rather than in that file for
// the same reason every other tool list is: one statement of the glyph, the
// name and the digit that picks it, and one dropdown drawn from it (see
// ui/kinds/sample/SampleEditor.vue).
export const SAMPLE_MODES = [
  {id: 'pointer', name: 'Pointer', icon: 'mouse-pointer',
    hint: 'move a region by its header, drag its edges, click to select'},
  // Marking a stretch of time out is a TOOL and not the thing the pointer does
  // when it is doing nothing else: it has its own set of commands, and while it
  // is in hand a drag cannot also mean "move that region" (Joseph, 2026-09-22).
  {id: 'range',   name: 'Select',  icon: 'i-cursor',
    hint: 'drag out a stretch of time, then act on it from the toolbar'},
  {id: 'cut',     name: 'Cut',     icon: 'scissors',
    hint: 'click splits a region where the pointer is, Alt off the snap'},
  {id: 'fade',    name: 'Fade',    icon: 'sort-amount-asc',
    hint: 'drag an end for its length, a middle to bend it'},
  {id: 'gain',    name: 'Gain',    icon: 'arrows-v',
    hint: 'drag the wave up or down'},
  {id: 'pitch',   name: 'Pitch',   icon: 'music',
    hint: 'drag up or down to shift it'},
  // TIME, not Stretch: it is everything about when the audio plays, the slide
  // as much as the stretch (Joseph, 2026-10-01).  The id stays: it is what a
  // stored tool choice says.
  {id: 'stretch', name: 'Time',    icon: 'arrows-h',
    hint: 'drag an edge to stretch it, the middle to slide the audio under it'},
]


// What the pointer IS in each of them, which is three answers and not a
// boolean: a VALUE tool takes the whole drag for its own parameter, RANGE marks
// a stretch of time out, and the rest leave the drag to the regions themselves.
// Stated here so the view and the editor cannot disagree about it.
export const SAMPLE_VALUE = new Set(['gain', 'pitch', 'stretch'])
export const SAMPLE_GRIP  = new Set(['', 'pointer', 'stretch'])

export const SAMPLE_SEL = selTables(SAMPLE_MODES, (m, i) => i + 1)
