<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling} from '../ui/Canvas.js'


export default {
  name: 'LevelMeter',
  mixins: [rescaling()],


  props: {
    value: {type: Number,  default: 0},
    log:   {type: Boolean, default: false},
    gap:   {type: Number,  default: 1},
    segs:  {type: Number,  default: 8},
  },


  data() {
    return {
      peak:          0,
      peakDecayRate: 2.5,
      peakHold:      0.25,
      peakLevel:     0,
      peakTimer:     0,
      lastTime:      0,
    }
  },


  watch: {
    value() {this.draw()},
    peak()  {this.draw()},
  },


  computed: {
    level() {
      let v = Math.max(0, Math.min(1, this.value))
      if (this.log && 0 < v) v = 1 + Math.log10(v) / 3
      return Math.max(0, Math.min(1, v))
    },


    peakSeg() {
      let idx = Math.round(this.peakLevel * this.segs) - 1
      return Math.max(-1, Math.min(idx, this.segs - 1))
    },
  },


  mounted() {
    this.height   = this.$el.clientHeight
    this.lastTime = Date.now()
    this.draw()
  },


  beforeUnmount() {cancelAnimationFrame(this.aid)},


  methods: {
    getPeak() {
      cancelAnimationFrame(this.aid)

      const now     = Date.now()
      const dt      = (now - this.lastTime) / 1000
      this.lastTime = now

      if (this.peakLevel <= this.level) {
        this.peakLevel = this.level
        this.peakTimer = this.peakHold

      } else if (0 < this.peakTimer) this.peakTimer -= dt
      else this.peakLevel =
        Math.max(0, this.peakLevel - this.peakDecayRate * dt)

      const lastPeak = this.peak
      this.peak = Math.floor(this.peakLevel * this.segs)

      if (this.peak) this.aid = requestAnimationFrame(() => this.getPeak())

      return this.peak
    },


    draw() {
      const canvas = new Canvas(this.$refs.canvas)
      const ctx  = canvas.ctx
      const w    = canvas.w
      const h    = canvas.h
      const segH = (h - (this.segs - 1) * this.gap) / this.segs
      const peak = this.getPeak()

      canvas.clear()

      for (let seg = 0; seg < this.segs; seg++) {
        const v      = seg / this.segs
        const active = v < this.level
        const isPeak = !active && peak && peak == seg
        if (!active && !isPeak) continue

        const y   = seg * (this.gap + segH)
        const hue = (1 - v) * 120
        ctx.fillStyle = `hsl(${hue},80%,50%)`
        ctx.fillRect(0, h - y - segH, w, isPeak ? 1 : segH)
      }
    }
  }
}
</script>


<template lang="pug">
.level-meter
  canvas(ref="canvas")
  .percent {{Math.round(Math.max(0, Math.min(1, value)) * 100)}}%
</template>


<style lang="stylus">
.level-meter
  position relative
  display flex
  background #000
  overflow hidden
  min-height 0
  height 100%
  container-type inline-size

  canvas
    flex 1
    min-height 0
    width 100%
    display block

  .percent
    position absolute
    left 50%
    top 50%
    transform translate(-50%, -50%)
    font-size 40cqw
    font-weight 600
    color #ddd
    text-shadow 1px 1px 2px rgba(#000, 1)
</style>
