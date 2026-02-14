<script>
export default {
  name: 'SignalPlot',


  props: {
    config:    {type: Object, required: true},
    width:     {type: Number, default: 64},
    height:    {type: Number, default: 64},
    lineColor: {type: String, default: '#00ccff'},
    lineWidth: {type: Number, default: 1.5}
  },


  computed: {
    containerStyles() {
      return {
        signal: undefined,
        width:  `${this.width }px`,
        height: `${this.height}px`,
        backgroundColor: '#111'
      }
    }
  },


  mounted() {
    this.$root.engine.addStateListener(this.config.index, this.onState)
    this.draw()
  },


  unmounted() {
    this.$root.engine.removeStateListener(this.config.index, this.onState)
  },


  methods: {
    onState(index, data) {
      this.signal = data
      this.draw()
    },


    draw() {
      const canvas = this.$refs.canvas
      if (!canvas) return

      const ctx  = canvas.getContext('2d')
      const w    = this.width
      const h    = this.height
      const midY = h / 2

      // Clear Canvas
      ctx.clearRect(0, 0, w, h)

      // Draw grid
      ctx.strokeStyle = '#666'

      // Rows
      for (let i = 0; i < 7; i++) {
        let y = (i + 1) * h / 8
        ctx.beginPath()
        ctx.lineWidth = i == 3 ? 0.6 : 0.2
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }

      // Columns
      for (let i = 0; i < 7; i++) {
        let x = (i + 1) * w / 8
        ctx.beginPath()
        ctx.lineWidth = i == 3 ? 0.6 : 0.2
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }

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
.signal-plot(:style="containerStyles")
  canvas(ref="canvas", :width="width", :height="height")
</template>

<style lang="stylus" scoped>
.signal-plot
  border 1px solid #333
  display flex

  canvas
    display block
</style>
