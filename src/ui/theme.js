// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {soloColor, accent, PHOSPHOR} from './voiceColor.js'

// Every colour an editor, a lane and a clip is drawn in, in one place to edit
// (Joseph, 2026-09-29/30; docs/Clip_Kinds.md): the Lanes panel and face, the
// clip editors, the piano roll, the step and sample editors, their rulers and
// the library's preview -- canvas and CSS alike.  Nothing in ui/kinds/,
// ui/lanes/ or ui/editor/ writes a colour of its own (test/theme.js).
//
// The CSS half is the same tokens: every one that is a plain colour is set on
// the page at startup as a custom property, `barInk` as `--bar-ink` (see
// applyTheme), so a Stylus rule reads `var(--bar-ink)`.
//
// What is drawn in a phosphor FAMILY -- a curve, a waveform, a sequence -- is a
// function of the family's hue, since the same view is a Curve's cyan and a
// Map's gold (see voiceColor.js).  A note is the piano roll's own blue, so a
// pattern is the same colour on a lane as in the editor.
//
// Where two editors drew one thing two ways, the Lanes panel's look won
// (Joseph, 2026-09-30).

// Cyan's line is turned toward blue: dark cyan reads as grey-green
const LINE_HUE = {[PHOSPHOR.cyan]: 198}

// Named once where two things are to be the same colour
const PLOT   = '#222'   // a row, and what is behind the lane headers
const FRAME  = '#000'      // round a clip, and round a lane's header
const EDITOR = '#020202'   // behind the roll and the sequence
const RANGE  = 'rgba(90, 150, 200, 0.25)'     // a span picked, a clip in hand
const RANGE_EDGE = 'rgba(130, 190, 240, 0.9)' // ...and round it
const AMBER  = '#ffd24a'   // a cue, and a scale's root
const PICKED = '#7ab8ff'   // a note selected


