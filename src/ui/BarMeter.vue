<script>
import Canvas from './Canvas.js'


export default {
  name: 'BarMeter',


  props: {
    config: {type: Object, required: true},
    ui:     {type: Object, default: {}},
  },


  mounted() {
    this.canvas = new Canvas(this.$refs.canvas, true)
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


    drawMeter(ctx, value, labels, w, h) {
      const pad = this.ui.pad ?? 10

      // Background
      ctx.fillStyle = this.ui.bg ?? '#111'
      ctx.fillRect(0, 0, w, h)

      // Indicator dot
      const min = this.ui.min ?? -1
      const max = this.ui.max ?? 1
      const mid = (max - min) / 2 + min
      const dotX = (value - min) / (max - min) * (w - 4 - 4 * pad) + 2 * pad
      ctx.fillStyle = value < mid ? '#ff4444' : '#44ff44'
      ctx.beginPath()
      ctx.arc(dotX, h / 2, 4, 0, Math.PI * 2)
      ctx.fill()

      // Labels
      ctx.fillStyle = this.ui.textColor ?? '#eee'
      ctx.font      = this.ui.font      ?? '10px monospace'
      ctx.textAlign = 'center'
      const spacing = (w - pad * 2) / (labels.length - 1)
      for (let i = 0; i < labels.length; i++)
        ctx.fillText(labels[i], pad + spacing * i, (h + pad) / 2)
    },


    // Drawn whether or not anything has arrived yet.  The background, the scale
    // and the labels are what say what this IS, and a canvas nothing has painted
    // is transparent -- which reads as broken, not as idle.  At rest the needle
    // sits at zero, which for a correlation meter is the middle and for a
    // unipolar one is the bottom: in both, where nothing is.
    draw() {
      const canvas = this.canvas
      if (!canvas) return

      this.drawMeter(canvas.ctx, this.data?.[0] ?? 0, this.ui.labels ?? [],
        canvas.w, canvas.h)
    }
  }
}
</script>

<template lang="pug">
.ui-bar-meter
  canvas(ref="canvas")
</template>

<style lang="stylus" scoped>
</style>
