<script>
import Canvas     from './Canvas.js'
import liveInputs from './liveInputs.js'


export default {
  name:   'WaveformPlot',
  mixins: [liveInputs],

  props: {
    ui:     {type: Object},
    config: {type: Object},
    comp:   {type: Object},
 },


  watch: {
    markers:  {handler() {this.draw()}, deep: true},
    liveVals: {handler() {this.draw()}, deep: true},
  },


  computed: {
    // Markers bound to an input follow the value the DSP used, so a modulated
    // one tracks (the mixin's own list is static; this replaces it)
    livePorts() {
      return (this.ui.markers || []).filter(m => m.input).map(m => m.input)
    },


    markers() {
      const l = []

      for (let marker of this.ui.markers || []) {
        const m = Object.assign({}, marker)
        if (m.input) m.port = this.comp.inputs[m.input]
        else if (m.state) m.port = this.comp.state[m.state]
        l.push(m)
      }

      return l
    }
  },


  data() {
    return {
      data: null,
    }
  },


  mounted() {
    this.draw()
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)

    for (let marker of this.markers)
      if (marker.state)
        this.$root.engine.addMsgListener(marker.port._index, this.onMessage)
  },


  unmounted() {
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)

    for (let marker of this.markers)
      if (marker.state)
        this.$root.engine.removeMsgListener(marker.port._index, this.onMessage)
  },


  methods: {
    onMessage(msg) {
      if (msg.index == this.config._index) this.data = msg.data
      else for (let marker of this.markers)
        if (msg.index == marker.port._index)
          marker.port.value = msg.data

      this.draw()
    },


    getMarkerValue(marker) {
      const value = marker.input ? this.live(marker.input) : marker.port.value
      const min   = marker.port.min || 0
      const max   = marker.port.max || 1
      return (value - min) / (max - min)
    },


    draw() {
      const canvas = new Canvas(this.$refs.canvas)
      const ctx  = canvas.ctx
      const w    = canvas.w
      const h    = canvas.h

      canvas.clear()
      canvas.drawGrid(7, 7)

      // Markers
      for (let marker of this.markers) {
        ctx.beginPath()
        ctx.strokeStyle = marker.color || '#bbbb00'
        ctx.lineWidth   = marker.width || 1

        const value = this.getMarkerValue(marker)
        if (marker.vertical) {
          const x = Math.round(w * value)
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)

        } else {
          const y = h - Math.round(h * value)
          ctx.moveTo(0, y)
          ctx.lineTo(w, y)
        }

        ctx.stroke()
      }

      if (!this.data) return

      // Signal
      const channels = this.config.channels || 2
      const samples  = this.data.length / channels

      for (let ch = 0; ch < channels; ch++) {
        ctx.beginPath()

        for (let i = 0; i < samples; i++) {
          const x = (i / samples) * w
          const v = this.data[ch * samples + i]
          const y = h / 2 - v * h * 0.5

          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        // multi-channel coloring
        ctx.strokeStyle = `hsl(${300 + ch * 60}, 70%, 60%)`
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
</style>
