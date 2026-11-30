// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

const MARG  = {l: 30, r: 8, t: 8, b: 8}
const BARE  = {l: 2, r: 2, t: 2, b: 2}     // on a face: no labels, edge to edge
const TICKS = [-1, -0.5, 0, 0.5, 1]

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// The axes a transfer curve is drawn on: x from **-1** to **+1**, y from `-top`
// to `+top`, with the identity diagonal across them.
//
// Shared, because two pictures of the same thing drawn on different axes cannot
// be compared -- and comparing the frame being edited against the whole chain is
// most of why both are on screen (see panels/Distortion.vue).
//
// The host sets `w`, `h` and `top` on itself before calling `axes()`, and may
// say it is `bare` -- a face, where the curve fills its box as every other
// face's picture does and there is no room for labels.  None of
// the three is reactive: all of them come out of a measurement taken inside
// draw(), and a reactive write there would re-render from inside a render.
export default {
  methods: {
    marg() {return this.bare ? BARE : MARG},

    rect() {
      const m = this.marg()
      return {x: m.l, y: m.t, w: Math.max(1, this.w - m.l - m.r),
        h: Math.max(1, this.h - m.t - m.b)}
    },


    xOf(x) {const r = this.rect(); return r.x + (x + 1) * 0.5 * r.w},
    yOf(y) {const r = this.rect(); return r.y + (1 - y / this.top) * r.h / 2},
    xAt(px) {const r = this.rect(); return (px - r.x) / r.w * 2 - 1},


    // Client coords -> the CSS px everything is drawn in.  Not `offsetX`: on
    // the grid the component is CSS-scaled by the pan/zoom, so the displayed
    // rect and the canvas differ (see BarGrid.px).
    ex(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (c.clientWidth / r.width)
    },


    ey(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (c.clientHeight / r.height)
    },


    axes(ctx) {
      const r = this.rect()

      ctx.fillStyle = '#0d0d0d'
      ctx.fillRect(r.x, r.y, r.w, r.h)

      for (const t of TICKS) {
        const major = !t
        ctx.strokeStyle = major ? '#3a3a3a' : '#232323'
        ctx.beginPath()
        ctx.moveTo(Math.round(this.xOf(t)) + 0.5, r.y)
        ctx.lineTo(Math.round(this.xOf(t)) + 0.5, r.y + r.h)
        ctx.moveTo(r.x, Math.round(this.yOf(t)) + 0.5)
        ctx.lineTo(r.x + r.w, Math.round(this.yOf(t)) + 0.5)
        ctx.stroke()
      }

      // The unit box, where the range has grown past it: what a curve leaving
      // it is leaving
      if (1 < this.top) {
        ctx.strokeStyle = '#4a3a20'
        ctx.beginPath()
        ctx.moveTo(r.x, Math.round(this.yOf(1)) + 0.5)
        ctx.lineTo(r.x + r.w, Math.round(this.yOf(1)) + 0.5)
        ctx.moveTo(r.x, Math.round(this.yOf(-1)) + 0.5)
        ctx.lineTo(r.x + r.w, Math.round(this.yOf(-1)) + 0.5)
        ctx.stroke()
      }

      // The identity: how far a curve is from this is the distortion
      ctx.strokeStyle = '#333'
      ctx.setLineDash([2, 3])
      ctx.beginPath()
      ctx.moveTo(this.xOf(-1), this.yOf(-1))
      ctx.lineTo(this.xOf(1), this.yOf(1))
      ctx.stroke()
      ctx.setLineDash([])

      if (20 < this.marg().l) {
        ctx.font      = '9px sans-serif'
        ctx.fillStyle = '#888'
        ctx.textAlign = 'right'
        // ...in what the component puts out, which is 0..1 where it is
        // unipolar (see framePos.unipolar)
        const u = this.unipolar
        for (const t of TICKS) ctx.fillText((u ? (t * this.top + 1) / 2
          : t * this.top).toFixed(u ? 2 : 1), r.x - 4, this.yOf(t) + 3)
        ctx.textAlign = 'left'
      }
    },


    // The y range a curve needs, in half steps: one that leaves the unit box has
    // to be seen leaving it rather than flat-topped against the edge
    topFor(peak) {return Math.min(4, Math.ceil(Math.max(1, peak) * 2) / 2)},


    // A polyline over the axes, clamped to the range rather than allowed off it
    plot(ctx, n, at) {
      ctx.beginPath()

      for (let i = 0; i < n; i++) {
        const {x, y} = at(i)
        const px = this.xOf(x)
        const py = this.yOf(clamp(y, -this.top, this.top))

        if (i) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
      }

      ctx.stroke()
    },
  },
}
