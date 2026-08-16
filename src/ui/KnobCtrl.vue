<script>
import BaseCtrl     from './BaseCtrl.vue'
import {voiceColor} from './voiceColor.js'


let knobID = 0


export default {
  name:    'KnobCtrl',
  extends: BaseCtrl,


  data() {
    return {
      klass:    'knob-ctrl',
      kid:      knobID++,
      modValue: undefined,
      mod:      false,
      arcAngle: 270,
    }
  },


  watch: {
    'config.mod'(mod) {this.modValue = mod},


    modEnabled(enabled) {
      if (enabled)
        this.$root.engine.subscribe(this.config._index, this.onValueMsg)
      else this.$root.engine.unsubscribe(this.config._index, this.onValueMsg)
      this.actualVoices = this.actualValue = undefined
    }
  },


  computed: {
    markerRotation() {
      return 45 + (this.arcAngle * this.getScaledValue(this.ui.marker))
    },


    rotation()       {return 45 + (this.arcAngle * this.percent)},
    setRingStyle()   {return this.getRingStyle(this.percent, 92)},


    // One ring per sounding voice, drawn from where the knob is set to where
    // that voice's modulation took it.  The current voice keeps the white ring
    // and comes last, so it reads on top; the rest sit behind it in the color
    // the Scope gives them, which is how a poly patch shows all of its notes.
    valueRings() {
      const d = this.actualVoices
      if (!d) return []

      const cur   = d[0] | 0
      const rings = []

      const ring = vo => {
        const v = d[vo + 1]
        if (!isFinite(v)) return

        const diff = this.getScaledValue(v) - this.percent
        const live = vo == cur

        rings.push({vo, style: {
          ...this.getRingStyle(diff, 92, this.percent),
          stroke:      live ? undefined : voiceColor(vo, 0.6),
          strokeWidth: live ? undefined : 8,
        }})
      }

      for (let vo = 0; vo < d.length - 1; vo++)
        if (vo != cur) ring(vo)
      ring(cur)

      return rings
    },


    modRotation()  {
      return 45 + (this.arcAngle * (this.modValue + this.percent))
    },


    modRingStyle() {return this.getRingStyle(this.modValue, 84, this.percent)},
    modEnabled()   {return !!this.modValue},


    markerStyle() {
      const color = this.value < this.ui.marker ? '#2e2e2e' : '#cf0f76'
      return {fill: color}
    },
  },


  mounted() {this.modValue = this.config.mod},


  methods: {
    sendMod(value)     {this.sendMsg(this.config._modIndex, value)},
    modChange(...args) {this.setValue('mod',   ...args)},


    getRingStyle(percent, radius, offset = 0) {
      const circ = 2 * Math.PI * radius // c = 2πr
      const len  = Math.abs(percent) * circ * this.arcAngle / 360
      const rot  = 135 + (offset + Math.min(percent, 0)) * this.arcAngle

      return {
        transform:       `rotate(${rot}deg)`,
        strokeDasharray: `${len} ${circ}`
      }
    },


    onDblClick(e) {
      if (e.shiftKey) {
        if (!this.modValue) return
        this.modChange(this.modValue, undefined)
        this.modValue = undefined

      } else this.$super('onDblClick', e)
    },


    onPointerDown(e) {
      this.$super('onPointerDown', e)

      if (this.dragging && e.shiftKey) {
        this.mod      = true
        this.modValue = this.modValue || 0
        this.startP   = this.modValue
        this.startV   = this.modValue
      }
    },


    onPointerMove(e) {
      if (!this.mod) return this.$super('onPointerMove', e)
      if (!this.dragging) return

      const y     = e.clientY
      let percent = this.startP + (this.startY - y) / this.sensitivity

      const newVal = Math.max(-1, Math.min(1, percent))

      if (newVal != this.modValue) {
        this.sendMod(this.modValue = newVal)
        this.config.mod = newVal
      }
    },


    onPointerUp() {
      if (!this.mod) return this.$super('onPointerUp')

      if (!this.dragging) return
      this.dragging = false

      this.mod = false
      if (this.startV != this.modValue)
        this.modChange(this.startV, this.modValue)
    },
  }
}
</script>


<template lang="pug">
svg.knob-svg(viewBox="-100 -100 200 200", width="100%", height="100%")
  defs
    radialGradient#radgrad(cx="0", cy="0", r="84",
      gradientUnits="userSpaceOnUse")
      stop(offset="90%", stop-color="#fff")
      stop(offset="100%", stop-color="#eee")

    linearGradient#shadow(x1="0", y1="-84", x2="0", y2="84",
        gradientUnits="userSpaceOnUse")
      stop(offset="0%" stop-color="#000" stop-opacity="0")
      stop(offset="100%" stop-color="#000" stop-opacity="0.25")

    mask(:id="`mask-${kid}-${rotation}`")
      rect(x="-100", y="-100", width="200", height="200", fill="#fff")

      g(:transform="`rotate(${rotation} 0 0)`")
        line(x1="0", y1="65", x2="0", y2="100", stroke="#000",
          stroke-width="12")

      text.knob-value(fill="#222") {{display}}

  g(:mask="`url(#mask-${kid}-${rotation}`")
    circle.knob-body(r="84", fill="url(#radgrad)")
    circle.knob-shadow(r="84", fill="url(#shadow)")

    polygon.knob-marker(v-if="isFinite(ui.marker)",
      :transform="`rotate(${markerRotation} 0 0)`",
      points="0,84 -15,60, 15,60", :style="markerStyle")

  circle.set-ring(r="92", :style="setRingStyle")
  circle.value-ring(v-for="r in valueRings", :key="r.vo", r="92",
    :style="r.style")

  g.modulation(v-if="this.modValue ?? 0")
    g.mod-indicator(:transform="`rotate(${modRotation} 0 0)`")
      line(x1="0", y1="65", x2="0", y2="87")
    circle.mod-ring(r="84", :style="modRingStyle")
</template>


<style lang="stylus" scoped>
.knob-ctrl
  flex-direction column
  align-items center
  user-select none
  pointer-events none

  .knob-svg
    pointer-events none

    > *
      cursor pointer
      pointer-events auto

    .set-ring, .value-ring, .mod-ring
      fill none
      stroke #cf0f76
      stroke-width 10

    .value-ring
      stroke rgba(#fff, 0.6)
      stroke-width 14

    .modulation
      filter drop-shadow(0 0 1px #222)

      .mod-ring, .mod-indicator
        stroke #0066ff
        stroke-width 6

    .knob-value
      font-size 26pt
      font-weight 600
      text-anchor middle
      dominant-baseline middle
      pointer-events none
</style>