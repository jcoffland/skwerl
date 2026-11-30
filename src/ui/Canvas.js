// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// --- device resolution -----------------------------------------------------
// A canvas's bitmap is in DEVICE pixels and everything drawn on it in CSS
// pixels, through a scale.  One bitmap pixel per CSS pixel is scaled up by the
// browser on any display finer than that, and by the graph's zoom on a face --
// and every line of text and every hairline came out soft (Joseph,
// 2026-09-29).  So a view sizes its canvas here, draws in CSS px, and never
// reads `canvas.width` as a size to draw in.

// Past this many bitmap pixels per CSS pixel a canvas is not made finer: a face
// zoomed in on a fine display would otherwise ask for a bitmap of tens of
// millions of pixels
const MAX_SCALE = 4


// `el`'s box as it is laid out -- unrounded and before any transform -- and the
// scale it is shown at: how many bitmap pixels one CSS pixel takes.  The
// display's ratio times the element's zoom, which for a face on the graph is
// the graph's.  The zoom is the box on screen over the box AS LAID OUT, never
// over `offsetWidth`: that one is rounded, and a panel 989.5px wide read as a
// zoom of 0.9995 that moved every line on it by a fraction (Joseph,
// 2026-09-29).
function boxOf(el) {
  const cs   = getComputedStyle(el)
  const lw   = parseFloat(cs.width) || 0, lh = parseFloat(cs.height) || 0
  const zoom = lw ? el.getBoundingClientRect().width / lw : 1

  return {lw, lh, zoom,
    scale: Math.min(MAX_SCALE, (window.devicePixelRatio || 1) * (zoom || 1))}
}

export const scaleOf = el => boxOf(el).scale


// The device pixels the browser paints each canvas on, as it last said (see
// fitCanvas).  Kept for every canvas that is fitted, by one observer: a bitmap
// that is not exactly that many pixels is resampled onto them, and a line then
// comes out a pixel wide at one end of the canvas and smeared over two at the
// other.  The browser puts the box on whole pixels, and this is what says how
// many.
const painted = new WeakMap
let   sizer   = null

function watchSize(el) {
  if (painted.has(el) || typeof ResizeObserver == 'undefined') return
  painted.set(el, null)

  sizer ??= new ResizeObserver(entries => {
    for (const e of entries) {
      const s = e.devicePixelContentBoxSize?.[0]
      if (!s) continue

      const was = painted.get(e.target)
      if (was?.w == s.inlineSize && was?.h == s.blockSize) continue

      painted.set(e.target, {w: s.inlineSize, h: s.blockSize})
      if (e.target.width != s.inlineSize || e.target.height != s.blockSize)
        repainted(e.target)
    }
  })

  // A browser that cannot say keeps the estimate (see fitCanvas)
  try {sizer.observe(el, {box: 'device-pixel-content-box'})} catch {}
}


// `el`'s bitmap made the pixels it is painted on, and a context drawing in CSS
// px -- `w` by `h` of them, which is the size to draw in: the bitmap over the
// scale, within half a pixel of the box.  Where the browser has not said, or
// the box is transformed (a face on the graph, which is resampled whatever the
// bitmap), the box at its scale.  Resized only where the size moved:
// reassigning it reallocates and clears the bitmap and forces a reflow, costly
// at 60fps.  `clear` empties it where it was not, and puts the context back to
// its defaults, as a resize would have.
export function fitCanvas(el, {alpha = true, clear = false} = {}) {
  watchSize(el)

  const ctx   = el.getContext('2d', {alpha})
  const {lw, lh, zoom, scale} = boxOf(el)
  // ...and only where what it said agrees with the box at this scale, to the
  // pixel it rounds by: said before the ratio moved, it is last monitor's
  const got   = painted.get(el)
  const exact = got && Math.abs(zoom - 1) < 1e-4 &&
    scale == (window.devicePixelRatio || 1) &&
    Math.abs(got.w - lw * scale) <= 1 && Math.abs(got.h - lh * scale) <= 1
  const pw    = exact ? got.w : Math.round(lw * scale)
  const ph    = exact ? got.h : Math.round(lh * scale)

  if (el.width != pw || el.height != ph) {
    el.width  = pw
    el.height = ph
  } else if (clear && ctx.reset) ctx.reset()
  else if (clear) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, pw, ph)
  }

  ctx.setTransform(scale, 0, 0, scale, 0, 0)

  return {ctx, w: pw / scale, h: ph / scale, scale}
}


