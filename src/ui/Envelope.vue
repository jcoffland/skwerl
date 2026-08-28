<script>
import Canvas       from './Canvas.js'
import voiceDraw    from './voiceDraw.js'
import {voiceColor} from './voiceColor.js'

const IDLE    = 0
const ATTACK  = 1
const DECAY   = 2
const SUSTAIN = 3
const RELEASE = 4

const MARGIN = 5


// The ADSR's shape and where each voice has got to in it.  Both are per voice:
// modulate a time or the sustain level and every note that took a different
// value draws its own envelope, in the color the Scope and the filter give that
// voice.  The newest note is the bright one; the rest sit faint behind it.
//
// The stage/level payload (`[stage, level]` per voice) says where the dots go;
// which envelope each dot runs along comes from the ports (see liveInputs).
export default {
  name:      'Envelope',
  panel:     true,
  panelIcon: 'fa-bar-chart',
  mixins:     [voiceDraw],
  liveInputs: ['attack', 'decay', 'sustain', 'release'],


  props: {
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
    comp:   {type: Object},
  },


  computed: {
    shapes() {return this.voiceDraws('attack', vo => this.env(vo))},
  },


  mounted() {
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
  },


  unmounted() {
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
  },


  methods: {
    onMessage(msg) {
      this.stages = msg.data
      this.redraw()
    },


    // Times are drawn on a curve of their own, so a short attack is visible
    // next to a long release
    scale(x) {return Math.log2(x + 1) / Math.log2(9)},


    // One voice's envelope, as the four numbers that shape it
    env(vo) {
      return {
        a: this.scale(this.liveAt('attack',  vo, 0.2)),
        d: this.scale(this.liveAt('decay',   vo, 0.7)),
        s: this.liveAt('sustain', vo, 0.7),
        r: this.scale(this.liveAt('release', vo, 0.3)),
      }
    },


    // ...and where that puts it on the canvas.  Attack and decay share the
    // first third each, the sustain bridge runs to two thirds, and the release
    // takes what is left.
    geom(e, w, h) {
      const maxW = w / 3
      const aW   = e.a * maxW
      const dW   = e.d * maxW

      return {aW, dW, rW: e.r * maxW, rX: w * 2 / 3, sY: h * (1 - e.s),
        bridge: aW + dW}
    },


    // A stage's slope, drawn with a slight bend rather than straight
    bend(ctx, p1, p2) {
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const dX   = (p2.x - p1.x) * 0.15
      const dY   = (p2.y - p1.y) * 0.15
      ctx.quadraticCurveTo(midX - dX, midY + dY, p2.x, p2.y)
    },


    shape(ctx, e, w, h, live) {
      const g = this.geom(e, w, h)

      const pts = [
        {x: 0,             y: h},
        {x: g.aW,          y: 0},    // Attack
        {x: g.bridge,      y: g.sY}, // Decay
        {x: g.rX,          y: g.sY}, // Bridge
        {x: g.rX + g.rW,   y: h},    // Release
      ]

      this.pen(ctx, e.vo, live)

      ctx.beginPath()
      ctx.moveTo(pts[0].x, pts[0].y)
      this.bend(ctx, pts[0], pts[1])
      this.bend(ctx, pts[1], pts[2])
      ctx.stroke()

      ctx.setLineDash([5, 5])
      ctx.beginPath()
      ctx.moveTo(pts[2].x, pts[2].y)
      ctx.lineTo(pts[3].x, pts[3].y)
      ctx.stroke()
      ctx.setLineDash([])

      ctx.beginPath()
      ctx.moveTo(pts[3].x, pts[3].y)
      this.bend(ctx, pts[3], pts[4])
      ctx.stroke()

      // Handles, on the shape being played -- one set of them is a reading, and
      // sixteen is a smear
      if (!live) return
      ctx.fillStyle = voiceColor(e.vo)
      for (const i of [1, 2, 4]) {
        ctx.beginPath()
        ctx.arc(pts[i].x, pts[i].y, 4, 0, Math.PI * 2)
        ctx.fill()
      }
    },


    // Where a voice has got to, along its OWN envelope: the level is what the
    // component reports, and the stage says which slope to put it on
    dot(ctx, vo, stage, level, w, h, live) {
      const e = this.env(vo)
      const g = this.geom(e, w, h)
      let x   = 0

      switch (stage) {
      case IDLE: return
      case ATTACK: x = g.aW * level; break

      case DECAY: {
        const range = 1 - e.s
        x = g.aW + g.dW * (range ? (1 - level) / range : 0)
        break
      }

      case SUSTAIN: x = g.bridge; break

      case RELEASE:
        x = g.rX + g.rW * (e.s ? (e.s - level) / e.s : 0)
        break
      }

      ctx.fillStyle = voiceColor(vo, live ? 1 : 0.6, live ? 74 : 62)
      ctx.beginPath()
      ctx.arc(x, h * (1 - level), live ? 4 : 3, 0, Math.PI * 2)
      ctx.fill()
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been
      // laid out yet.  A message arriving in that window used to throw out of
      // the engine's queue and take every other listener's update with it.
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const w      = canvas.w - 2 * MARGIN
      const h      = canvas.h - 2 * MARGIN

      canvas.clear()
      canvas.drawGrid(3, 0)
      ctx.translate(MARGIN, MARGIN)

      const shapes = this.shapes
      for (let i = 0; i < shapes.length; i++)
        this.shape(ctx, shapes[i], w, h, i == shapes.length - 1)

      const cur = this.liveCurrent('attack')
      const st  = this.stages

      for (let vo = 0; vo * 2 < (st?.length ?? 0); vo++)
        this.dot(ctx, vo, st[vo * 2], st[vo * 2 + 1], w, h, vo == cur)
    },
  },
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
