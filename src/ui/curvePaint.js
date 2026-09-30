import {sampleCurve, handleMode} from '../algo/CurveShape.js'
import {voicePen} from './voiceColor.js'
import T          from './laneTheme.js'
import {HR, CR, BR, handleAt, segAnchor, segMidVisible} from './curveLane.js'
import {SEQ_MODES} from '../engine/seqData.js'
import {paintBox, paintVLine} from './Canvas.js'

// How a lane is DRAWN, and nothing else: every function here takes a context, a
// rect and a lane, and paints one layer of the picture.
//
// Split that way because a stack of lanes is ONE picture, not a row of them.  The
// grid, the loop region, the cursor and the play head run the full height of the
// canvas and are drawn once; only the shape itself, its points and its axis
// labels are per lane.  Drawing them per lane is what cut the picture into boxes,
// clipped a band select at every lane boundary, and did the same work N times for
// one result (see ui/LaneView.vue).
//
// A caller maps its own grid positions to pixels and hands them over.  In a stack
// the vertical lines land on the same x in every lane -- that is what a shared
// time axis MEANS -- so mapping them once and drawing them N times is the whole
// saving, and a painter that mapped them itself could not have it.

export const TICKS = [0, 0.25, 0.5, 0.75, 1]   // labelled axis marks


// Labelled marks across a VISIBLE range: 1, 2 or 5 times a power of ten, the
// largest step that still keeps them `minPx` apart.  The value axis used to
// draw the fixed fifths above, which are fractions of the whole shape -- so
// zooming in dropped them one at a time until an axis had none left, and what
// survived was spread by the shape's length rather than by the zoom (Joseph,
// 2026-09-20).
export function axisTicks(lo, hi, px, minPx = 26) {
  const range = hi - lo
  if (!(0 < range) || !(0 < px)) return []

  const want = range / Math.max(1, Math.floor(px / minPx))
  const mag  = Math.pow(10, Math.floor(Math.log10(want)))
  const mul  = want / mag
  const step = (mul <= 1 ? 1 : mul <= 2 ? 2 : mul <= 5 ? 5 : 10) * mag

  const out = []
  // Rounded as it goes: stepping by 0.1 eight times lands on 0.7999999999 and
  // the label reads that way at any precision the formatter asks for
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + 1e-9; i++)
    out.push(+(i * step).toFixed(10))

  return out
}
export const SB    = 9                         // scrollbar thickness (px)
const FONT    = '10px sans-serif'
// How wide a corner readout is taken to be.  It is right-aligned text, so its
// real width is not known until it is measured -- and this is what has to be put
// BACK when the next frame writes a different one, so it is a fixed box wide
// enough for the longest of them (see paintHover).
const READOUT = 200


// The plot's own background.  Over the BOX rather than the rect: in a stack the
// space between two lanes belongs to the lanes, so the picture runs through it.
export function paintPlot(ctx, box) {
  ctx.fillStyle = T.plot
  ctx.fillRect(box.x, box.y, box.w, box.h)
}


// A CLIP's own chrome: the frame that says where it starts and stops, the name
// strip along its top, and a dashed line at every repeat boundary inside it.
//
// The frame is what makes a lane of clips readable at all -- the plot runs edge
// to edge and a gap looks exactly like a flat stretch of curve without it (see
// paintGaps, which is the other half of the same answer).
//
// The dashes are where the shape starts over.  They are drawn from the LANE's
// own repetitions rather than from a count, so a clip trimmed off its content
// origin still shows them where the curve actually restarts (see
// curveLane.Lane.reps).
// The header sits in the ROW GAP, above the plot: over the plot it would share
// its pixels with the points, and a grip that has to be aimed between points is
// not a grip (Joseph, 2026-09-19).
export const CLIP_BAR = 11        // what a header wants, in px

// What a lane or a clip switched off is washed with: still there to read,
// plainly not playing (see ui/LaneView, ui/Curve)
export const OFF = T.off

// A lane's cell in the gutter beside the stack: the box that folds it and its
// name, wrapped to as many lines as the row has room for.  Drawn with the rows
// and from the same scroll, so the two cannot come apart -- they were HTML
// beside the canvas, which the browser scrolled a frame or more ahead of it
// (Joseph, 2026-09-24).  A lane in a group is indented by `indent`.
export const FOLD_W = 16          // the fold box's share of the cell, in px

// A lane's COLOR, where it has one: '#rrggbb' mixed `a` of the way up from the
// dark it is drawn over, so a pale one and a deep one both read as a tint and
// not as a light switched on -- and the ink that reads on top of that
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const tintOf = (hex, a) => rgbOf(hex).map(c => Math.round(20 + (c - 20) * a))
const css    = ([r, g, b]) => `rgb(${r}, ${g}, ${b})`
const inkOn  = ([r, g, b]) => 140 < 0.299 * r + 0.587 * g + 0.114 * b
  ? T.inkDark : T.inkLight

