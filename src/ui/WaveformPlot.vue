<script>
import Canvas from './Canvas.js'


export default {
  name: 'WaveformPlot',

  props: {
    config:  {type: Object, required: true},
    markers: {type: Array,  default: []},
  },

  data() {
    return {
      data:     null,
      channels: 4,
    }
  },


  mounted() {
    this.$root.engine.addStateListener(this.config.index, this.onState)
  },


  unmounted() {
    this.$root.engine.removeStateListener(this.config.index, this.onState)
  },


  methods: {
    onState(index, data) {
      this.data = data
      this.draw()
    },


    draw() {
      const canvas = new Canvas(this.$refs.canvas)
      const ctx  = canvas.ctx
      const w    = canvas.w
      const h    = canvas.h

      canvas.clear()
      canvas.drawGrid(7, 7)

      // grid
      ctx.strokeStyle = '#1a1a1a'
      ctx.lineWidth   = 1

      for (let i = 1; i < 8; i++) {
        const y = (i / 8) * h
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }

      // Markers
      for (let marker of this.markers) {
        ctx.beginPath()
        ctx.strokeStyle = marker.color || '#bbbb00'
        ctx.lineWidth   = marker.width || 1

        if (marker.vertical) {
          const x = Math.round(w * marker.value)
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)

        } else {
          const y = h - Math.round(h * marker.value)
          ctx.moveTo(0, y)
          ctx.lineTo(w, y)
        }

        ctx.stroke()
      }

      // Signal
      const samples = this.data.length / this.channels
      const sliceH  = h / this.channels

      for (let c = 0; c < this.channels; c++) {
        const offsetY = c * sliceH + sliceH / 2

        ctx.beginPath()

        for (let i = 0; i < samples; i++) {
          const x = (i / samples) * w
          const v = this.data[c * samples + i]
          const y = h / 2 - v * h * 0.48

          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        // multi-channel coloring
        const color = `hsl(${120 + c * 60}, 70%, 60%)`
        ctx.strokeStyle = color
        ctx.lineWidth   = 1.5
        ctx.stroke()
      }
    }
  }
}
</script>


<template lang="pug">
.waveform-plot
  canvas(ref="canvas")
</template>


<style lang="stylus" scoped>
.waveform-plot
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
