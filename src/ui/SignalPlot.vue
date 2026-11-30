<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}       from './Canvas.js'
import stateSub     from './stateSub.js'
import {voicePen, soloColor, elHue} from './voiceColor.js'
import elBox from './elBox.js'

const HEAD = 3


// A curve a component computed for display: a wavetable frame, a shaper's
// transfer curve, a waveshaper's cycle.
//
// Two payloads arrive here.  A bare one is the curve itself and is drawn as it
// always was.  One that starts with a NaN is per voice -- [NaN, current,
// points] then [live, ...points] each -- and every sounding voice is drawn, the
// newest bright on top and the rest faint behind it, the way the Scope and the
// filter response do (see VoicePlot).
export default {
  name:      'SignalPlot',
  mixins:    [elBox, stateSub, rescaling()],
  panel:     true,
  panelIcon: 'fa-line-chart',


  props: {
    config: {type: Object, required: true},
    ui:     {type: Object, default: {}},
  },


  mounted() {this.draw()},


  // The phosphor the face element asked for (see voiceColor.js)
  computed: {
    hue() {return elHue(this.ui)},
  },


  methods: {
    onMessage(msg) {
      this.signal = msg.data
      this.draw()
    },


    // One curve, as a polyline across the width
    trace(ctx, d, from, points) {
      const w    = this.w
      const midY = this.h / 2
      const step = w / (points + 1)

      ctx.beginPath()

      for (let i = 0; i < points; i++) {
        const v = Math.max(-1, Math.min(1, d[from + i]))
        const x = i * step + 0.5
        const y = midY - v * (midY - 1)

        if (i) ctx.lineTo(x, y)
        else ctx.moveTo(x, y)
      }

      ctx.stroke()
    },


    // Every sounding voice, the current one last so it lands on top
    voices(ctx, d) {
      const cur    = d[1] | 0
      const points = d[2] | 0
      const stride = points + 1
      const voices = points ? (d.length - HEAD) / stride : 0

      for (let pass = 0; pass < 2; pass++)
        for (let vo = 0; vo < voices; vo++) {
          const live = vo == cur
          if (live != !!pass) continue

          const base = HEAD + vo * stride
          if (!d[base]) continue

          voicePen(ctx, vo, live, this.hue)
          this.trace(ctx, d, base + 1, points)
        }
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been
      // laid out yet.  A message arriving in that window used to throw out of
      // the engine's queue and take every other listener's update with it.
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const d      = this.signal

      this.w = canvas.w
      this.h = canvas.h

      canvas.clear()
      canvas.drawGrid(7, 7)

      if (!d || !d.length) return
      if (isNaN(d[0])) return this.voices(ctx, d)

      ctx.strokeStyle = this.ui.color     ?? soloColor(this.hue)
      ctx.lineWidth   = this.ui.lineWidth ?? 1.5
      ctx.lineJoin    = 'round'
      this.trace(ctx, d, 0, d.length)
    }
  }
}
</script>

<template lang="pug">
.signal-plot
  canvas(ref="canvas")
</template>

<style lang="stylus" scoped>
</style>