export function paintLabel(ctx, full, {text, hint, on, drop, off, hot, color,
  folded, indent = 0, group, last}) {
  const tint = color && tintOf(color, on ? T.labelTintOn : T.labelTint)

  // A lane in a group is its whole cell indented, flush with the group's band
  // on the right, and sits on the group's header, which runs down the indent
  // to its last lane (Joseph, 2026-09-29)
  const cell = {x: full.x + indent, y: full.y, w: full.w - indent, h: full.h}
  if (indent) paintBox(ctx, {...full, w: indent},
    fillOf(groupTint(group), group?.on), T.labelEdge, last ? 'lb' : 'l')

  labelCell(ctx, cell, tint, on, last)
  if (off) ctx.globalAlpha = 0.4

  // The name, or what the lane drives where it has none -- drawn alike, since
  // either is what the lane is called
  const name = text || hint || ''
  const fold = tint ? inkOn(tint) : hot ? T.foldHot : T.fold
  const ink  = tint ? inkOn(tint) : T.labelInk

  // Folded, the row is its clips' headers, which shrink with the lane: one
  // line down its middle, in what font it has room for
  if (folded) paintLine(ctx, cell, true, name, lineFont(cell.h), fold, ink)
  else {
    paintFold(ctx, cell.x + 4, cell.y + 5, false, fold)

    // ...a line at a time
    const n = Math.max(1, Math.floor((cell.h - 8) / LINE_H))

    ctx.font         = '11px sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillStyle    = ink
    wrapText(ctx, name, cell.w - FOLD_W - 4, n).forEach((line, k) =>
      ctx.fillText(line, cell.x + FOLD_W, cell.y + 5 + LINE_H * k))
  }

  endCell(ctx, cell, drop)
}


// A stack of lanes in little: a row per lane, a line per clip where it sits,
// in its lane's color -- `rows` of {color, spans: [{x0, x1, off}]} in px.  A
// shape per clip would be a few pixels of squiggle; what says what the stack
// IS is the arrangement.  The library's picture of a Lanes, and a group's band
// (see components/MediaPreview, ui/LaneView).
export function paintStrips(ctx, rect, rows) {
  const rh = rect.h / Math.max(1, rows.length)
  const lw = Math.max(1, Math.min(4, Math.round(rh / 3)))

  rows.forEach(({color, spans}, i) => {
    const y = Math.round(rect.y + i * rh + (rh - lw) / 2)
    ctx.fillStyle = color ?? T.strip

    for (const s of spans) {
      ctx.globalAlpha = s.off ? 0.35 : 1
      ctx.fillRect(s.x0, y, Math.max(1, s.x1 - s.x0 - 1), lw)
    }
  })

  ctx.globalAlpha = 1
}


// ...and a GROUP's, in the band over its first lane: its fold box and its
// name, in its color
export function paintGroup(ctx, cell, {text, on, drop, off, hot, color,
  folded, last}) {
  const tint = groupTint({color, on})

  labelCell(ctx, cell, tint, on, last)
  if (off) ctx.globalAlpha = 0.4

  const ink = tint ? inkOn(tint) : hot ? T.foldHot : T.groupInk
  paintLine(ctx, cell, folded, text || 'Group', 'bold 11px sans-serif',
    ink, ink)

  endCell(ctx, cell, drop)
}


// A group's color as its header is tinted with, and as its lanes sit on it
const groupTint = g =>
  g?.color && tintOf(g.color, g.on ? T.labelTintOn : T.groupTint)


// A cell's background and its border -- one plain one, where a dark top and a
// lighter right read as a bevel (see Canvas.paintBox) -- clipped to it until
// endCell.  The `last` cell in the column closes it along its bottom.
function labelCell(ctx, cell, tint, on, last) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(cell.x, cell.y, cell.w, cell.h)
  ctx.clip()

  // Its top and sides: the cell below it draws the line under it, so two
  // stacked cells have one between them and not two
  paintBox(ctx, cell, fillOf(tint, on), T.labelEdge, last ? 'trbl' : 'trl')
}


const fillOf = (tint, on) => tint ? css(tint) : on ? T.labelOn : T.label


// A cell that is one line: its fold box and `text` down its middle
function paintLine(ctx, cell, folded, text, font, fold, ink) {
  paintFold(ctx, cell.x + 4, cell.y + (cell.h - 9) / 2, folded, fold)

  ctx.font         = font
  ctx.textBaseline = 'middle'
  ctx.fillStyle    = ink
  ctx.fillText(wrapText(ctx, text, cell.w - FOLD_W - 4, 1)[0] ?? '',
    cell.x + FOLD_W, cell.y + cell.h / 2 + 1)
}


function endCell(ctx, cell, drop) {
  ctx.globalAlpha = 1
  if (drop) paintBox(ctx, cell, null, T.drop)
  ctx.restore()
}


// The label column's own buttons: under the last label, one that adds a lane;
// in the corner above them all, one that folds every lane and group and one
// that opens them, each in a rounded box (Joseph, 2026-09-30).  Where each is
// comes from here for drawing it and for what a press is on (see
// ui/LaneView.gutterAt); `hot` is the part under the pointer.
export const ADD_H = 18           // the add button's row, under the last label
const BTN     = 17                // the add button's square, in px...
const SIGN    = 9                 // ...and the + in it
const ALL_BTN  = 15               // the corner's pair, a bit smaller...
const ALL_SIGN = 7
const BTN_GAP  = 6                // ...and between them

// The add button's square, centred in its row
export function addBox(cell) {
  return {part: 'add', x: Math.round(cell.x + (cell.w - BTN) / 2),
    y: Math.round(cell.y + (cell.h - BTN) / 2), w: BTN, h: BTN}
}

// ...and the corner's pair, - and +, centred in the corner
export function allBoxes(cell) {
  const s = ALL_BTN
  const x = Math.round(cell.x + (cell.w - 2 * s - BTN_GAP) / 2)
  const y = Math.round(cell.y + (cell.h - s) / 2)

  return [{part: 'foldAll', x, y, w: s, h: s},
    {part: 'openAll', x: x + s + BTN_GAP, y, w: s, h: s}]
}


export function paintAdd(ctx, cell, hot, off) {
  const r = addBox(cell)

  if (off) ctx.globalAlpha = 0.4
  paintSign(ctx, r, SIGN, true, hot && !off ? T.foldHot : T.fold)
  ctx.globalAlpha = 1
}


