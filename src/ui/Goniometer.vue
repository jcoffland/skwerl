<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling, scaleOf} from './Canvas.js'
import stateSub from './stateSub.js'
import elBox from './elBox.js'


export default {
  name:      'Goniometer',
  mixins:    [elBox, stateSub, rescaling()],
  panel:     true,
  panelIcon: 'fa-circle-o',


  props: {
    config: {type: Object, required: true},
    ui:     {type: Object, default: {}},
  },


  mounted() {this.draw()},


  methods: {
    onMessage(msg) {
      this.audio = msg.data
      this.draw()
    },


    drawXYTrace(ctx, w, h) {
      const data  = this.audio
      const end   = data[0] | 0
      const midX  = w / 2
      const midY  = h / 2
      const scale = Math.min(w, h) * 0.45

      // Persistence fade
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)'
      ctx.fillRect(0, 0, w, h)

      // Draw vector trace (Lissajous)
      ctx.strokeStyle = '#00f2ff'
      ctx.lineWidth = 1.5
      ctx.lineJoin = 'round'
      ctx.beginPath()

      let first = true
      let idx = this.lastIdx == undefined ? 1 : this.lastIdx
      for (let i = 0; i < data.length; i += 2) {
        // Rotate 45 degrees to match standard Goniometer view
        const l = data[idx + 0]
        const r = data[idx + 1]
        const x = midX + (l - r) * 0.707 * scale
        const y = midY - (l + r) * 0.707 * scale

        first ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
        first = false

        idx += 2
        if (data.length <= idx) idx = 1
        if (idx == end) break
      }

      this.lastIdx = idx

      ctx.stroke()
    },


    // The bitmap is kept between frames: the fade trail IS the frames before
    // this one, and a Canvas clears as it is built.  So it is rebuilt only when
    // the box has actually changed size -- which loses the trail, there being
    // nowhere to have kept it -- and not once per frame.
    //
    // Which also means it cannot be built once at mount: an element mounted
    // into a box with no size yet would hold a canvas of no size for good, and
    // draw nothing into it ever after.
    surface() {
      const el = this.$refs.canvas
      if (!el?.clientWidth || !el.clientHeight) return null

      // ...or its scale (see Canvas.scaleOf)
      // ...within the half pixel a fitted size may sit off the box by
      const c = this.canvas
      if (!c || 1 < Math.abs(c.w - el.clientWidth) ||
        1 < Math.abs(c.h - el.clientHeight) || c.scale != scaleOf(el))
        this.canvas = new Canvas(el, true)

      return this.canvas
    },


    draw() {
      const canvas = this.surface()
      if (!canvas) return

      // An empty FIELD before there is a signal, rather than an empty canvas:
      // this one is alpha and fades rather than clears (see drawXYTrace), so
      // with nothing to plot it never paints itself at all and shows through.
      if (!this.audio) return canvas.clear()

      this.drawXYTrace(canvas.ctx, canvas.w, canvas.h)
    }
  }
}
</script>

<template lang="pug">
.goniometer
  canvas(ref="canvas")
</template>

<style lang="stylus" scoped>
</style>
