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


    drawGoniometer(ctx, w, h) {
      const [lPeak, rPeak, mLvl, sLvl, corr] = this.state
      const midX = w / 2
      const midY = h / 2
      const margin = 20
      const scopeH = h - margin // Reserve bottom area for phase meter
      const scale = Math.min(w, scopeH) * 0.45

      // 1. Phosphor Persistence (Slow Fade)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.15)'
      ctx.fillRect(0, 0, w, h)

      // 2. Draw Reference Grid (Diamond)
      ctx.strokeStyle = '#222'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(midX, midY - scale); ctx.lineTo(midX + scale, midY)
      ctx.lineTo(midX, midY + scale); ctx.lineTo(midX - scale, midY)
      ctx.closePath(); ctx.stroke()

      // 3. Coordinate Rotation (45 degrees)
      // We use the peak L/R values to draw the vector trace
      const x = (lPeak - rPeak) * 0.707 * scale
      const y = (lPeak + rPeak) * 0.707 * scale

      // 4. Draw Vector Trace
      ctx.strokeStyle = '#00f2ff'
      ctx.shadowBlur = 8
      ctx.shadowColor = '#00f2ff'
      ctx.lineWidth = 2
      ctx.lineCap = 'round'

      ctx.beginPath()
      ctx.moveTo(midX, midY)
      ctx.lineTo(midX + x, midY - y)
      ctx.stroke()
      ctx.shadowBlur = 0

      // 5. Phase Correlation Meter (Bottom Bar)
      const barY = h - 10
      const barW = w * 0.8
      const barX = (w - barW) / 2

      // Background
      ctx.fillStyle = '#111'
      ctx.fillRect(barX, barY - 2, barW, 4)

      // Indicator Dot
      // corr is -1 (Left/Red) to +1 (Right/Cyan)
      const dotX = barX + (barW * 0.5) + (corr * barW * 0.5)
      ctx.fillStyle = corr < 0 ? '#ff4444' : '#00f2ff'
      ctx.beginPath()
      ctx.arc(dotX, barY, 4, 0, Math.PI * 2)
      ctx.fill()

      // Labels for Phase Meter
      ctx.fillStyle = '#666'
      ctx.font = '10px monospace'
      ctx.textAlign = 'center'
      ctx.fillText('-1', barX, barY - 8)
      ctx.fillText('0', barX + barW * 0.5, barY - 8)
      ctx.fillText('+1', barX + barW, barY - 8)
    },


    draw() {
      const canvas = this.canvas
      const ctx    = canvas.ctx
      const w      = canvas.w
      const h      = canvas.h

      if (this.audio) this.drawXYTrace(ctx, w, h)

      if (!this.state || !this.state.length) return
      //this.drawGoniometer(ctx, w, h)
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