export function paintAllFolds(ctx, cell, hot) {
  for (const r of allBoxes(cell)) {
    const ink = hot == r.part ? T.foldHot : T.fold

    ctx.strokeStyle = ink
    ctx.lineWidth   = 1
    ctx.beginPath()
    ctx.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 3)
    ctx.stroke()
    paintSign(ctx, r, ALL_SIGN, r.part == 'openAll', ink)
  }
}


// A + or a - `n` px across, in the middle of the square `r`: both odd, so the
// sign has a middle pixel and lands on whole ones
function paintSign(ctx, r, n, plus, ink) {
  const x = r.x + (r.w - n) / 2, y = r.y + (r.h - n) / 2
  const m = (n - 1) / 2

  ctx.fillStyle = ink
  ctx.fillRect(x, y + m, n, 1)
  if (plus) ctx.fillRect(x + m, y, 1, n)
}


// - open, + folded, in the 9px square at `x, y` -- with no box round it
// (Joseph, 2026-09-29)
function paintFold(ctx, x, y, folded, ink) {
  x = Math.round(x)
  y = Math.round(y)

  ctx.fillStyle = ink
  ctx.fillRect(x + 2, y + 4, 5, 1)
  if (folded) ctx.fillRect(x + 4, y + 2, 1, 5)
}


const LINE_H = 13

// The font a line `h` px tall has room for: 11px down to 8
const lineFont = h =>
  `${Math.max(8, Math.min(11, Math.floor(h) - 2))}px sans-serif`


// `text` broken at spaces into at most `n` lines `w` px wide, the last one cut
// short where the rest does not fit
function wrapText(ctx, text, w, n) {
  const out = []
  let line  = ''

  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (!line || ctx.measureText(next).width <= w) line = next
    else {
      out.push(line)
      line = word
    }
  }

  if (line) out.push(line)
  if (n < out.length) out.splice(n - 1, Infinity, out.slice(n - 1).join(' '))

  return out.map(l => fitText(ctx, l, w))
}


// ...one line held to `w`, cut with an ellipsis where it is longer
function fitText(ctx, s, w) {
  if (ctx.measureText(s).width <= w) return s
  while (s && w < ctx.measureText(s + '…').width) s = s.slice(0, -1)
  return s + '…'
}


// A clip's MODE badge, at the right of its header: the letter of what its body
// shows and edits, clicked to cycle (see ui/clipPaint.ClipPaint.modes).  Held
// clear of the header's right end, which is the trim's.  Null where the header
// has no room for one beside a name.
const BADGE_W = 12

export const badgeOf = bar => 40 <= bar.w && 8 <= bar.h
  ? {x: bar.x + bar.w - BADGE_W - 6, y: bar.y + 1, w: BADGE_W, h: bar.h - 2}
  : null


export function paintClip(ctx, lane, rect, head, {name, on, badge, color} = {}) {
  const bar  = head ?? {x: rect.x, y: rect.y, w: rect.w, h: 0}
  const bx   = badge ? badgeOf(bar) : null
  const tint = color && tintOf(color, on ? T.clipTintOn : T.clipTint)

  // Wherever the shape comes round INSIDE the clip -- the loop's own wrap and
  // the curve's, whichever of them is a jump (see curveLane.Lane.bounds).  The
  // edges are the frame's, which is why nothing is drawn at either end.
  const bounds = lane?.bounds(6) ?? []     // none for a clip that is not placed

  // The frame reaches a pixel past the clip's end, so a clip starting where
  // this one stops draws its left edge on this one's right: one line between
  // the two and not two (Joseph, 2026-09-29)
  const box = {x: rect.x, y: bar.y, w: rect.w + 1, h: rect.y + rect.h - bar.y}

  ctx.save()
  ctx.beginPath()
  ctx.rect(box.x, box.y, box.w, box.h)
  ctx.clip()

  // The header first, and the boundaries below it: over the header a line
  // crosses the name and the badge (Joseph, 2026-09-29).
  // On the pixel grid the frame round it is on
  paintBox(ctx, bar, tint ? css(tint)
    : on ? T.clipHeadOn : T.clipHead)

  if (name && 24 < bar.w && 6 < bar.h) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(bar.x + 2, bar.y, (bx ? bx.x : bar.x + bar.w) - bar.x - 4, bar.h)
    ctx.clip()
    ctx.fillStyle    = tint ? inkOn(tint) : T.clipName
    ctx.font         = '9px sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(name, bar.x + 3, bar.y + bar.h / 2 + 0.5)
    ctx.restore()
  }

  ctx.beginPath()
  for (const u of bounds) {
    const x = Math.round(lane.xOf(u)) + 0.5
    ctx.moveTo(x, rect.y)
    ctx.lineTo(x, rect.y + rect.h)
  }

  // Dark under, white dashes over -- so the gaps in the dash are a colour of
  // their own rather than whatever is behind them.  A 28% white dash over a lit
  // phosphor line is the same colour as the line, so the boundary disappeared
  // exactly where the curve crossed it, which is where it is worth reading.
  ctx.lineWidth   = 1
  ctx.strokeStyle = T.repeat
  ctx.setLineDash([])
  ctx.stroke()

  ctx.strokeStyle = T.repeatDash
  ctx.setLineDash([3, 3])
  ctx.stroke()
  ctx.setLineDash([])

  // The mode badge, on the header
  if (bx) {
    ctx.fillStyle = T.badge
    ctx.fillRect(bx.x, bx.y, bx.w, bx.h)
    ctx.fillStyle    = T.badgeInk
    ctx.font         = '9px sans-serif'
    ctx.textAlign    = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(badge, bx.x + bx.w / 2, bx.y + bx.h / 2 + 0.5)
  }

  // The frame round the whole of it: header and body (Joseph, 2026-09-29)
  paintBox(ctx, box, null, T.clipFrame)

  ctx.restore()
}


