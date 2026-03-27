<script>
import Canvas from './Canvas.js'


export default {
  name: 'Goniometer',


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


    draw() {
      const canvas = this.canvas
      const ctx    = canvas.ctx
      const w      = canvas.w
      const h      = canvas.h

      if (this.audio) this.drawXYTrace(ctx, w, h)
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
