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

export const BANDS = 8

export const bandHue = i => HUES[i % HUES.length]

export const bandColor = (i, alpha = 1, light = 62) =>
  `hsla(${bandHue(i)}, 80%, ${light}%, ${alpha})`
