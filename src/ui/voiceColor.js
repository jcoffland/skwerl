// One hue per voice, shared by every view that draws a whole voice domain: the
// Scope's traces, the filter response, the shaper curves, a modulated knob's
// ring.  Voice 0 lands on the cyan those views used back when they only ever
// drew one, so a mono patch looks exactly as it did.
//
// The sounding voice is the bright one -- full alpha and a heavier line -- and
// the rest are faint behind it.  Drawing order does the rest: newest last.
//
// The PHOSPHOR is the family a view is drawn in, the way a scope tube is one
// color: cyan unless a face element says otherwise (Joseph, 2026-09-03).  An
// envelope reads green and a distortion, shaper or map reads gold, so which
// component you are looking at is answered before you read the shape.
// Cyan is 192 because that IS #00ccff, the color every one-curve plot in the
// app already draws (see soloColor).
export const PHOSPHOR = {cyan: 192, green: 140, gold: 42}


// The family a face element is drawn in: `hue` on the entry, cyan by default
export const elHue = ui => PHOSPHOR[ui?.hue] ?? PHOSPHOR.cyan


// A component's family, by NAME, for a view that draws the component rather
// than one element of it -- the panel editor, which builds its own entries and
// has no face entry to read.  A panel is the same component at another size, so
// it has to come out the same color; the face is still where the family is
// declared, and this is what reads it back.
export const compFam = comp => comp?.ui?.find(el => el.hue)?.hue


// The family at its brightest: what a plot with ONE curve to draw uses, where
// there are no voices to tell apart and the trace is the picture.
export const soloColor = (fam = PHOSPHOR.cyan, alpha = 1, light = 50) =>
  `hsla(${fam}, 100%, ${light}%, ${alpha})`


// Voices fan out either side of the family hue -- 0, +1, -1, +2, -2 ... -- and
// not around the wheel, so the family survives whichever voice is sounding: a
// green component that went magenta on its fourth note would be saying nothing.
// Each lap of eight lands between the last one's, which is what keeps sixteen
// of them apart.
const SPREAD = 18
const SIDES  = 8

export const voiceHue = (vo, fam = PHOSPHOR.cyan) => {
  const k = vo % SIDES
  return (fam + Math.ceil(k / 2) * (k % 2 ? SPREAD : -SPREAD) +
    ((vo / SIDES) | 0) * SPREAD / 2 + 720) % 360
}

export const voiceColor = (vo, alpha = 1, light = 62, fam) =>
  `hsla(${voiceHue(vo, fam)}, 75%, ${light}%, ${alpha})`


// The mark drawn ON a family's own curve -- a curvature handle, an operating
// point -- which has to be the one thing there that is not the family.  A fixed
// rotation rather than a color each: for cyan it comes out at #ffaa00, the amber
// those marks have always been.
export const accent = (fam = PHOSPHOR.cyan) => `hsl(${(fam + 210) % 360}, 100%, 50%)`


// ...and the family lit UP, for whatever the pointer is on: still the family,
// so a hover says "this one" without saying anything else (see curveLane.HOT,
// which is the other half of it)
export const hotColor = (fam = PHOSPHOR.cyan) => soloColor(fam, 1, 72)


// The pen one voice is drawn with.  Views that plot a curve share this so a
// voice reads the same wherever it appears.
export const voicePen = (ctx, vo, live, fam) => {
  ctx.strokeStyle = voiceColor(vo, live ? 1 : 0.45, 62, fam)
  ctx.lineWidth   = live ? 1.5 : 1
  ctx.lineJoin    = 'round'
}


// A NOTE's fill, plain and selected: the piano roll's, and what a note clip on a
// lane is drawn in, so a pattern is the same blue wherever it is shown (Joseph,
// 2026-09-23; see ui/rollDraw.js, curvePaint.paintNotes)
export const NOTECOL = ['#4a9eff', '#7ab8ff']
