// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {Axis, PAD} from './Axis.js'
import {ScrollBar, SB} from './ScrollBars.js'
import {edgeAt, paintLoop} from './loopPaint.js'
import {paintRuler} from './chrome.js'
import {RULER_ZOOM} from './timeline.js'
import {wheelAct, wheelPx, isPan} from '../pointer.js'
import T from '../theme.js'

// A notch of the wheel zooms by this much, as a drag on the ruler does by
// RULER_ZOOM a pixel
const WHEEL_ZOOM = 0.002

// The numbered bar ruler's height, the same in every editor
export const RULER_H = 18


// The VIEW every editor shares, which is the piano roll's (see
// docs/Clip_Kinds.md, The editor base): time across from a scroll at a scale,
// the other axis down, both zoomed, scrolled, panned, fitted and clamped by
// ui/editor/Axis.js; the drawn scrollbars; the numbered bar ruler, whose drag
// zooms and whose double-click fits; and the play loop, drawn along the top of
// the content and taken by its edges in the ruler.
//
// The host keeps its own view fields -- they are what it draws from -- and
// answers these:
//
//   gutterW              px left of the content: the roll's keys, a curve's
//                        value labels
//   crossBar             false where the cross axis is all on show, one row,
//                        and so has no scrollbar
//   rulerH               px of ruler above it, 0 for none
//   vw, vh               the canvas less the scrollbars (set as it draws)
//   crossH(h)            how much of a height the cross axis gets: a roll's
//                        less its expression row
//   timeAxis()           the time Axis, and `setTime(a)` to put one
//   crossAxis()          ...the cross one, counted DOWN from the top, and
//                        `setCross(a)`
//   clampCross(a, gh, least)   a cross Axis held to what may be shown
//   crossRoom()          [c0, c1], what the cross bar scrolls over
//   crossBounds          [lo, hi] px a unit the cross axis zooms between
//   crossLeast(gh)       the least of that `gh` px may be zoomed out to
//   timeRoom()           [from, to], what time may reach
//   maxScale             the most px a unit of time
//   xOfTime(u), timeOfX(x)     where a time is across the canvas
//
// and for a loop, `loop` ({from, to} in time), `setLoop(loop, desc)` and
// `snapTo(u, e, round)`.
// A host whose cross axis moves in whole units -- a roll's rows -- has
// `crossAt(y)`, `scrollCross(e)` and `crossSpan(a, gh)` of its own, and one
// with no cross axis at all takes `noCross` (below).
export default {
  data() {
    return {
      hoverLoop: '',                         // the loop edge under the pointer
      pendLoop:  null,                       // a loop committed, until the echo
    }
  },


  created() {
    this.lastBox = null        // the box last drawn at, for the rescale
  },


  methods: {
    // The content, less the gutter, and the cross axis, less the ruler and
    // whatever the host keeps below it -- and both less the scrollbars, where
    // they are drawn (see `crossBar`)
    viewW() {
      return (this.$refs.canvas?.clientWidth ?? 0) - this.gutterW -
        (this.crossBar !== false ? SB : 0)
    },
    viewH() {
      return this.crossH((this.$refs.canvas?.clientHeight ?? 0) - SB) - this.rulerH
    },


    // How far time may zoom: out to all of `timeRoom` across, with a sliver
    // over either end as a wave editor leaves one, so an edge on zero is not
    // half off the canvas (see Axis.PAD); in to `maxScale`
    timeBounds(gw = this.viewW()) {
      const [from, to] = this.timeRoom()
      return [Axis.least(gw, from, to, PAD), this.maxScale]
    },


    // How much of the cross axis `gh` px show at `a`
    crossSpan(a, gh) {return gh / a.scale},


    // ...and which unit is under `y`, which is what a zoom holds still
    crossAt(y) {return this.crossAxis().toUnit(y - this.rulerH)},


    // ...and the least it may be zoomed out to: all of it
    crossLeast(gh) {return Axis.least(gh, ...this.crossRoom())},


    // --- the scrollbars ------------------------------------------------------
    // Time along the bottom, over the room the view may scroll through; the
    // cross axis down the right, beside it (see ui/editor/ScrollBars.js)
    scrollBars() {
      const gw = this.vw - this.gutterW
      const gh = this.crossH(this.vh) - this.rulerH
      const t  = this.timeAxis(), c = this.crossAxis()
      const [from, to] = this.timeRoom(), [c0, c1] = this.crossRoom()
      const t1 = t.start + t.span(gw), over = t.span(gw) * PAD
      const r1 = c.start + this.crossSpan(c, gh)

      const bars = {h: new ScrollBar('h', {x: this.gutterW, y: this.vh, w: gw,
        h: SB}, Math.min(from - over, t.start), Math.max(to + over, t1), t.start,
        t1)}

      // Down the right only where there is more than one screenful to see
      // (see `crossBar`)
      if (this.crossBar !== false)
        bars.v = new ScrollBar('v', {x: this.vw, y: this.rulerH, w: SB, h: gh},
          Math.min(c0, c.start), Math.max(c1, r1), c.start, r1)

      return bars
    },


    // ...painted with the scene, in the strips they leave along the bottom
    // and the right
    paintBars(ctx, w, h) {
      ctx.fillStyle = T.bar
      ctx.fillRect(this.vw, 0, w - this.vw, h)
      ctx.fillRect(0, this.vh, w, h - this.vh)
      for (const bar of Object.values(this.scrollBars())) bar.paint(ctx)
    },


    // The view where a press on a bar asks for, `along` the bar, the thumb held
    // `d.grab` of the way in
    scrollTo(d, along) {
      const start = this.scrollBars()[d.axis].startFor(along, d.grab)

      if (d.axis == 'h') this.setTime(new Axis(this.timeAxis().scale, start))
      else this.setCross(this.clampCross(new Axis(this.crossAxis().scale, start)))
    },


    // --- zooming and scrolling -----------------------------------------------
    // A notch of zoom, as the buttons give one
    zoom(by, cross) {
      if (cross) {
        const a = this.crossAxis()
        this.setCross(new Axis(Math.max(this.crossBounds[0],
          Math.min(this.crossBounds[1], a.scale * by)), a.start))
      } else this.setTime(this.timeAxis().zoomBy(by, this.viewW(),
        ...this.timeBounds()))

      this.setCross(this.clampCross(this.crossAxis()))
    },


    // The wheel.  WHICH AXIS is decided by the column the pointer is in: over
    // the gutter it is the cross axis, over the content it is time, and Shift
    // is the other one either way (Joseph, 2026-09-11).  Ctrl zooms that same
    // axis -- the one thing an editor asks of the general rule, since it is two
    // surfaces side by side and each has its own idea of "primary" (see
    // docs/Mouse_Input.md).  Alt is the host's (`wheelValue`), if it has one.
    onWheel(e) {
      e.preventDefault()
      e.stopPropagation()

      const act = wheelAct(e)
      if (act == 'value') return this.wheelValue?.(e)

      const cross = act == 'scrollX' || act == 'zoomY'
      const vert  = (this.px(e) < this.gutterW) != cross

      if (act == 'zoom' || act == 'zoomY')
        return vert ? this.zoomCross(e) : this.zoomTime(e)

      if (vert) return this.scrollCross(e)
      this.setTime(this.timeAxis().panBy(-wheelPx(e)))
    },


    scrollCross(e) {
      this.setCross(this.clampCross(this.crossAxis().panBy(-wheelPx(e))))
    },


    // Both zooms hold what is under the pointer still: the time stays under it
    // horizontally, the cross unit vertically.  A zoom that did not was a view
    // that crept away from whatever you were looking at.
    zoomTime(e) {
      const x = this.px(e)
      this.setTime(this.timeAxis().zoomAt(x - this.gutterW,
        Math.exp(-e.deltaY * WHEEL_ZOOM), ...this.timeBounds(), this.timeOfX(x)))
    },


    zoomCross(e) {
      const y = this.py(e)
      this.setCross(this.clampCross(this.crossAxis().zoomAt(y - this.rulerH,
        Math.exp(-e.deltaY * WHEEL_ZOOM), ...this.crossBounds, this.crossAt(y))))
    },


    // The view stays where the content is: time out to its room, and a sliver
    // past either end of it; the cross axis as the host holds it.  Called as it
    // draws, so nothing any gesture does can leave it anywhere else.
    clampView(w, h) {
      const gw = w - this.gutterW
      const gh = this.crossH(h) - this.rulerH
      const [from, to] = this.timeRoom()

      this.setTime(this.timeAxis().clamp(gw, {from, to, pad: PAD,
        least: this.timeBounds(gw)[0]}))
      this.setCross(this.clampCross(this.crossAxis(), gh, this.crossLeast(gh)))
    },


    // A box that changed keeps showing what it was showing: both zooms scale
    // with it, so a panel dragged taller magnifies the same content instead of
    // revealing more of it (Joseph, 2026-09-11).  Anchored at the top left,
    // which with both axes scaled exactly holds the whole window.
    //
    // The CONTENT and not the canvas, so a roll opening its expression row --
    // which takes 64px off the bottom -- scales its rows by the same rule.
    rescale(w, h) {
      const gw  = w - this.gutterW
      const gh  = this.crossH(h) - this.rulerH
      const was = this.lastBox
      this.lastBox = {w: gw, h: gh}
      if (!was || was.w <= 0 || was.h <= 0 || gw <= 0 || gh <= 0) return

      if (gw != was.w)
        this.setTime(this.timeAxis().rescale(was.w, gw, ...this.timeBounds(gw)))
      if (gh != was.h) this.setCross(this.crossAxis()
        .rescale(was.h, gh, ...this.crossBounds))
    },


    // --- the view's own gestures ---------------------------------------------
    // A press the view takes before anything in the content can: a scrollbar
    // (its thumb dragged, a press beside it jumps there), the middle button's
    // pan, and the ruler -- a loop edge, else a zoom.  The drag it starts is
    // `this.drag`; true where it took the press, or where the press landed in
    // the bars' strips, which are nothing else.
    viewDown(e, x, y) {
      this.pressX = x
      this.pressY = y

      for (const [axis, bar] of Object.entries(this.scrollBars())) {
        const hit = bar.hit(x, y)
        if (!hit) continue

        const t = bar.thumb()
        this.drag = {mode: 'bar', axis,
          grab: hit.onThumb ? (hit.at - t.at) / t.len : 0.5}
        this.scrollTo(this.drag, hit.at)
        return true
      }

      if (this.vw <= x || this.vh <= y) return true

      if (isPan(e)) {
        this.drag = {mode: 'pan', time0: this.timeAxis(), cross0: this.crossAxis()}
        this.cursorTo('grabbing')
        return true
      }

      if (y < this.rulerH) {
        if (x < this.gutterW) return true

        const m = this.loop && this.loopAt(x)
        if (m) {
          this.startLoop(m)
          return true
        }

        this.drag = {mode: 'ruler', x0: x, at0: this.timeOfX(x),
          scale0: this.timeAxis().scale}
        this.cursorTo('zoom-in')
        return true
      }

      return false
    },


    // ...its moves, true where the drag was one of those
    viewMove(d, x, y, e) {
      if (d.mode == 'bar') {
        const b = this.scrollBars()[d.axis].rect
        this.scrollTo(d, d.axis == 'h' ? (x - b.x) / b.w : (y - b.y) / b.h)
        return true
      }

      if (d.mode == 'pan') {
        this.setTime(d.time0.panBy(x - this.pressX))
        this.setCross(this.clampCross(d.cross0.panBy(y - this.pressY)))
        return true
      }

      // A drag in the ruler zooms about where it started
      if (d.mode == 'ruler') {
        const f = Math.exp(-(y - this.pressY) * RULER_ZOOM)
        this.setTime(new Axis(d.scale0).zoomAt(d.x0 - this.gutterW, f,
          ...this.timeBounds(), d.at0))
        return true
      }

      // One edge moves and the other holds, never nearer than a step
      if (d.mode == 'loop') {
        const at  = Math.max(0, this.snapTo(this.timeOfX(x), e, Math.round))
        const {from, to} = d.was
        const min = this.loopMin()

        d.loop = d.port == 'start'
          ? {from: Math.max(0, Math.min(at, to - min)), to}
          : {from, to: Math.max(at, from + min)}
        this.draw()
        return true
      }

      return false
    },


    // ...and its release, likewise
    viewUp(d) {
      if (d.mode == 'pan' || d.mode == 'ruler' || d.mode == 'bar') {
        this.cursorTo('')
        return true
      }

      if (d.mode == 'loop') {
        if (d.loop.from != d.was.from || d.loop.to != d.was.to)
          this.setLoop(d.loop, d.port == 'start' ? 'loop start' : 'loop end')

        this.draw()
        return true
      }

      return false
    },


    // The pointer over the ruler: which loop edge it would take, lit, and what
    // a press there does -- or null off the ruler, with nothing lit
    hoverRuler(x, y) {
      const ruler = y < this.rulerH
      const mark  = ruler && this.loop && this.gutterW <= x ? this.loopAt(x) : null

      if ((mark ?? '') != this.hoverLoop) {
        this.hoverLoop = mark ?? ''
        this.draw()
      }

      if (!ruler) return null

      return mark ? {tip: mark == 'start' ? 'Loop start' : 'Loop end',
        cursor: 'ew-resize'}
        : {tip: 'Drag to zoom, double-click to fit', cursor: 'zoom-in'}
    },


    // --- the loop ------------------------------------------------------------
    // Its edges are taken in the RULER, where their flags are, and nowhere
    // else: on the content the start would sit over everything that begins
    // the loop.  Drawn as a wave editor draws a sample's (see
    // ui/editor/loopPaint.js).
    startLoop(port) {
      const was = this.loopNow()
      this.drag = {mode: 'loop', port, was, loop: was}
      this.cursorTo('ew-resize')
      this.draw()
    },


    // The loop as it is about to be: an edge being dragged, else what was
    // committed and not yet echoed back, else the host's own
    loopNow() {
      return this.drag?.mode == 'loop' ? this.drag.loop
        : this.pendLoop ?? this.loop
    },


    loopHover() {
      return this.drag?.mode == 'loop' ? this.drag.port : this.hoverLoop
    },


    // Which edge of the loop x is on, if either
    loopAt(x) {
      const {from, to} = this.loopNow()
      return edgeAt(x, [this.xOfTime(from), this.xOfTime(to)])
    },


    // The shortest a loop may be dragged to: a snap step
    loopMin() {return this.snap},


    // --- drawing -------------------------------------------------------------
    // The numbered bars along the top, and the loop's flags over the content
    // below them, `gh` high
    drawRuler(ctx, w) {
      if (!this.rulerH) return

      paintRuler(ctx, {w, h: this.rulerH, x0: this.gutterW, bar: this.barBeats,
        start: this.timeAxis().start, end: this.timeOfX(w),
        xOf: u => this.xOfTime(u)})
    },


    drawLoop(ctx, w, gh) {
      if (!this.loop) return
      const lp = this.loopNow()

      paintLoop(ctx, [this.xOfTime(lp.from), this.xOfTime(lp.to)],
        {x0: this.gutterW, x1: w, top: 0, h: gh, hover: this.loopHover()})
    },


    cursorTo(c) {if (this.$refs.room) this.$refs.room.style.cursor = c},
  },
}


// An editor with nothing to scroll or zoom DOWN: one row of events, a sample's
// channels fitted to the height.  The whole of the height, always, and no bar
// down the side (see SeqEditor, SampleView).
export const noCross = {
  computed: {
    crossBar()    {return false},
    crossBounds() {return [1, 1]},
  },

  methods: {
    crossAxis()    {return new Axis(Math.max(1, this.viewH()), 0)},
    setCross()     {},
    clampCross(a)  {return a},
    crossRoom()    {return [0, 1]},
    crossLeast(gh) {return gh},
    scrollCross()  {},
    zoomCross()    {},
  },
}