// A note pattern as a block on a lane: one bar per note, laid along the time
// axis at the pitch it sounds.
//
// Not a piano roll.  A lane is a few dozen pixels tall and the editor is where
// a note is aimed at; what this has to say is WHERE the notes are and roughly
// how high, so the block reads as the pattern it is rather than as an empty box
// with a name on it.
//
// The pitch range is the pattern's OWN, not 0..127: a bass part and a hi-hat
// would otherwise both draw as a line a couple of pixels from the edge.  One
// note, or a chord all on one pitch, sits in the middle.
// `beats` is how long the pattern is, so a note's time can be put on an axis
// that runs in the CONTENT's own 0..1.  Without it a note at beat 1 drew a
// whole content-length to the right and the block came out empty (Joseph,
// 2026-09-20).
//
// INSIDE the lines: a pixel in from the rect on every side, which is where a
// clip's frame is drawn, and a pixel in from each end of every note so that two
// in a row read as two.  Laid out to the rect's own edges, the lowest note and
// the first and last sat ON the frame, and a run of notes was one bar (Joseph,
// 2026-09-23).
export function paintNotes(ctx, lane, rect, hue, beats) {
  const notes = lane.notes ?? []
  if (!notes.length || !(0 < beats)) return

  let lo = Infinity, hi = -Infinity
  for (const n of notes) {
    lo = Math.min(lo, n.note ?? 60)
    hi = Math.max(hi, n.note ?? 60)
  }

  const top  = rect.y + 1
  const room = Math.max(1, rect.h - 2)
  const span = hi - lo
  const h    = Math.max(1, Math.min(4, room / (span + 1)))

  // Height up the rows, 0..1 -- and the middle for a pattern on ONE pitch,
  // which is what the comment above always said and the arithmetic did not
  const up = note => span ? (note - lo) / span : 0.5

  // The piano roll's own blue, so a pattern is the same colour on a lane as in
  // the editor it is opened in
  ctx.fillStyle = T.notes

  for (const n of notes) {
    if (!lane.inLoop(n.t / beats)) continue

    const x0 = Math.round(lane.xOf(n.t / beats))
    const x1 = Math.round(lane.xOf((n.t + Math.max(0, n.dur ?? 0)) / beats))
    const y  = top + (room - h) * (1 - up(n.note ?? 60))

    ctx.globalAlpha = 0.35 + 0.65 * Math.min(1, n.vel ?? 0.8)
    ctx.fillRect(x0 + 1, y, Math.max(1, x1 - x0 - 2), h)
  }

  ctx.globalAlpha = 1
}


// A step pattern as a block on a lane: one bar per step that sounds, as tall as
// the value the clip is SHOWING (see ClipPaint.modes) -- velocity, or another
// value over a ghost of the velocity, since which steps sound at all is what
// the rest is read against (see ui/SeqRow.render).  The empty steps are left
// empty rather than drawn at zero height, so the pattern reads as a rhythm and
// not as a solid bar.
//
// Drawn at its own t, so it is laid down once per REPETITION by the view.  No
// play region to leave steps out of: a sequence's steps ARE its loop (see
// docs/BeatSeq_Clips.md).
export function paintSteps(ctx, lane, rect, hue) {
  const seq = lane.seq
  const n   = Math.max(1, seq?.steps | 0)
  if (!seq?.vels?.length) return

  const vels = seq.vels
  const lens = seq.lens ?? []
  const gate = SEQ_MODES[0]
  const mode = SEQ_MODES.find(m => m.key == lane.mode) ?? gate
  const w    = lane.xOf(1 / n) - lane.xOf(0)
  const gap  = 3 <= w ? 1 : 0

  // Velocity is as wide as the step's length; any other value a whole step
  const bars = (vals, def, wide) => {
    for (let i = 0; i < n; i++) {
      const v = vals[i] ?? def
      if (!(0 < v) || !(0 < vels[i])) continue

      const x0 = lane.xOf(i / n)
      const x1 = wide ? x0 + w - gap : lane.xOf((i + (lens[i] ?? 1)) / n)
      const h  = Math.max(1, v * rect.h)
      const bw = Math.max(1, Math.min(x1 - x0, w))

      ctx.fillRect(x0, rect.y + rect.h - h, bw, h)
    }
  }

  ctx.fillStyle = T.steps(hue)

  if (mode != gate) {
    ctx.globalAlpha = 0.3
    bars(vels, gate.default, false)
    ctx.globalAlpha = 1
  }

  bars(seq[mode.key] ?? [], mode.default, mode != gate)
}


// Where each step starts, faintly, on a clip whose steps are edited in place: a
// rest draws nothing, so without these there is nothing to aim a click at.
// Only while they are far enough apart to read as lines.
export function paintStepLines(ctx, lane, rect) {
  const n = Math.max(1, lane.seq?.steps | 0)
  if (lane.xOf(1 / n) - lane.xOf(0) < 6) return

  ctx.strokeStyle = T.stepLines
  ctx.lineWidth   = 1
  ctx.beginPath()

  for (let i = 1; i < n; i++) {
    const x = Math.round(lane.xOf(i / n)) + 0.5
    ctx.moveTo(x, rect.y)
    ctx.lineTo(x, rect.y + rect.h)
  }

  ctx.stroke()
}


