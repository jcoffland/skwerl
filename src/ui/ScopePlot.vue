<script>
import Canvas       from './Canvas.js'
import {voiceHue}   from './voiceColor.js'


// Live trace of a control signal (see SignalScope).  The component sweeps its
// window in place and says where the cursor is, so what this draws is: the
// newest half of the window bright, whatever the previous sweep left beyond the
// cursor dim, and the current value as a dot on the cursor.  Every voice is
// drawn over one window, the sounding one on top; the rest are faint, which is
// what keeps a poly domain readable in a couple of grid cells.
//
// The payload is self-describing (`[current voice, cycles, points, cursor]`
// then, per voice, `[live, ...points]`), so nothing here comes from the config.

const HEAD = 4

// Below this the readout and the cycle divisions are noise, not information
const MIN_TEXT = 34
const MIN_DIV  = 6


export default {
  name:      'ScopePlot',
  panel:     true,
  panelIcon: 'fa-area-chart',


  props: {
    config: {type: Object, required: true},
    ui:     {type: Object, default: {}},
  },


  mounted() {
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
    this.draw()
  },


  unmounted() {
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
  },


  methods: {
    onMessage(msg) {
      this.data = msg.data
      this.draw()
    },


    // One voice's trace over [from, to], as a polyline.
    //
    // A column the component has not written holds NaN (see SignalScope), and
    // the line has to BREAK there.  Not just skip it: a non-finite coordinate
    // makes lineTo a silent no-op, so the path would carry straight on to the
    // next real sample and draw a chord across the gap -- inventing exactly the
    // history the gap is there to deny.
    trace(ctx, base, points, from, to, color, width) {
      if (to <= from) return

      const w = this.w, h = this.h
      const mid = h / 2, amp = mid - 1
      let down = false                  // is the pen on the paper?

      ctx.beginPath()
      ctx.strokeStyle = color
      ctx.lineWidth   = width
      ctx.lineJoin    = 'round'

      for (let i = from; i <= to; i++) {
        const raw = this.data[base + i]
        if (!isFinite(raw)) {down = false; continue}

        const v = Math.max(-1, Math.min(1, raw))
        const x = (i + 0.5) / points * w
        const y = mid - v * amp

        if (down) ctx.lineTo(x, y)
        else {ctx.moveTo(x, y); down = true}
      }

      ctx.stroke()
    },


    // The trace, split at the cursor: to its left is this sweep, beyond it is
    // what the last one left there
    voice(ctx, base, points, cur, hue, live) {
      const alpha = live ? [1, 0.35] : [0.5, 0.15]
      const width = live ? 1.5 : 1

      this.trace(ctx, base, points, 0, cur,
        `hsla(${hue}, 75%, 62%, ${alpha[0]})`, width)
      this.trace(ctx, base, points, cur + 1, points - 1,
        `hsla(${hue}, 75%, 62%, ${alpha[1]})`, width)

      // Current value -- nothing to mark if the cursor is in a gap
      const raw = this.data[base + cur]
      if (!isFinite(raw)) return

      const v = Math.max(-1, Math.min(1, raw))
      ctx.beginPath()
      ctx.fillStyle = `hsl(${hue}, 80%, 70%)`
      ctx.arc((cur + 0.5) / points * this.w,
        this.h / 2 - v * (this.h / 2 - 1), live ? 2.5 : 1.5, 0, Math.PI * 2)
      ctx.fill()
    },


    // One mark per clock cycle, so the window's time base is visible
    divisions(ctx, cycles) {
      if (cycles < 2 || this.w / cycles < MIN_DIV) return

      ctx.beginPath()
      ctx.strokeStyle = '#444'
      ctx.lineWidth   = 0.5

      for (let i = 1; i < cycles; i++) {
        const x = Math.round(i / cycles * this.w) + 0.5
        ctx.moveTo(x, 0)
        ctx.lineTo(x, this.h)
      }

      ctx.stroke()
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been
      // laid out yet.  A message arriving in that window used to throw out of
      // the engine's queue and take every other listener's update with it.
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const d      = this.data

      this.w = canvas.w
      this.h = canvas.h

      canvas.clear()
      canvas.drawGrid(3, 0)

      if (!d || d.length <= HEAD) return

      const current = d[0] | 0
      const cycles  = d[1] | 0
      const points  = d[2] | 0
      const cursor  = d[3] | 0
      const stride  = points + 1
      const voices  = points ? (d.length - HEAD) / stride : 0

      this.divisions(ctx, cycles)

      // The sounding voice last, so it lands on top of the faint ones
      for (let pass = 0; pass < 2; pass++)
        for (let vo = 0; vo < voices; vo++) {
          const live = vo == current
          if (live != !!pass) continue

          const base = HEAD + vo * stride
          if (!d[base]) continue
          this.voice(ctx, base + 1, points, cursor, voiceHue(vo), live)
        }

      // Readout of the value the trace ends on
      const base = HEAD + current * stride
      if (this.h < MIN_TEXT || !(current < voices) || !d[base]) return

      const at = d[base + 1 + cursor]
      if (!isFinite(at)) return

      ctx.fillStyle = `hsla(${voiceHue(current)}, 75%, 72%, 0.85)`
      ctx.font      = '9px monospace'
      ctx.fillText(at.toFixed(3), 3, 10)
    }
  }
}
</script>

<template lang="pug">
.scope-plot
  canvas(ref="canvas")
</template>

<style lang="stylus" scoped>
</style>
