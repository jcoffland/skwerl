// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {FMIN, FMAX} from '../algo/svfMag.js'

// Where the grid rules, and so what the axes label -- a label that is not on a
// line is a label pointing at nothing.  The dB lines are the host's: the views
// sharing this cover different ranges.
export const F_LINES = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000]

// The log-frequency axis a magnitude response is drawn on, its grid, and the
// values up the side and along the bottom.
//
// Shared, because two pictures of the same thing drawn on different axes cannot
// be compared: a filter and the EQ band that IS that filter read the same only
// if they rule and label the same lines (see algo/svfMag.js, which is the other
// half of that).
//
// The host owns the dB range and declares it as `dbAxis`: `top` and `bot` are
// the span it draws over, `lines` the ones it wants ruled and labelled.
export default {
  methods: {
    xToFreq(x, w) {return FMIN * Math.pow(FMAX / FMIN, x / w)},
    freqToX(f, w) {return Math.log(f / FMIN) / Math.log(FMAX / FMIN) * w},


    dbToY(db, h) {
      const a = this.dbAxis
      return (a.top - db) / (a.top - a.bot) * h
    },


    yToDb(y, h) {
      const a = this.dbAxis
      return a.top - y / h * (a.top - a.bot)
    },


    // Client coords -> the CSS px everything is drawn in.  Not `offsetX`: on
    // the grid the component is CSS-scaled by the pan/zoom, so the displayed
    // rect and the canvas differ (see BarGrid.px).
    at(e) {
      const c   = this.$refs.canvas
      const box = c.getBoundingClientRect()

      return {x: (e.clientX - box.left) / box.width * c.clientWidth,
        y: (e.clientY - box.top) / box.height * c.clientHeight}
    },


    grid(ctx, w, h) {
      ctx.strokeStyle = '#2a2a2a'
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (const db of this.dbAxis.lines) {
        const y = this.dbToY(db, h)
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
      }

      for (const f of F_LINES) {
        const x = this.freqToX(f, w)
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }

      ctx.stroke()

      ctx.strokeStyle = '#556'
      ctx.beginPath()
      ctx.moveTo(0, this.dbToY(0, h))
      ctx.lineTo(w, this.dbToY(0, h))
      ctx.stroke()
    },


    // The axes, in the margins the grid leaves.  At EVERY size: a graph with no
    // numbers on it is a shape, and which shape it is is the question the
    // numbers answer.  There WAS a floor here -- under 180x90 the graph was
    // grid alone -- and a panel dragged short lost its ticks entirely (Joseph,
    // 2026-09-10).
    //
    // Nothing is needed in their place, because each label already drops itself
    // when it does not fit: a dB whose line is within 7px of an edge is
    // clipped, and a frequency whose text would reach into the dB column or
    // past the right edge is skipped.  As the box shrinks the labels thin out
    // on their own, ending with the middle few, which is what a short graph has
    // room to say.
    //
    // The two axes meet in the bottom-left corner, so one of them gives way:
    // the dB column is drawn in full and any frequency whose label would reach
    // into it is dropped.  Testing the label's own extent rather than a fixed
    // count, so it holds at any width.
    axes(ctx, w, h) {
      ctx.font      = '9px sans-serif'
      ctx.fillStyle = '#7a7a7a'

      // dB up the left, each against its own grid line
      ctx.textAlign    = 'left'
      ctx.textBaseline = 'middle'
      let gutter = 0

      for (const db of this.dbAxis.lines) {
        const y = this.dbToY(db, h)
        if (y < 7 || h - 7 < y) continue         // clipped by the top or bottom

        const text = db < 0 ? `${db}` : `+${db}`
        ctx.fillText(text, 3, y)
        gutter = Math.max(gutter, 3 + ctx.measureText(text).width + 4)
      }

      // ...and frequency along the bottom, clear of that column
      ctx.textAlign    = 'center'
      ctx.textBaseline = 'bottom'

      for (const f of F_LINES) {
        const text = 1000 <= f ? `${f / 1000}k` : `${f}`
        const half = ctx.measureText(text).width / 2
        const x    = this.freqToX(f, w)

        if (x - half < gutter || w < x + half) continue
        ctx.fillText(text, x, h - 2)
      }
    },
  },
}