// A sample as a block on a lane: its peaks, mirrored about the middle.
//
// From the PEAKS and not the samples: a clip a few hundred pixels wide over a
// file of millions of them would be a million reads a frame, and the peaks are
// what every other waveform in the app is drawn from (see ui/WaveformPlot.vue,
// engine/mediaPreview.js).  A clip with none yet -- the fetch has not landed --
// draws nothing, which is the same bargain every other kind makes.
//
// Through the lane's own fold, exactly as a curve is: a clip longer than its
// content REPEATS the file, and one trimmed plays a window into it.  Drawn
// straight across the rect instead, a clip dragged out to five bars showed one
// waveform stretched over all five while the repeat lines said otherwise
// (Joseph, 2026-09-20).
//
// `ts` is the folded position of every column (see curveLane.Lane.phases), and
// a column covers the stretch between its own position and the next -- so what
// it shows is the extreme over that stretch, not one sample out of the middle
// of it.  A column that spans a repeat boundary wraps, and takes the near side.
// Each column the extremes of EVERYTHING it covers (see curveLane.Lane.cover),
// so a sample repeated faster than the pixels can follow stays itself, smaller,
// and becomes a solid band once one time round is less than a pixel.
//
// Zoomed in past the envelope -- a pixel covering less than what one of its
// columns resolves (see clipPaint.DocAudio.grain) -- the extremes are of the
// SAMPLES the pixel covers, and past one sample a
// pixel it is a line through them, with a dot on each once they are far enough
// apart to see (Joseph, 2026-09-30).  From `lane.audio`, where the audio was
// sent (see clipPaint.DocAudio); the envelope alone where it was not.
// Short of this many of the envelope's columns a pixel, the frames themselves
// are read: a column taken whole at a pixel's edge reaches past it, and over
// only one or two that reach IS the picture -- spikes a pixel apart.  No more
// than FINE_MAX frames a pixel, though, which is the cost of a long file.
const FINE_COLS = 4
const FINE_MAX  = 1024

export function paintWave(ctx, lane, rect, hue) {
  const pk   = lane.peaks
  const cols = (pk?.length ?? 0) >> 1          // interleaved min/max PAIRS
  const au   = lane.audio
  if (cols < 2 && !au) return

  // How many frames of one time round a pixel covers: the axis is in time
  // rounds (see clipPaint.clipSpec)
  const fpp = au ? Math.abs(lane.uAt(1) - lane.uAt(0)) * au.over : Infinity
  if (fpp < 1) return paintSamples(ctx, lane, rect, hue, 1 / fpp)

  const fine = cols < 2 || au && fpp < Math.max(au.grain,
    Math.min(FINE_COLS * au.grain, FINE_MAX))
  const mid  = rect.y + rect.h / 2
  const amp  = rect.h / 2
  let whole  = null
  ctx.fillStyle = T.wave(hue)

  // The extremes over intervals of 0..1 of the content
  const range = ivs => {
    const out = [0, 0]

    for (const [p0, p1] of ivs) {
      const a = Math.min(cols - 1, Math.floor(p0 * cols))
      const b = Math.min(cols, Math.max(a + 1, Math.ceil(p1 * cols)))

      for (let i = a; i < b; i++) {
        if (pk[i * 2] < out[0])     out[0] = pk[i * 2]
        if (out[1] < pk[i * 2 + 1]) out[1] = pk[i * 2 + 1]
      }
    }

    return out
  }

  // ...or of the frames themselves, where a column is wider than a pixel
  const frames = ivs => {
    const out = [0, 0]
    for (const [p0, p1] of ivs) au.range(p0, p1, out)
    return out
  }

  const ext = fine ? frames : range

  for (let px = 0; px < rect.w; px++) {
    const cov = lane.cover(px, px + 1)
    const [lo, hi] = cov ? ext(cov) : whole ??= ext(lane.round())

    const y0 = mid - hi * amp
    const y1 = mid - lo * amp

    ctx.fillRect(rect.x + px, y0, 1, Math.max(0.5, y1 - y0))
  }
}


// ...zoomed in so far that a frame is `ppf` pixels: a line through what plays
// at every pixel -- which, the samples being at most a pixel apart, is the
// line through the samples -- filled to the middle, as the columns are from
// it, so the one turns into the other without a seam.  And a dot on each
// sample once they are DOT_PX apart.  Folded as the columns are, so a
// repeating clip repeats.
const DOT_PX = 4

function paintSamples(ctx, lane, rect, hue, ppf) {
  const au   = lane.audio
  const mid  = rect.y + rect.h / 2, amp = rect.h / 2
  const at   = px => au.frameAt(lane.fold(lane.uAt(px)))
  const y    = v => mid - v * amp
  const line = new Path2D

  for (let px = 0; px <= rect.w; px++) {
    const v = au.valueAt(at(px))
    if (px) line.lineTo(rect.x + px, y(v))
    else line.moveTo(rect.x, y(v))
  }

  const fill = new Path2D(line)
  fill.lineTo(rect.x + rect.w, mid)
  fill.lineTo(rect.x, mid)

  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = T.wave(hue)
  ctx.lineWidth   = 1
  ctx.fill(fill)
  ctx.stroke(line)
  if (DOT_PX <= ppf) {
    ctx.fillStyle = T.point(hue)

    // Where a whole frame falls between two pixels: a frame further on, and
    // not a fold back to the start of the time round
    for (let px = 0; px < rect.w; px++) {
      const f0 = at(px), f1 = at(px + 1), f = Math.ceil(f0)
      if (f1 <= f0 || f1 <= f) continue

      ctx.beginPath()
      ctx.arc(rect.x + px + (f - f0) / (f1 - f0), y(au.valueAt(f)), 1.5, 0,
        2 * Math.PI)
      ctx.fill()
    }
  }

  ctx.restore()
}


// What a lane is putting out where no clip is: the value the one before it left
// behind, drawn as the flat line it IS rather than left as empty plot.  Dimmer
// than curve, because it is not something that can be edited out there -- it is
// what the lane holds until the next clip starts.
export function paintGaps(ctx, lane, row, gaps) {
  if (!gaps?.length) return

  ctx.save()
  ctx.strokeStyle = T.gap
  ctx.lineWidth   = 1
  ctx.setLineDash([2, 2])
  ctx.beginPath()

  for (const g of gaps) {
    const y = Math.round(lane.yOf(g.v)) + 0.5
    ctx.moveTo(g.x0, y)
    ctx.lineTo(g.x1, y)
  }

  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
}


