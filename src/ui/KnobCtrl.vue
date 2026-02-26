<script>
export default {
  name: 'AudioKnob',

  props: {
    config: {type: Object,  default: {}},
    mod:    {type: Boolean, default: false},
  },


  data() {
    return {
      value:       0,
      modPercent:  0,
      dragging:    false,
      startY:      0,
      startP:      0,
      sensitivity: 200,
      arcAngle:    270,
    }
  },


  watch: {
    'config.value'(value) {this.value = value}
  },


  computed: {
    size()    {return this.config.large ? 70 : 42},
    min()     {return this.config.min  || 0},
    max()     {return this.config.max  || 1},
    step()    {return this.config.step || 0.000001},
    percent() {return this.getScaledValue(this.value)},


    display() {
      let format = this.config.format || 'string'
      return this.$fmt[format](this.value)
    },


    markerRotation() {
      return 45 + (this.arcAngle * this.getScaledValue(this.config.marker))
    },


    rotation()       {return 45 + (this.arcAngle * this.percent)},
    setRingStyle()   {return this.getRingStyle(this.percent, 92)},
    valueRingStyle() {return this.getRingStyle(0, 92, this.percent)}, // TODO


    modRotation()  {
      return 45 + (this.arcAngle * (this.modPercent + this.percent))
    },


    modRingStyle() {
      return this.getRingStyle(this.modPercent, 80, this.percent)
    },


    markerStyle() {
      const color = this.value < this.config.marker ? '#2a2a2a' : '#cf0f76'
      return {fill: color}
    },
  },


  mounted() {this.value = this.config.value || 0},


  methods: {
    getScaledValue(value) {
      const v = Math.max(this.min, Math.min(this.max, value))
      const p = (v - this.min) / (this.max - this.min)
      if (this.config.scale == 'log') return Math.log10(99 * p + 1) / 2
      return p
    },


    getRingStyle(percent, radius, offset = 0) {
      const circ = 2 * Math.PI * radius // c = 2πr
      const len  = Math.abs(percent) * circ * this.arcAngle / 360
      const rot  = 135 + (offset + Math.min(percent, 0)) * this.arcAngle

      return {
        transform:       `rotate(${rot}deg)`,
        strokeDasharray: `${len} ${circ}`
      }
    },


    startDrag(e) {
      if (e.buttons != 1) return

      this.dragging = true
      this.startY   = e.touches ? e.touches[0].clientY : e.clientY
      this.startP   = this.mod ? this.modPercent : this.percent
      this.startV   = this.value

      window.addEventListener('mousemove', this.onDrag)
      window.addEventListener('mouseup',   this.stopDrag)
      window.addEventListener('touchmove', this.onDrag, {passive: false})
      window.addEventListener('touchend',  this.stopDrag)
    },


    onDrag(e) {
      if (!this.dragging) return

      const y     = e.touches ? e.touches[0].clientY : e.clientY
      const delta = this.startY - y

      let percent = this.startP + delta / this.sensitivity
      percent = Math.max(this.mod ? -1 : 0, Math.min(1, percent))

      if (this.mod) this.modPercent = percent
      else {
        if (this.config.scale == 'log')
          percent = (Math.pow(100, percent) - 1) / 99

        let newVal = percent * (this.max - this.min) + this.min
        newVal = Math.round(newVal / this.step) * this.step

        this.update(newVal)
      }
    },


    stopDrag() {
      if (!this.dragging) return
      this.dragging = false

      if (this.mod) {
       // TODO

      } else if (this.startV != this.value)
        this.$emit('end-change', {start: this.startV, end: this.value})

      window.removeEventListener('mousemove', this.onDrag)
      window.removeEventListener('mouseup',   this.stopDrag)
      window.removeEventListener('touchmove', this.onDrag)
      window.removeEventListener('touchend',  this.stopDrag)
    },


    update(newVal) {
      if (newVal != this.value) {
        this.$emit('change', this.value = newVal)
        this.config.value = newVal
      }
    },


    reset() {
      if (this.mod) this.modPercent = 0
      else {
        const start = this.value
        const end   = this.config.default || 0

        if (start != end) {
          this.$emit('change', this.value = end)
          this.$emit('end-change', {start, end})
        }
      }
    }
  }
}
</script>


<template lang="pug">
.knob-container(ref="knob", @mousedown.stop="startDrag",
  @touchstart.prevent="startDrag", @selectstart.prevent, @click.stop,
  @dblclick.stop="reset")

  svg.knob-svg(:style="{width: `${size}px`, height: `${size}px`}",
    viewBox="-100 -100 200 200")
    circle.knob-body(r="84")

    polygon.knob-marker(v-if="config.marker != undefined",
      :transform="`rotate(${markerRotation} 0 0)`",
      points="0,84 -15,60, 15,60", :style="markerStyle")

    g.knob-indicator(:transform="`rotate(${rotation} 0 0)`")
      line(x1="0", y1="65", x2="0", y2="100")
    circle.set-ring(r="92", :style="setRingStyle")

    circle.value-ring(r="92", :style="valueRingStyle")

    g.modulation(v-if="mod")
      circle.mod-circle(r="84")
      g.mod-indicator(:transform="`rotate(${modRotation} 0 0)`")
        line(x1="0", y1="0", x2="0", y2="85")
      circle.mod-ring(r="80", :style="modRingStyle")

    text.knob-value(:style="{'font-size': `${config.large ? 26 : 28}pt`}")
      | {{display}}

  .knob-label {{config.label}}
</template>


<style lang="stylus" scoped>
.knob-container
  display flex
  flex-direction column
  cursor pointer
  user-select none

  .knob-body
    fill #ccc

  .set-ring, .value-ring, .mod-ring
    fill none
    stroke #cf0f76
    stroke-width 10

  .value-ring
    stroke rgba(#fff, 0.6)

  .knob-indicator, .mod-indicator
    stroke #2a2a2a
    stroke-width 12

  .modulation
    .mod-circle
      fill rgba(#00aaff, 0.4)

    .mod-ring
      stroke #0066ff

    .mod-indicator
      stroke #0066ff

  .knob-value
    fill #333
    font-weight 600
    text-anchor middle
    dominant-baseline middle
    pointer-events none

  .knob-label
    font-size 8pt
    text-align center
</style>