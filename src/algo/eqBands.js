// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// What an EQ's bands are, for both halves of one: the class that declares the
// face and the view that draws it.
//
// One hue per band, and everything belonging to that band wears it -- its dot in
// the graph, its own response curve, its column of controls and the three ports
// under the column.  So a number typed in a column and a dot dragged in the
// graph read as the same band without either saying which it is.
//
// Hand-picked rather than stepped round the wheel: eight even steps land three
// of them in the muddy greens, and these are what stay apart on a dark
// background.  Voice hues start at 190 and step 40 (see ui/voiceColor.js), so a
// band and a voice can collide -- they are told apart by weight instead, a
// band's curve being the thin one and a voice's the filled one.
const HUES = [15, 42, 70, 150, 190, 235, 275, 320]

// How many bands an EQ has unless its class says otherwise (see audio/EQ.js)
export const BANDS = 8


// Band `i` of `n`, off a table written for BANDS of them: sampled at
// i * (len - 1) / (n - 1), so the first band and the last are always the ENDS of
// the table and the rest step evenly between them.
//
// Which is what makes a four-band EQ the same instrument as an eight-band one
// rather than the first half of it: the colors still run orange to pink, and the
// default frequencies still span the audible range (see audio/EQ4.js).  `blend`
// is what "between two entries" means for the kind of thing in the table -- a
// hue interpolates, a frequency does it geometrically, a filter type picks.
export function spread(list, i, n, blend) {
  const p = 1 < n ? i * (list.length - 1) / (n - 1) : 0
  const k = Math.min(Math.floor(p), list.length - 2)

  return blend(list[k], list[k + 1], p - k)
}


// Whole degrees, so a face file holds a color a human can read -- and exactly
// the table's own value wherever the count is the table's length
export const bandHue = (i, n = BANDS) =>
  Math.round(spread(HUES, i, n, (a, b, f) => a + (b - a) * f))

export const bandColor = (i, n = BANDS, alpha = 1, light = 62) =>
  `hsla(${bandHue(i, n)}, 80%, ${light}%, ${alpha})`


// How many bands the component in hand HAS, which is the only thing anything
// outside the class may go by: an EQ4 is the same ports and the same views with
// fewer of them, so a count taken from the constant would draw, edit and save
// bands that are not there.
export const bandCount = inputs => {
  let n = 0
  while (inputs?.[`type${n}`]) n++
  return n
}