// Region markers: a vertical line with a triangle at the top, the way the wave
// editor marks a sample's start and end.  A START points right and an END
// points left, so a pair reads as the bracket it is, and each carries its own
// colour -- what a marker MEANS is not guessable from a line (Joseph,
// 2026-09-19).
// The flags live in a GUTTER above the plot, not over it: over the curve they
// sit exactly where a point near the top of the shape does, and the two fight
// for every press (Joseph, 2026-09-19).  A host that wants markers leaves
// `MARK_H` of top margin for them (see components/ClipEditor.margins).
export const MARK_H = 14          // the gutter, and the flag's grab height

export function paintMarkers(ctx, lane, rect, marks) {
  if (!marks?.length) return

  const top = rect.y - MARK_H

  ctx.save()
  ctx.beginPath()
  ctx.rect(rect.x - 10, top, rect.w + 20, rect.h + MARK_H)
  ctx.clip()

  for (const m of marks) {
    const at = lane.xOf(m.at)
    if (at < rect.x - 10 || rect.x + rect.w + 10 < at) continue

    // The LINE is snapped to a half pixel, which is what makes a 1px stroke
    // land on one pixel rather than smeared across two.  The FLAG is not: it is
    // a filled diagonal, and forcing its apex onto that same grid is what made
    // its edge climb in steps (Joseph, 2026-09-19).
    const x = Math.round(at) + 0.5
    const w = m.side == 'l' ? MARK_H * 0.8 : -MARK_H * 0.8

    ctx.strokeStyle = m.color
    ctx.fillStyle   = m.color
    ctx.lineWidth   = m.on ? 2 : 1

    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, rect.y + rect.h)
    ctx.stroke()

    // The flag, in the gutter, pointing INTO what it bounds
    ctx.beginPath()
    ctx.moveTo(at, top)
    ctx.lineTo(at + w, top)
    ctx.lineTo(at, top + MARK_H)
    ctx.closePath()
    ctx.fill()
  }

  ctx.restore()
}


// The one line between two rows.  The rows are contiguous and the same colour --
// which is what makes a stack read as one picture rather than a column of boxes
// -- so without this there is nothing at all to say where one lane ends and the
// next begins.  It used to be a CSS border on the element each lane had.
export function paintEdge(ctx, row) {
  const y = Math.round(row.y) + 0.5

  ctx.strokeStyle = T.rowEdge
  ctx.lineWidth   = 1
  ctx.beginPath()
  ctx.moveTo(row.x, y)
  ctx.lineTo(row.x + row.w, y)
  ctx.stroke()
}


// Beyond the curve's own end, where the window shows more than the curve covers.
// It has to LOOK different: the plot is drawn edge to edge through a clamped `t`,
// so out there it is a flat hold in exactly the colour and weight of real curve
// -- and a click lands on t=1 rather than adding a point.  Without this it reads
// as curve that refuses to be edited.  (A lane of clips never gets this: what
// it puts out past a clip is the gaps' answer -- see LaneView.renderScene.)
// Out to the ROW's edges and not the plot's: the pad at either end of a row is
// further past the curve still, so leaving it clear would draw a stripe of live
// lane where there is none (see curveLane.PADX).
export function paintHold(ctx, lane, box) {
  const a  = lane.axis
  const rx = box.x + box.w
  // Where the curve starts and ends on the row, or the far edge where the window
  // does not reach it at all
  const c0 = 0 < a.end   ? lane.xOf(0) : rx
  const c1 = a.start < 1 ? lane.xOf(1) : box.x

  ctx.fillStyle = T.hold
  if (a.start < 0) ctx.fillRect(box.x, box.y, c0 - box.x, box.h)
  if (1 < a.end)   ctx.fillRect(c1, box.y, rx - c1, box.h)
}


// The looped region, the width of the plot -- what shows the alignment when lanes
// are stacked under one ruler
export function paintLoop(ctx, box, x0, x1) {
  ctx.fillStyle = T.loop
  ctx.fillRect(x0, box.y, x1 - x0, box.h)
}


// Grid: minor first, so the heavier lines land on top of it.  Both run the full
// BOX: the pad at either end of the row has no t in it, so no vertical line
// lands there, but it is at the same v as the rest of the lane -- a value line
// stopping short of it would draw the pad as something other than the lane.
export function paintGrid(ctx, box, xs, ys) {
  for (const major of [false, true]) {
    ctx.strokeStyle = major ? T.gridMajor : T.grid
    ctx.lineWidth   = 1
    ctx.beginPath()

    for (const g of xs)
      if (!!g.major == major) {
        ctx.moveTo(g.x, box.y)
        ctx.lineTo(g.x, box.y + box.h)
      }

    for (const g of ys)
      if (!!g.major == major) {
        ctx.moveTo(box.x, g.y)
        ctx.lineTo(box.x + box.w, g.y)
      }

    ctx.stroke()
  }
}


// Zero line (mid) emphasized in bipolar mode.  The width of the box, as the
// value grid is: it is a value, and the pad is at the same one (see paintGrid).
export function paintZero(ctx, lane, box) {
  ctx.strokeStyle = T.zero
  ctx.beginPath()
  ctx.moveTo(box.x, lane.yOf(0.5))
  ctx.lineTo(box.x + box.w, lane.yOf(0.5))
  ctx.stroke()
}


