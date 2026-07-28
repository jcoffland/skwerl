<script>
import Canvas     from './Canvas.js'
import liveInputs from './liveInputs.js'

const IDLE    = 0
const ATTACK  = 1
const DECAY   = 2
const SUSTAIN = 3
const RELEASE = 4


export default {
  name:       'Envelope',
  mixins:     [liveInputs],
  liveInputs: ['attack', 'decay', 'sustain', 'release'],


  props: {
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
    comp:   {type: Object},
  },


  watch: {
    'comp.inputs': {
      handler() {this.draw()},
      deep:     true,
    },

    liveVals: {
      handler() {this.draw()},
      deep:     true,
    },
  },


  computed: {
    attack()  {return this.scale(this.live('attack', 0))},
    decay()   {return this.scale(this.live('decay', 0))},
    sustain() {return this.live('sustain')},
    release() {return this.scale(this.live('release', 0))},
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
      this.voices = msg.data
      this.draw()
    },


    scale(x) {return Math.log2(x + 1) / Math.log2(9)},


    draw() {
      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const margin = 5
      const w      = canvas.w - 2 * margin
      const h      = canvas.h - 2 * margin
      const maxW   = w / 3

      const sY     = h * (1 - this.sustain)
      const aW     = this.attack  * maxW
      const dW     = this.decay   * maxW
      const rW     = this.release * maxW
      const rX     = w * 2 / 3
      const bridge = aW + dW

      const pts = [
        {x: 0,       y: h},
        {x: aW,      y: 0},  // Attack
        {x: bridge,  y: sY}, // Decay
        {x: rX,      y: sY}, // Bridge
        {x: rX + rW, y: h}   // Decay
      ]

      canvas.clear('#2e2e2e')

      // Grid
      ctx.strokeStyle = '#555'
      ctx.lineWidth   = 1
      const step = (canvas.h - 2) / 4
      ctx.beginPath()
      for (let i = 0; i < 5; i++) {
        ctx.moveTo(0, i * step)
        ctx.lineTo(canvas.w, i * step)
      }
      ctx.stroke()

      ctx.translate(margin, margin)
      ctx.strokeStyle = '#00ffcc'
      ctx.fillStyle   = '#00ffcc'
      ctx.lineWidth   = 1.5

      const bend = (p1, p2) => {
        const midX = (p1.x + p2.x) / 2
        const midY = (p1.y + p2.y) / 2
        const dX   = (p2.x - p1.x) * 0.15
        const dY   = (p2.y - p1.y) * 0.15
        ctx.quadraticCurveTo(midX - dX, midY + dY, p2.x, p2.y)
      }

      // Attack and Decay stages
      ctx.beginPath()
      ctx.moveTo(pts[0].x, pts[0].y)
      bend(pts[0], pts[1])
      bend(pts[1], pts[2])
      ctx.stroke()

      // Dashed sustain bridge
      ctx.setLineDash([5, 5])
      ctx.beginPath()
      ctx.moveTo(pts[2].x, pts[2].y)
      ctx.lineTo(pts[3].x, pts[3].y)
      ctx.stroke()
      ctx.setLineDash([])

      // Release stage
      ctx.beginPath()
      ctx.moveTo(pts[3].x, pts[3].y)
      bend(pts[3], pts[4])
      ctx.stroke()

      // Markers
      for (const i of [1, 2, 4]) {
        ctx.beginPath()
        ctx.arc(pts[i].x, pts[i].y, 4, 0, Math.PI * 2)
        ctx.fill()
      }

      // Voice indicators mapped to stage slopes
      for (let i = 0; i < (this.voices?.length ?? 0); i += 2) {
        const stage = this.voices[i + 0]
        const level = this.voices[i + 1]

        const vY = h * (1 - level)
        let vX   = 0

        switch (stage) {
        case IDLE: continue
        case ATTACK: vX = aW * level; break

        case DECAY:
          const dRange = 1 - this.sustain
          const dProg  = dRange ? (1 - level) / dRange : 0
          vX = aW + (dW * dProg)
          break

        case SUSTAIN: vX = bridge; break

        case RELEASE:
          const p = this.sustain ? (this.sustain - level) / this.sustain : 0
          vX = rX + (rW * p)
          break
        }

        ctx.fillStyle = '#fff'
        ctx.beginPath()
        ctx.arc(vX, vY, 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
}
</script>


<template lang="pug">
.envelope-ui
  canvas(ref="canvas")
</template>


<style lang="stylus">
.envelope-ui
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