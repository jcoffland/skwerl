<script>
import Canvas  from './Canvas.js'


export default {
  name: 'SignalPlot',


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
      this.signal = msg.data
      this.draw()
    },


    draw() {
      const canvas = new Canvas(this.$refs.canvas)
      const ctx  = canvas.ctx
      const w    = canvas.w
      const h    = canvas.h
      const midY = h / 2

      canvas.clear()
      canvas.drawGrid(7, 7)

      if (!this.signal || !this.signal.length) return

      // Setup Styling
      ctx.beginPath()
      ctx.strokeStyle = this.ui.color     ?? '#00ccff'
      ctx.lineWidth   = this.ui.lineWidth ?? 1.5
      ctx.lineJoin    = 'round'

      const step = w / (this.signal.length + 1)

      const conv = (val, i) => {
        val = Math.max(-1, Math.min(1, val))
        return [i * step + 0.5, midY - (val * (midY - 1))]
      }

      for (let i = 0; i < this.signal.length; i++) {
        let [x, y] = conv(this.signal[i], i)
        if (i) ctx.lineTo(x, y)
        else ctx.moveTo(x, y)
      }

      ctx.stroke()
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
