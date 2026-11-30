<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}   from './Canvas.js'
import stateSub from './stateSub.js'
import elBox from './elBox.js'


const yPlot = (ctx, points, fill, offset, w, h, speed) => {
  const size   = points.length
  const startX = w - (fill - 1) * speed

  ctx.beginPath()

  for (let i = 0; i < fill; i++) {
    const idx = (offset - fill + size + i + 1) % size
    const x = startX + (i * speed)
    const y = points[idx]

    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
  }
}


export default {
  name:      'CompressorView',
  mixins:    [elBox, stateSub, rescaling()],
  panel:     true,
  panelIcon: 'fa-compress',


  props: {
    config: {type: Object, required: true},
    ui:     {type: Object, default: {}},
  },


  mounted() {this.draw()},


  methods: {
    onMessage(msg) {
      this.state = msg.data
      this.draw()
    },


    drawGR(ctx, gr, thresh, w, h) {
      const dbToY = db => -h * db / 60
      const dotX = ((thresh + 60) / 60) * w
      const dotY = dbToY(thresh + gr)

      ctx.fillStyle = '#ff4444'
      ctx.beginPath()
      ctx.arc(dotX, dotY, 3, 0, Math.PI * 2)
      ctx.fill()
    },


    drawCompGraph(ctx, thresh, ratio, knee, w, h) {
      // Draw compressor transfer function
      const dbToY = db => -h * db / 60
      const xToDb = x  => (x / w) * 60 - 60

      ctx.strokeStyle = '#fff'
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'

      // Transfer curve
      ctx.beginPath()
      for (let x = 0; x <= w; x++) {
        const hkn  = knee * 0.5
        const inDb = xToDb(x)
        let outDb  = inDb

        if (0 < knee &&  thresh - hkn < inDb && inDb < thresh + hkn) {
          const t = (inDb - (thresh - hkn)) / knee
          outDb = (thresh - hkn) + t * knee +
            ((1 / ratio - 1) * knee * t * t) * 0.5

        } else if (thresh < inDb) outDb = thresh + (inDb - thresh) / ratio

        x ? ctx.lineTo(x, dbToY(outDb)) : ctx.moveTo(x, dbToY(outDb))
      }
      ctx.stroke()
    },


    drawCompWave(ctx, state, inLevel, outLevel, w, h) {
      // Scrolling waveform
      const dbToY = db => -h * db / 60

      const speed     = 4
      const maxPoints = Math.ceil(w / speed) + 1

      if (!state.init) {
        state.init   = true
        state.input  = new Float32Array(maxPoints)
        state.output = new Float32Array(maxPoints)
        state.offset = 0
        state.fill   = 0
      }

      state.offset = (state.offset + 1) % maxPoints
      if (state.fill < maxPoints) state.fill++
      state.input[state.offset]  = dbToY(inLevel)
      state.output[state.offset] = dbToY(outLevel)

      ctx.clearRect(0, 0, w, h)

      // Input
      yPlot(ctx, state.input, state.fill, state.offset, w, h, speed)
      ctx.lineTo(w, h)
      ctx.lineTo(0, h)
      ctx.closePath()
      ctx.fillStyle = 'hsl(40, 70%, 50%)'
      ctx.fill()

      // Output
      yPlot(ctx, state.output, state.fill, state.offset, w, h, speed)
      ctx.strokeStyle = 'hsl(130, 90%, 60%)'
      ctx.lineWidth = 2
      ctx.stroke()
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been
      // laid out yet.  A message arriving in that window used to throw out of
      // the engine's queue and take every other listener's update with it.
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const w      = canvas.w
      const h      = canvas.h

      if (!this.state || !this.state.length) return
      const [link, grL, grR, thresh, ratio, knee, inL, inR, outL, outR] =
        this.state

      if (link != this.lastLink) this.waveState = [{}, {}]

      if (link) {
        this.drawCompWave(ctx, this.waveState[0], inL, outL, w, h)
        canvas.drawGrid(3, 3)
        this.drawCompGraph(ctx, thresh, ratio, knee, w, h)
        this.drawGR(ctx, grL, thresh, w, h)

      } else {
        ctx.save()
        ctx.scale(1, 0.5)
        this.drawCompWave(ctx, this.waveState[0], inL, outL, w, h)
        canvas.drawGrid(3, 3)

        ctx.translate(0, h)
        this.drawCompWave(ctx, this.waveState[1], inR, outR, w, h)
        canvas.drawGrid(3, 3)
        ctx.restore()

        this.drawCompGraph(ctx, thresh, ratio, knee, w, h)
        this.drawGR(ctx, grL, thresh, w, h)
        this.drawGR(ctx, grR, thresh, w, h)
      }

      this.lastLink = link
    }
  }
}
</script>

<template lang="pug">
.compressor-view
  canvas(ref="canvas")
</template>

<style lang="stylus" scoped>
</style>
