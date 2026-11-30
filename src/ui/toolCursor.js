// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What the pointer LOOKS like under each tool, as a cursor the browser can use.
//
// The CSS set has no eraser, no scissors and no pencil -- `cell` and
// `crosshair` were standing in for them, which says "something happens here"
// and not WHAT (Joseph, 2026-09-19).  So these are the toolbar's own glyphs,
// drawn as tiny SVGs and handed over as data URIs.
//
// Drawn white with a dark outline rather than flat white: a cursor crosses a
// lane's background, its clips and its curve, and one colour disappears against
// one of them.  The pair reads on all three.
//
// The hotspot is stated per cursor and matters: an eraser rubs out what is
// under its CORNER, a pencil draws from its tip, and scissors cut on the line
// between the blades.  A cursor whose hotspot is wrong is a tool that acts a
// few pixels from where it looks.

// `#` has to survive as a literal in the data URI, so the whole document goes
// through encodeURIComponent ONCE -- writing %23 by hand and then encoding that
// gives %2523, which is not a colour and leaves no cursor at all (Joseph,
// 2026-09-19).
// Lucide's own 24x24 geometry, drawn into a 20px cursor.  Copied from the
// icons the toolbar renders (node_modules/@lucide/vue) rather than drawn by
// hand: the pointer and the button it came from have to be the same picture, and
// an approximation of a glyph reads as a different glyph (Joseph, 2026-09-19).
const svg = body =>
  `url('data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" ` +
    `viewBox="0 0 24 24">` +
    `<g fill="none" stroke="#000" stroke-width="4" stroke-linejoin="round" ` +
    `stroke-linecap="round" opacity="0.6">${body}</g>` +
    `<g fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" ` +
    `stroke-linecap="round">${body}</g></svg>`)}')`

// Lucide `eraser`, `pencil` and `scissors`, path for path.  Each is drawn twice
// by `svg` above -- once fat and dark for the halo, once thin and white over it.
const ERASER =
  '<path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 ' +
  '2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21"/>' +
  '<path d="m5.082 11.09 8.828 8.828"/>'

const PENCIL =
  '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-' +
  '1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>' +
  '<path d="m15 5 4 4"/>'

const SCISSOR =
  '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>' +
  '<path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/>' +
  '<path d="M14.8 14.8 20 20"/>'

// `x y` after the URI is the hotspot, and the keyword after that is what a
// browser that will not take an image falls back to.
// The hotspots are in the 20px cursor, so they are lucide's 24-grid scaled by
// 20/24: the eraser rubs out under its low corner, the pencil draws from its
// tip, and the scissors cut where the blades cross.
export const CURSORS = {
  erase: `${svg(ERASER)} 4 17, cell`,
  draw:  `${svg(PENCIL)} 2 18, crosshair`,
  cut:   `${svg(SCISSOR)} 8 10, col-resize`,
  // Time has a real one already: ew-resize IS the double arrow, and a drawn
  // copy of it would only be a worse version of what the platform ships
  time:  'ew-resize',
}
