<script>
export default {
  name: 'AudioKnob',

  props: {
    config: {type: Object, default: {}},
  },


  data() {
    return {
      value:       0,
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
    size() {return this.config.large ? 80 : 42},
    min()  {return this.config.min  || 0},
    max()  {return this.config.max  || 1},
    step() {return this.config.step || 0.000001},


    percent() {
      const v = Math.max(this.min, Math.min(this.max, this.value))
      const p = (v - this.min) / (this.max - this.min)
      if (this.config.type == 'log') return Math.log10(99 * p + 1) / 2
      return p
    },


    display() {
      let format = this.config.format || 'string'
      return this.$fmt[format](this.value)
    },


    rotation() {return 45 + (this.arcAngle * this.percent)},


    ringStyle() {
      const circ  = 2 * Math.PI * 92
      const start = circ * this.percent * this.arcAngle / 360
      return {strokeDasharray: `${start} ${circ}`}
    }
  },


  mounted() {this.value = this.config.value || 0},


  methods: {
    startDrag(e) {
      this.dragging = true
      this.startY   = e.touches ? e.touches[0].clientY : e.clientY
      this.startP   = this.percent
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
      percent = Math.max(0, Math.min(1, percent))

      if (this.config.type == 'log')
        percent = (Math.pow(100, percent) - 1) / 99

      let newVal = percent * (this.max - this.min) + this.min
      newVal = Math.round(newVal / this.step) * this.step

      this.update(newVal)
    },


    stopDrag() {
      if (this.startV != this.value)
        this.$emit('end-change', {start: this.startV, end: this.value})

      this.dragging = false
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
      const start = this.value
      const end   = this.config.default || 0

      if (start != end) {
        this.$emit('change', this.value = end)
        this.$emit('end-change', {start, end})
      }
    }
  }
}
</script>


<template lang="pug">
.knob-container(ref="knob", @mousedown.stop="startDrag",
  @touchstart.prevent="startDrag", @selectstart.prevent, @click.stop,
  @dblclick.stop="reset",
  :style="{width: `${size}px`, height: `${size}px`}")

  svg.knob-svg(viewBox="-100 -100 200 200")
    circle.knob-body(r="84")
    circle.progress-ring(r="92", :style="ringStyle")
    g.knob-indicator(:transform="`rotate(${rotation} 0 0)`")
      line(x1="0", y1="70", x2="0", y2="100")
    text.knob-value(:style="{'font-size': `${config.large ? 26 : 32}pt`}")
      | {{display}}
</template>


<style lang="stylus" scoped>
.knob-container
  position relative
  cursor pointer
  user-select none

  .knob-body
    fill #ccc

  .progress-ring
    fill none
    stroke #cf0f76
    stroke-width 6
    filter drop-shadow(0 0 2px #cf0f76)
    transform rotate(135deg)

  .knob-value
    fill #333
    font-size 36px
    font-weight 600
    text-anchor middle
    dominant-baseline middle
    pointer-events none

  .knob-indicator
    stroke #2a2a2a
    stroke-width 12
</style>