// The shape: one sample per pixel, shared by the fill and the stroke.
//
// These were two loops, each calling tOf() and yOf() per pixel -- and each of
// THOSE built a fresh rect object.  Four allocations and two curve samples a
// pixel, per lane, on every frame of a drag: dragging the horizontal scroll bar
// redraws every lane, so a stack of them was producing garbage by the megabyte
// and stuttering on the collections.
// `ys` is the curve at each column and `top`/`bot` the most and least of it
// over what the column covers (see curveLane.Lane.envelope).  The line goes
// through `ys`; a column holding more of the curve than the line crosses there
// gets a bar from one extreme to the other -- so a shape repeated faster than
// the pixels can follow is drawn as the range it sweeps, not sampled into
// slower copies of itself.
export function paintCurve(ctx, lane, rect, ys, hue, bipolar, top, bot) {
  const n = ys.length - 1

  // Filled area between the curve and zero (bottom, or centre if bipolar), out
  // to whichever extreme of a column is further from it
  const yBase = lane.yOf(bipolar ? 0.5 : 0)
  const far   = px => !top ? ys[px]
    : Math.abs(bot[px] - yBase) < Math.abs(top[px] - yBase) ? top[px] : bot[px]

  ctx.beginPath()
  ctx.moveTo(rect.x, yBase)
  for (let px = 0; px <= n; px++) ctx.lineTo(rect.x + px, far(px))
  ctx.lineTo(rect.x + rect.w, yBase)
  ctx.closePath()
  ctx.fillStyle = T.fill(hue)
  ctx.fill()

  ctx.strokeStyle = T.line(hue)
  ctx.lineWidth   = 1.5
  ctx.lineJoin    = 'round'
  ctx.beginPath()
  ctx.moveTo(rect.x, ys[0])
  for (let px = 1; px <= n; px++) ctx.lineTo(rect.x + px, ys[px])

  // What the line crosses at a column runs half way to either neighbour
  for (let px = 0; top && px <= n; px++) {
    const l = (ys[Math.max(0, px - 1)] + ys[px]) / 2
    const r = (ys[Math.min(n, px + 1)] + ys[px]) / 2

    if (Math.min(l, r, ys[px]) - 1 <= top[px] &&
      bot[px] <= Math.max(l, r, ys[px]) + 1) continue

    ctx.moveTo(rect.x + px, top[px])
    ctx.lineTo(rect.x + px, bot[px])
  }

  ctx.stroke()
}


// Curvature handles, in the family's accent: they sit ON the curve, so they have
// to be the one thing there that is not its color.  Outlined and lit as a
// point is (see paintPoints).
export function paintBends(ctx, lane, hue) {
  const pts = lane.points
  const r   = CR * lane.handles

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    // Only what PLAYS: a point outside the loop window is part of the curve and
    // not part of what this clip does (see curveLane.Lane.inLoop)
    if (!segMidVisible(a, b) || !lane.inLoop(a.t)) continue

    const tm = segAnchor(a, b)
    paintDot(ctx, lane.xOf(tm), lane.yOf(sampleCurve(pts, tm)), r, T.bend(hue),
      hue, i === lane.hotBend)
  }
}


// One dot that can be taken hold of: filled, outlined in the line's color, and
// black -- not bigger, not ringed -- where the pointer is on it or it is
// selected (Joseph, 2026-09-29).  A curve's points and bends, and an
// envelope's handles.
export function paintDot(ctx, x, y, r, fill, hue, on) {
  ctx.fillStyle   = on ? T.dotOn : fill
  ctx.strokeStyle = T.line(hue)
  ctx.lineWidth   = 1
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 7)
  ctx.fill()
  ctx.stroke()
}


// Points, the grouped ones ringed and the one under the pointer lit
// As dots, lit where the pointer is on one or it is selected (see paintDot)
export function paintPoints(ctx, lane, hue, picked) {
  const pts = lane.points
  const r   = HR * lane.handles

  for (let i = 0; i < pts.length; i++) {
    if (!lane.inLoop(pts[i].t)) continue

    paintDot(ctx, lane.xOf(pts[i].t), lane.yOf(pts[i].v), r, T.point(hue), hue,
      i === lane.hotPoint || i === lane.selected || picked?.has(i))
  }
}


// ...and the selected point's Bezier handles, which are its alone: drawn for
// every point they would be a thicket, and only one is being edited.
//
// The mark says what the pair DOES: filled mirrors, hollow stays in line, square
// is independent.  Returns the mode, which is the one thing the readout says that
// nothing else here knows.
export function paintHandles(ctx, lane, hue) {
  const sel  = lane.bezier ? lane.points[lane.selected] : null
  const mode = sel && handleMode(sel)
  if (!mode || !lane.inLoop(sel.t)) return null

  const px = lane.xOf(sel.t), py = lane.yOf(sel.v)
  ctx.strokeStyle = ctx.fillStyle = T.handle(hue)
  ctx.lineWidth   = 1

  for (const side of ['out', 'in']) {
    const at = handleAt(sel, side)
    if (!at) continue

    const hx = lane.xOf(at.t), hy = lane.yOf(at.v)
    ctx.beginPath()
    ctx.moveTo(px, py)
    ctx.lineTo(hx, hy)
    ctx.stroke()

    ctx.beginPath()
    if (mode == 'corner') ctx.rect(hx - BR, hy - BR, BR * 2, BR * 2)
    else ctx.arc(hx, hy, BR, 0, 7)

    if (mode == 'smooth') ctx.stroke()
    else ctx.fill()
  }

  return mode
}


// The band select, over the whole canvas and not over one lane: it selects
// whatever it covers, so it has to be drawn wherever it has got to
export function paintBand(ctx, d, hue) {
  const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1)
  const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0)

  ctx.fillStyle   = T.band(hue)
  ctx.strokeStyle = T.bandEdge(hue)
  ctx.lineWidth   = 1
  ctx.fillRect(x, y, w, h)
  ctx.strokeRect(x + 0.5, y + 0.5, w, h)
}


