<script>
import Canvas from './Canvas.js'


export default {
  name: 'SignalPlot',


  props: {
    config:    {type: Object, required: true},
    width:     {type: Number, default: 64},
    height:    {type: Number, default: 64},
    lineColor: {type: String, default: '#00ccff'},
    lineWidth: {type: Number, default: 1.5}
  },


  mounted() {
    this.$root.engine.addStateListener(this.config._index, this.onState)
    this.draw()
  },


  unmounted() {
    this.$root.engine.removeStateListener(this.config._index, this.onState)
  },


  methods: {
    onState(index, data) {
      this.signal = data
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
      ctx.strokeStyle = this.lineColor
      ctx.lineWidth   = this.lineWidth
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

      let [x, y] = conv(this.signal[0], this.signal.length - 1)
      ctx.lineTo(x, y)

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
.signal-plot
  display flex
  background #000
  overflow hidden
  min-height 0
  flex 1
  height 100%

  canvas
    flex 1
    min-height 0
    width 100%
    display block
</style>
