<script>
export default {
  name: 'SignalPlot',


  props: {
    signal:    {type: Array,  default: () => []},
    width:     {type: Number, default: 100},
    height:    {type: Number, default: 62},
    lineColor: {type: String, default: '#00ccff'},
    lineWidth: {type: Number, default: 1.5}
  },


  computed: {
    containerStyles() {
      return {
        width: `${this.width}px`,
        height: `${this.height}px`,
        backgroundColor: '#111'
      }
    }
  },


  watch: {
    signal: {handler: 'draw', deep: false}
  },


  mounted() {this.draw()},


  methods: {
    draw() {
      const canvas = this.$refs.canvas
      if (!canvas) return

      const ctx  = canvas.getContext('2d')
      const w    = this.width
      const h    = this.height
      const midY = h / 2

      // Clear Canvas
      ctx.clearRect(0, 0, w, h)

      if (!this.signal || !this.signal.length) return

      // Setup Styling
      ctx.beginPath()
      ctx.strokeStyle = this.lineColor
      ctx.lineWidth   = this.lineWidth
      ctx.lineJoin    = 'round'

      // Shadow for "Electric" glow effect
      ctx.shadowBlur  = 8
      ctx.shadowColor = this.lineColor

      const step = w / (this.signal.length - 1)

      let firstPoint = true

      for (let i = 0; i < this.signal.length; i++) {
        const val = this.signal[i]
        if (val === null) continue

        // Clamp value between -1 and 1
        const clamped = Math.max(-1, Math.min(1, val))

        // Map to Canvas Coordinates
        // Inverted Y: -1 is bottom, 1 is top
        const x = i * step
        const y = midY - (clamped * midY * 0.8); // 0.8 scale to provide padding

        if (firstPoint) {
          ctx.moveTo(x, y)
          firstPoint = false

        } else ctx.lineTo(x, y)
      }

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
  border-radius 4px
  overflow hidden
  display flex
  align-items center
  justify-content center
  box-shadow inset 0 0 10px rgba(0, 0, 0, 0.5)

  canvas
    display block
</style>