// Another surface's cursor, so a stack of lanes shows one line down all of them
export function paintCursor(ctx, box, x) {
  ctx.strokeStyle = T.cursor
  ctx.lineWidth   = 1
  line(ctx, x, box)
}


// The TRANSPORT's head is white, the same line the ruler carries on up through
// the timeline (see ui/timeline.js): a single head handed in by a host is that
// head, and in the phosphor family it read as one more curve in the lane.
// Per-voice heads keep the family -- saying which voice is their whole job.
// The transport's hands back where it landed across, its middle.
export function paintHead(ctx, box, x, vo, live, hue, transport = false) {
  if (transport) return paintVLine(ctx, x, box.y, box.y + box.h, T.head)

  voicePen(ctx, vo, live, hue)
  line(ctx, x, box)
}


function line(ctx, x, box) {
  const at = Math.round(x) + 0.5
  ctx.beginPath()
  ctx.moveTo(at, box.y)
  ctx.lineTo(at, box.y + box.h)
  ctx.stroke()
}


// The scrollbars, where there are any.  Drawn with the scene rather than per
// frame -- they move when the view does, and nothing else moves them.
export function paintBars(ctx, bars, rectOf, thumbOf) {
  for (const axis of ['h', 'v']) {
    if (!bars[axis]) continue

    const b = rectOf(axis)
    const t = thumbOf(axis)

    ctx.fillStyle = T.bar
    ctx.fillRect(b.x, b.y, b.w, b.h)

    ctx.fillStyle = T.thumb
    if (axis == 'h')
      ctx.fillRect(b.x + t.at * b.w + 1, b.y + 2, t.len * b.w - 2, b.h - 4)
    else
      ctx.fillRect(b.x + 2, b.y + t.at * b.h + 1, b.w - 4, t.len * b.h - 2)
  }
}


// Axis tick labels, each only where there is a margin to put it in: a lane in a
// stack has neither, and the host labels the shared axis once.  Zoomed, the ones
// outside the window go with it.
//
// `fmt` turns a window value -- 0..1 up the lane -- into what to write there.
// A curve is drawn over 0..1 whatever it drives, so the axis is the one place
// that knows what those numbers MEAN, and its caller is the one that knows what
// the curve is wired to (see LaneView.valueText).
// `timeFmt` is what the T axis reads in, where 0..1 is not what it means: a
// clip's shape runs over a number of BARS and saying 0.25 about it tells the
// reader nothing they can act on (Joseph, 2026-09-19).  Absent, it is the
// fraction it always was.
// `gut` is the room reserved under the plot for a scrollbar, which the time
// labels have to clear -- they are drawn below the plot and the bar is between
// (see ui/LaneView.area).
// `timeTs` is where the time labels go, in the lane's own t.  The caller picks
// them so they land on the grid lines it drew heavy; absent, they are the fixed
// fifths of the whole shape, which is all a view with no grid of its own can
// say (see LaneView.gridTs).
export function paintLabels(ctx, lane, rect, margins, fmt, timeFmt, gut = 0,
  timeTs = null) {
  ctx.font      = FONT
  ctx.fillStyle = T.axisText

  // Over what the view actually SHOWS, so a zoom subdivides rather than losing
  // the marks one by one (see axisTicks)
  if (20 < margins.l) {
    ctx.textAlign = 'right'
    let was = null

    for (const v of axisTicks(lane.view.v0, lane.view.v1, rect.h)) {
      const y = lane.yOf(v)
      if (y < rect.y - 1 || rect.y + rect.h + 1 < y) continue

      // The formatter decides how fine the axis can READ, whatever step it is
      // marked at: a zoom past two decimals would otherwise label three marks
      // running 0.50 (see LaneView.valueText, and `fmt` is the host's units)
      const text = fmt(v)
      if (text == was) continue

      ctx.fillText(text, rect.x - 4, y + 3)
      was = text
    }
  }

  if (margins.b < 14) return false

  ctx.textAlign = 'center'
  let last = null

  for (const t of timeTs ?? TICKS) {
    const x = lane.xOf(t)
    if (x < rect.x - 1 || rect.x + rect.w + 1 < x) continue

    // As on the value axis: the formatter decides how fine the axis can READ,
    // and a zoom finer than that would write the same label three times
    const text = timeFmt ? timeFmt(t) : t.toFixed(2)
    if (text == last) continue

    ctx.fillText(text, x, rect.y + rect.h + gut + 12)
    last = text
  }

  return true
}


// The time scale, bottom left.  Part of the picture: it changes when the host
// says so and never on its own.
export function paintScale(ctx, h, text) {
  if (!text) return

  ctx.font       = FONT
  ctx.fillStyle  = T.scaleText
  ctx.textAlign  = 'left'
  ctx.fillText(text, 2, h - 4)
  ctx.textAlign  = 'left'
}


// ...and what the pointer is over, bottom right.  An OVERLAY, unlike the scale:
// it changes on every pointer move, and rebuilding the picture that often to
// write two numbers in the corner is the whole thing this split exists to stop.
//
// Returns the box it wrote in, so the next frame can put the picture back under
// it (see ui/LaneView.paint).
// Top RIGHT of the plot, not bottom right: the bottom is where a scrollbar and
// the axis labels already are, and the top is clear.  Inside the plot, so it
// sits under whatever gutter the host left above it for markers.
export function paintHover(ctx, area, margins, text) {
  const right = area.x + area.w
  const box   = {x: right - READOUT, y: area.y, w: READOUT, h: 15}
  if (!text) return box

  ctx.font      = FONT
  ctx.fillStyle = T.hoverText
  ctx.textAlign = 'right'
  ctx.fillText(text, right - 3, area.y + 11)
  ctx.textAlign = 'left'

  return box
}
