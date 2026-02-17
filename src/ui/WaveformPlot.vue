<template>
  <div class="waveform">
    <canvas ref="canvas"></canvas>
  </div>
</template>

<script>
export default {
  name: 'WaveformPlot',

  props: {
    config: {type: Object, required: true},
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
      const canvas = this.$refs.canvas
      const ctx    = canvas.getContext('2d')

      const w = canvas.width
      const h = canvas.height

      ctx.clearRect(0, 0, w, h)

      // grid
      ctx.strokeStyle = '#222'
      ctx.lineWidth = 1

      for (let i = 1; i < 8; i++) {
        const y = (i / 8) * h
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }

      const samples = this.data.length / this.channels
      const sliceH  = h / this.channels

      for (let c = 0; c < this.channels; c++) {
        const offsetY = c * sliceH + sliceH / 2

        ctx.beginPath()

        for (let i = 0; i < samples; i++) {
          const x = (i / samples) * w
          const v = this.data[c * samples + i]
          //const y = offsetY - v * sliceH * 0.4
          const y = h / 2 + v * h * 0.48

          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        // multi-channel coloring
        ctx.strokeStyle = `hsl(${120 + c * 60}, 70%, 60%)`
        ctx.lineWidth   = 1
        ctx.stroke()
      }
    }
  }
}
</script>

<style scoped>
.waveform {
  width: 100%;
  height: 100%;
  background: #0e0e0e;
  border-radius: 8px;
  overflow: hidden;
}

canvas {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