// `v` CSS px on a whole bitmap pixel.  A scroll offset is one: scrolled by a
// fraction, what is drawn on a whole pixel and what is not move by different
// amounts, and the rows shift against each other as they go by (Joseph,
// 2026-09-29).
export const snapPx = (v, scale = 1) => Math.round(v * scale) / scale


// A rect held inside a `w` x `h` canvas, snapped out to whole pixels -- or null
// where none of it is inside at all.
//
// Load-bearing for the overlay, which puts the cached picture back one rect at a
// time instead of blitting the lot (see Scene.blit).  `drawImage` with a source
// rect reaching outside the image draws NOTHING rather than clipping itself, so
// an unclamped rect at the edge of the canvas leaves whatever the last frame
// drew there on screen -- a play head that smears as it reaches the end.
// Snapped OUT, never in: a half pixel left behind is the same smear.
export function clipRect(r, w, h) {
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(w, Math.ceil(r.x + r.w))
  const y1 = Math.min(h, Math.ceil(r.y + r.h))

  return x0 < x1 && y0 < y1 ? {x: x0, y: y0, w: x1 - x0, h: y1 - y0} : null
}


// ...and a rect of `el` in CSS px as the whole BITMAP pixels it touches, which
// is what Scene.blit puts back -- so a mark on a pixel it shares with the next
// leaves nothing behind
export const devRect = (el, r, scale) =>
  clipRect({x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale},
    el.width, el.height)


// A box on whole bitmap pixels: `fill` over it, and `border` one CSS px wide
// just inside its edge, both on the pixel grid -- so no edge is antialiased
// into a second shade, which against the other reads as a bevel (Joseph,
// 2026-09-29).  `r` in CSS px, on a context drawing at a scale (see
// fitCanvas); either may be left out.  `sides` is which of the border's to
// draw, of 'trbl'.  A dashed border is the caller's `setLineDash`, which the
// stroke of a whole one honours.
export function paintBox(ctx, r, fill, border, sides = 'trbl') {
  const s  = ctx.getTransform().a || 1
  const x0 = snapPx(r.x, s), x1 = snapPx(r.x + r.w, s)
  const y0 = snapPx(r.y, s), y1 = snapPx(r.y + r.h, s)
  if (x1 <= x0 || y1 <= y0) return

  if (fill) {
    ctx.fillStyle = fill
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
  }

  // One CSS px as whole bitmap px, and not past the middle of a thin box
  const t = Math.min(Math.max(1, Math.round(s)) / s, (x1 - x0) / 2, (y1 - y0) / 2)
  if (!border || !t) return

  if (sides == 'trbl') {
    ctx.strokeStyle = border
    ctx.lineWidth   = t
    return ctx.strokeRect(x0 + t / 2, y0 + t / 2, x1 - x0 - t, y1 - y0 - t)
  }

  // ...or some of them, as strips that do not overlap: a border that is not
  // opaque would be twice as bright where two met
  const top = sides.includes('t') ? t : 0, bot = sides.includes('b') ? t : 0
  ctx.fillStyle = border

  if (top) ctx.fillRect(x0, y0, x1 - x0, t)
  if (bot) ctx.fillRect(x0, y1 - t, x1 - x0, t)
  if (sides.includes('l')) ctx.fillRect(x0, y0 + top, t, y1 - y0 - top - bot)
  if (sides.includes('r')) ctx.fillRect(x1 - t, y0 + top, t, y1 - y0 - top - bot)
}


// A line down from `y0` to `y1` at `x`, in CSS px: a whole bitmap px per CSS
// px wide, its left edge on the pixel grid, so it is one crisp line at any
// scale and two canvases draw the same x the same way.  Where it ends up across
// is handed back, its middle.  The play head, in the ruler and over the lanes:
// one was a 1px stroke and the other 1.5px, each set on the CSS grid, so at a
// display scale they sat apart (Joseph, 2026-09-30).
export function paintVLine(ctx, x, y0, y1, color) {
  const s  = ctx.getTransform().a || 1
  const t  = Math.max(1, Math.round(s)) / s
  const at = snapPx(x, s)

  ctx.fillStyle = color
  ctx.fillRect(at, y0, t, y1 - y0)
  return at + t / 2
}


