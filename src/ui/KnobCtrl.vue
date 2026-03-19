<script>
import BaseCtrl     from './BaseCtrl.vue'
import BaseCtrlTmpl from './BaseCtrlTmpl.vue'


let knobID = 0


export default {
  name:    'KnobCtrl',
  extends: BaseCtrl,
  components: {BaseCtrlTmpl},


  data() {
    return {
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
      this.actualValue = undefined
    }
  },


  computed: {
    size() {return this.ui.large ? 80 : 44},


    markerRotation() {
      return 45 + (this.arcAngle * this.getScaledValue(this.ui.marker))
    },


    rotation()       {return 45 + (this.arcAngle * this.percent)},
    setRingStyle()   {return this.getRingStyle(this.percent, 92)},


    valueRingStyle() {
      const diff = this.getScaledValue(this.actualValue) - this.percent
      return this.getRingStyle(diff, 92, this.percent)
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
BaseCtrlTmpl.knob-container(ref="tmpl", v-bind="$props", v-model="editValue",
  @change="onEditChange")

  svg.knob-svg(:style="{width: `${size}px`, height: `${size}px`}",
      viewBox="-100 -100 200 200")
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

        text.knob-value(:style="{'font-size': `${ui.large ? 26 : 28}pt`}",
          fill="#222") {{display}}

    g(:mask="`url(#mask-${kid}-${rotation}`")
      circle.knob-body(r="84", fill="url(#radgrad)")
      circle.knob-shadow(r="84", fill="url(#shadow)")

      polygon.knob-marker(v-if="isFinite(ui.marker)",
        :transform="`rotate(${markerRotation} 0 0)`",
        points="0,84 -15,60, 15,60", :style="markerStyle")

    circle.set-ring(r="92", :style="setRingStyle")
    circle.value-ring(r="92", :style="valueRingStyle",
      v-if="actualValue != undefined")

    g.modulation(v-if="this.modValue ?? 0")
      g.mod-indicator(:transform="`rotate(${modRotation} 0 0)`")
        line(x1="0", y1="65", x2="0", y2="87")
      circle.mod-ring(r="84", :style="modRingStyle")
</template>


<style lang="stylus" scoped>
.knob-container
  display flex
  flex-direction column
  align-items center
  cursor pointer
  user-select none
  position relative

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
    font-weight 600
    text-anchor middle
    dominant-baseline middle
    pointer-events none
</style>