const T = {
  // --- the stack ------------------------------------------------------------
  plot:       PLOT,                    // a row's background
  rowEdge:    '#222',                  // the line between two rows
  // White OVER the plot rather than a grey of its own: a grey is a step above
  // one background only, and with the plot lightened to #222 the fine grid was
  // two levels over it -- there, and invisible (Joseph, 2026-10-01)
  grid:       'rgba(255, 255, 255, 0.07)',  // the time and value grid...
  gridMajor:  'rgba(255, 255, 255, 0.16)',  // ...and its heavy lines
  zero:       '#556',                  // the middle of a bipolar lane
  hold:       'rgba(0, 0, 0, 0.45)',   // past the end of a curve that holds
  loop:       'rgba(255, 204, 51, 0.09)',   // the transport's loop region
  gap:        'rgba(255, 255, 255, 0.22)',  // what a lane holds between clips
  off:        'rgba(24, 24, 24, 0.6)', // washed over a lane or clip switched off
  cursor:     '#666',                  // another view's pointer
  head:       '#fff',                  // the play head, in every editor
  bar:        '#141414',               // a scroll bar's track...
  thumb:      '#4a4a4a',               // ...and its thumb
  axisText:   '#888',                  // the axis labels
  scaleText:  '#aaa',                  // the value scale's
  hoverText:  '#888',                  // the corner readout

  // --- the label column -------------------------------------------------------
  gutter:     PLOT,                    // behind the headers, where an indent bares it
  label:      '#141414',               // a lane with no color of its own
  labelOn:    '#1d2530',               // ...selected
  labelEdge:  FRAME,                   // the border round each
  labelInk:   '#ccc',                  // its name
  fold:       '#777',                  // the [+]/[-] box
  foldHot:    '#ddd',                  // ...under the pointer
  groupInk:   '#999',                  // a group's name, where it has no color
  drop:       '#4a9eff',               // round a lane being dragged
  strip:      '#5ccacb',               // a lane's clips in little, no color
  // How far up from the dark a lane's own color is mixed: plain, selected,
  // and a group's band
  labelTint:  0.6,
  labelTintOn: 0.9,
  groupTint:  0.7,
  // The ink on a lane's color, dark on a light one and light on a dark one
  inkDark:    '#111',
  inkLight:   '#eee',
  // The swatches a lane's color is picked from (see LanesEditor.editLane):
  // far enough apart that neighbouring lanes can be told apart at a glance
  // (Joseph, 2026-09-27)
  palette: [
    '#DA0007', '#8D39FF', '#018607', '#00AEC9', '#9AFD04', '#FF7FD2', '#6E004E',
    '#FFA827', '#010099', '#887169', '#00493D', '#4F2500', '#00FED1', '#BEB8FF',
    '#96B579', '#C300BB', '#1D67A4', '#230040', '#DFB3B4', '#FEF58E', '#4F425C',
    '#A57D01', '#FC7464', '#3A836F', '#830005', '#A37CB5', '#2C4F00', '#A0E2FF',
  ],

  // --- clips ------------------------------------------------------------------
  clipBody:   'rgba(0, 0, 0, 0.3)',    // under what a clip holds
  clipHead:   'rgba(255, 255, 255, 0.13)',  // its header, on a lane with no color
  clipHeadOn: 'rgba(90, 150, 200, 0.55)',   // ...selected
  clipTint:   0.6,                     // the lane's color in the header...
  clipTintOn: 0.9,                     // ...selected
  clipStack:  0.6,                     // ...over another clip's header...
  clipWash:   'rgba(255, 255, 255, 0.14)', // ...and lighter for each layer
  clipName:   '#ddd',                // the name on it
  clipFrame:  FRAME,                   // round the whole clip...
  clipFrameOn: '#eee',               // ...selected
  clipEdge:   'rgba(255, 255, 255, 0.35)',  // round a sample's region...
  clipEdgeOn: RANGE_EDGE,              // ...picked
  repeat:     'rgba(0, 0, 0, 0.65)', // a repeat boundary, under...
  repeatDash: 'rgba(255, 255, 255, 0.85)',  // ...its dashes
  ghost:      RANGE,                   // a clip not put down yet...
  ghostFrame: RANGE_EDGE,              // ...and its frame
  cut:        'rgba(255, 180, 120, 0.95)',  // where Cut would cut

  // --- what is in them, in the family `hue` -----------------------------------
  line:       hue => soloColor(LINE_HUE[hue] ?? hue, 1, 25),  // a curve's line
  fill:       hue => soloColor(hue, 0.18),       // ...under it
  point:      hue => soloColor(hue),             // its points
  bend:       hue => accent(hue),                // its bend handles
  dotOn:      '#000',                  // a point or bend hovered or selected
  handle:     hue => soloColor(hue, 1, 75),      // a point's Bezier handles
  wave:       hue => soloColor(hue, 0.7),        // a sample's waveform...
  waveFill:   hue => soloColor(hue, 0.28),       // ...its band, drawn large
  steps:      hue => soloColor(hue, 0.85),       // a sequence's events
  band:       hue => soloColor(hue, 0.08),       // a band select...
  bandEdge:   hue => soloColor(hue, 0.5),        // ...and its edge

  // --- the editors' chrome: rulers, spans, heads ------------------------------
  ruler:      '#1a1a1a',               // behind a ruler
  rulerBeat:  '#2a2a2a',               // a beat's tick...
  rulerBar:   '#4a4a4a',               // ...a bar's, labelled...
  rulerBarDim: '#333',                 // ...and not
  rulerText:  '#999',                  // the numbers
  rulerEdge:  '#333',                  // under a ruler
  songStrip:  '#0d0d0d',               // the loop strip's ground...
  songEdge:   '#2e2e2e',               // ...its line...
  songOn:     '#5a4a1e',               // ...the whole song, looping...
  songOff:    '#1b1b1b',               // ...and not...
  loopOn:     '#ffcc33',               // ...a loop, on...
  loopOff:    '#555',                  // ...and off
  readout:    'rgba(0, 0, 0, 0.8)',    // a readout's box...
  readoutInk: '#ddd',                  // ...and its words
  clipLoop:   '#ffb000',               // a clip's own loop, its flags and edges
  range:      RANGE,                   // a span of time picked...
  rangeEdge:  RANGE_EDGE,              // ...and its ends
  headWash:   'rgba(255, 255, 255, 0.12)',  // the step under the head
  cue:        AMBER,                   // where a step lands, or a cue mark
  cueWash:    'rgba(255, 210, 74, 0.18)',
  fade:       '#e8c15c',               // a region's fade
  startEdge:  '#0f0',                  // a Sampler's start...
  endEdge:    '#f00',                  // ...and end
  marker:     '#bbbb00',               // an input shown on a plot
  valueBox:   'rgba(0, 0, 0, 0.75)',   // a value readout on a lane...
  valueInk:   '#fff',                  // ...its number...
  valueCount: '#9cf',                  // ...and how many it is for

  // --- the piano roll -----------------------------------------------------------
  editorBg:   EDITOR,                  // behind the roll and the sequence
  rowWhite:   '#2a2a2a',               // a white key's row...
  rowBlack:   '#232323',               // ...a black key's...
  rowWhiteOff: '#171717',              // ...off the scale
  rowBlackOff: '#131313',
  rowLine:    '#191919',               // between rows...
  rowLineC:   '#111',                  // ...and at each C
  gridSnap:   '#464646',               // the snap an edit lands on...
  gridBeat:   '#5a5a5a',               // ...the beat...
  gridBar:    '#7a7a7a',               // ...the bar
  notes:      '#4a9eff',               // a note, on a lane as in the editor...
  noteOn:     PICKED,                  // ...selected
  noteOff:    '#2d5c8a',               // ...off the scale...
  noteOffOn:  '#4e7cad',               // ...and selected
  noteEdge:   FRAME,                   // round a note...
  noteEdgeOn: '#fff',                  // ...selected...
  noteChance: '#6fa8dc',               // ...dashed, where it may not play
  noteName:   '#eaf4ff',               // the name on a note
  noteCap:    '#6aa8e0',               // the top of a value bar...
  noteCapOn:  '#cfe6ff',               // ...selected
  keyBg:      '#000',                  // behind the keys
  keyWhite:   '#e6e6e6',
  keyBlack:   '#1a1a1a',
  keyInkWhite: '#555',                 // a key's name, on white...
  keyInkBlack: '#999',                 // ...and on black...
  keyInkLit:  '#000',                  // ...and lit
  keyRoot:    AMBER,                   // the scale's root...
  keyScale:   '#2ecc71',               // ...and the rest of it
  exprBg:     '#181818',               // the expression lane under the roll
  exprEdge:   '#000',
  exprLabel:  '#666',

  // --- the sample editor's scale ------------------------------------------------
  scaleBg:    '#191919',
  scaleEdge:  '#333',
  scaleTick:  '#444',
  scaleTickDim: '#2c2c2c',
  scaleInk:   '#666',
  scaleInkDim: '#555',
  scaleInkOn: '#777',

  // --- the library's preview ------------------------------------------------------
  previewGrid:  '#1b252b',
  previewGridMajor: '#2f4149',
  previewFill:  'rgba(92, 202, 203, 0.16)',
  previewLine:  '#5ccacb',
  previewDir:   '#567',                // the folder a file is in

  // --- the chrome round every editor: its bars, fields and buttons (CSS) ----------
  canvasBg:   '#000',                  // behind an editor's canvas
  barBg:      '#111',                  // a toolbar...
  barEdge:    '#333',                  // ...its line...
  barInk:     '#ccc',                  // ...what is written on it...
  barLabel:   '#aaa',                  // ...its labels...
  barDim:     '#777',                  // ...and its readouts
  barRule:    '#444',                  // between groups on a bar
  button:     '#2e2e2e',
  buttonEdge: '#444',
  buttonHot:  '#3a3a3a',               // under the pointer
  buttonOn:   '#10242c',               // switched on...
  buttonOnEdge: '#00ccff',
  buttonOnInk: '#9ef',
  field:      '#1a1a1a',               // a select or an input...
  fieldEdge:  '#3a3a3a',
  fieldInk:   '#e0e0e0',
  focus:      '#4a9eff',               // ...with the keys
  record:     '#a33',                  // recording...
  recordEdge: '#c55',
  dirty:      '#d5b45c',               // unsaved
  empty:      '#555',                  // where there is nothing to show
  busy:       'rgba(0, 0, 0, 0.4)',    // over a plot still loading...
  busyInk:    '#ccc',                  // ...and how far it has got
  faceTool:   '#9cf',                  // a tool drawn on a face...
  faceToolHot: '#fff',                 // ...under the pointer
  faceToolShadow: '#000',
  faceName:   '#7aa',                  // what a face has loaded, and its bank

  // --- the Lanes face on the graph --------------------------------------------
  face:       '#000',                  // behind the lanes
  faceZero:   '#333',                  // the middle of a bipolar Curve
}

export default T


// Every plain colour as a custom property on the page, `--kebab-name`, so the
// Stylus side reads the same tokens (see base.styl, and the `style` of every
// editor)
export function applyTheme(root = document.documentElement) {
  for (const [k, v] of Object.entries(T))
    if (typeof v == 'string')
      root.style.setProperty('--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), v)
}