// A view's picture kept between frames: rebuilt only when what it shows
// changes, and put back -- whole, or a rect of it -- under what moves every
// frame, the play head and the pointer's marks.  The same bitmap as the canvas
// it is shown on.
export class Scene {
  constructor() {this.el = document.createElement('canvas')}


  // A context on it, drawing in CSS px at `scale`, sized to `target`'s bitmap.
  // `fresh` where that resized it, which leaves it holding nothing.
  begin(target, scale) {
    const s     = this.el
    const fresh = s.width != target.width || s.height != target.height

    if (fresh) {
      s.width  = target.width
      s.height = target.height
    }

    const ctx = s.getContext('2d')
    ctx.setTransform(scale, 0, 0, scale, 0, 0)

    return {ctx, fresh}
  }


  // Onto `ctx`'s canvas, pixel for pixel: the whole picture, or bitmap rects of
  // it (see devRect).  Cleared first: the picture may be transparent, and
  // drawing over stale pixels would composite rather than replace.  Leaves the
  // context's transform as it found it.
  blit(ctx, rects = null) {
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)

    for (const r of rects ?? [{x: 0, y: 0, w: this.el.width, h: this.el.height}])
      if (r) {
        ctx.clearRect(r.x, r.y, r.w, r.h)
        ctx.drawImage(this.el, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h)
      }

    ctx.restore()
  }
}


// Everything drawn at a scale is drawn again when the scale moves: the window
// onto another monitor, a browser zoom, or the graph's own zoom -- none of which
// a resize observer hears -- and when a canvas in `el` turns out to be painted
// on other pixels than its bitmap has (see watchSize).  `cb` is called on
// each; answers the call that stops it.
const rescalers = new Set
let dprQuery    = null

const dprChanged = () => {
  watchDpr()
  rescaled()
}

function watchDpr() {
  dprQuery?.removeEventListener('change', dprChanged)
  dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
  dprQuery.addEventListener('change', dprChanged)
}


export function onRescale(cb, el = null) {
  if (!dprQuery) watchDpr()

  const at = {cb, el}
  rescalers.add(at)
  return () => rescalers.delete(at)
}


// ...and what calls them, for a scale the display cannot report: the graph's
export function rescaled() {for (const r of [...rescalers]) r.cb()}

// ...and only the views holding canvas `el`
function repainted(el) {
  for (const r of [...rescalers]) if (r.el?.contains(el)) r.cb()
}


// A view drawn at a scale, drawn again when it moves: `method` is what draws it
export const rescaling = (method = 'draw') => ({
  mounted()   {this._offRescale = onRescale(() => this[method](), this.$el)},
  unmounted() {this._offRescale?.()},
})


// Draws in CSS px on a bitmap at the display's resolution (see fitCanvas): `w`
// and `h` are CSS px, and so is everything drawn through `ctx`.
export default class Canvas {
  constructor(canvas, alpha = false) {
    const {ctx, w, h, scale} = fitCanvas(canvas, {alpha, clear: true})

    this.canvas = canvas
    this.ctx    = ctx
    this.w      = w
    this.h      = h
    this.scale  = scale
  }


  clear(color = '#000') {
    this.ctx.save()
    this.ctx.fillStyle = color
    this.ctx.fillRect(0, 0, this.w, this.h)
    this.ctx.restore()
  }


  // Over the whole canvas, or over box {x, y, w, h} for a view whose centre is
  // not the canvas centre -- a wave lane under a ruler, say (see SampleView)
  drawGrid(rows, cols, color = '#444', box = null) {
    const ctx = this.ctx
    const {x: bx, y: by, w, h} = box ?? {x: 0, y: 0, w: this.w, h: this.h}
    ctx.save()
    ctx.strokeStyle = color

    // Rows
    for (let i = 0; i < rows; i++) {
      let y = by + (i + 1) * h / (rows + 1)
      ctx.beginPath()
      ctx.lineWidth = i == Math.floor(rows / 2) ? 1 : 0.5
      ctx.moveTo(bx, y)
      ctx.lineTo(bx + w, y)
      ctx.stroke()
    }

    // Columns
    for (let i = 0; i < cols; i++) {
      let x = bx + (i + 1) * w / (cols + 1)
      ctx.beginPath()
      ctx.lineWidth = i == Math.floor(cols / 2) ? 1 : 0.5
      ctx.moveTo(x, by)
      ctx.lineTo(x, by + h)
      ctx.stroke()
    }

    ctx.restore()
  }
}