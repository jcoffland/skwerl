import {FMIN, FMAX} from '../algo/svfMag.js'

// Where the grid rules, and so what the axes label -- a label that is not on a
// line is a label pointing at nothing.  The dB lines are the host's: the views
// sharing this cover different ranges.
export const F_LINES = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000]

// Under this the graph is grid alone: on a face two cells high the labels would
// be most of the picture
const AXIS_MIN = {w: 180, h: 90}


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


    // Client coords -> canvas-buffer coords.  Not `offsetX`: on the grid the
    // component is CSS-scaled by the pan/zoom, so the displayed rect and the
    // bitmap differ (see BarGrid.px).
    at(e) {
      const c   = this.$refs.canvas
      const box = c.getBoundingClientRect()

      return {x: (e.clientX - box.left) / box.width * c.width,
        y: (e.clientY - box.top) / box.height * c.height}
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


    // The axes, in the margins the grid leaves.  Only worth it once there is
    // room: on a face two cells high these would be most of the picture, so
    // below AXIS_MIN the graph is grid alone (`elBox` is not needed for that --
    // the canvas is measured on every draw).
    //
    // The two axes meet in the bottom-left corner, so one of them has to give
    // way: the dB column is drawn in full and any frequency whose label would
    // reach into it is dropped.  Testing the label's own extent rather than a
    // fixed count, so it holds at any width -- as the labels crowd, the ones
    // that survive are the ones that fit.
    axes(ctx, w, h) {
      if (w < AXIS_MIN.w || h < AXIS_MIN.h) return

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
