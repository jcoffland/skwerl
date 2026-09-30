import {soloColor, accent, NOTECOL, PHOSPHOR} from './voiceColor.js'

// Every colour a lane and a clip is drawn in, in one place to edit (Joseph,
// 2026-09-29): the Lanes panel, the Lanes face, a Curve and the clip editors,
// which all draw with ui/curvePaint.js and ui/clipPaint.js.
//
// What is drawn in a phosphor FAMILY -- a curve, a waveform, the steps -- is a
// function of the family's hue, since the same view is a Curve's cyan and a
// Map's gold (see voiceColor.js).  A note is the piano roll's own blue, so a
// pattern is the same colour on a lane as in the editor; that one is edited in
// voiceColor.NOTECOL.

// Cyan's line is turned toward blue: dark cyan reads as grey-green
const LINE_HUE = {[PHOSPHOR.cyan]: 198}

// Named once where two things are to be the same colour
const PLOT  = '#141414'    // a row, and what is behind the lane headers
const FRAME = '#111'       // round a clip, and round a lane's header


export default {
  // --- the stack ------------------------------------------------------------
  plot:       PLOT,                    // a row's background
  rowEdge:    '#222',                  // the line between two rows
  grid:       '#242424',               // the time and value grid...
  gridMajor:  '#3a3a3a',               // ...and its heavy lines
  zero:       '#556',                  // the middle of a bipolar lane
  hold:       'rgba(0, 0, 0, 0.45)',   // past the end of a curve that holds
  loop:       'rgba(255, 204, 51, 0.09)',   // the transport's loop region
  gap:        'rgba(255, 255, 255, 0.22)',  // what a lane holds between clips
  off:        'rgba(24, 24, 24, 0.6)', // washed over a lane or clip switched off
  cursor:     '#666',                  // another view's pointer
  head:       '#fff',                  // the play head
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
  clipName:   '#ddd',                  // the name on it
  clipFrame:  FRAME,                   // round the whole clip
  badge:      'rgba(0, 0, 0, 0.5)',    // the mode badge...
  badgeInk:   '#ddd',                  // ...and its letter
  repeat:     'rgba(0, 0, 0, 0.65)',   // a repeat boundary, under...
  repeatDash: 'rgba(255, 255, 255, 0.85)',  // ...its dashes
  stepLines:  'rgba(255, 255, 255, 0.08)',  // between a sequence's steps
  ghost:      'rgba(90, 150, 200, 0.25)',   // a clip not put down yet...
  ghostFrame: 'rgba(130, 190, 240, 0.9)',   // ...and its frame
  cut:        'rgba(255, 180, 120, 0.95)',  // where Cut would cut

  // --- what is in them, in the family `hue` -----------------------------------
  line:       hue => soloColor(LINE_HUE[hue] ?? hue, 1, 25),  // a curve's line
  fill:       hue => soloColor(hue, 0.18),       // ...under it
  point:      hue => soloColor(hue),             // its points
  bend:       hue => accent(hue),                // its bend handles
  dotOn:      '#000',                  // a point or bend hovered or selected
  handle:     hue => soloColor(hue, 1, 75),      // a point's Bezier handles
  wave:       hue => soloColor(hue, 0.7),        // a sample's waveform
  steps:      hue => soloColor(hue, 0.85),       // a sequence's steps
  notes:      NOTECOL[0],              // a pattern's notes (see above)
  band:       hue => soloColor(hue, 0.08),       // a band select...
  bandEdge:   hue => soloColor(hue, 0.5),        // ...and its edge

  // --- the Lanes face on the graph --------------------------------------------
  face:       '#000',                  // behind the lanes
  faceZero:   '#333',                  // the middle of a bipolar Curve
}
