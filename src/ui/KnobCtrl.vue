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
    size() {return this.config.large ? 72 : 36},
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


    indicatorTransform() {
      const rotation = -135 + (this.arcAngle * this.percent)
      return `rotate(${rotation} 100 100)`
    },


    ringStyle() {
      const circ  = 2 * Math.PI * (100 - 4)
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
      if (newVal != this.value) this.$emit('change', this.value = newVal)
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

  svg.knob-svg(viewBox="0 0 200 200")
    circle.knob-body(cx="100", cy="100", r="96")
    circle.progress-ring(cx="100", cy="100", r="96", :style="ringStyle")
    rect.knob-indicator(x="96", y="4", width="6", height="25",
      :transform="indicatorTransform")
    text.knob-value(x="100", y="100") {{display}}
</template>


<style lang="stylus" scoped>
.knob-container
  position relative
  cursor pointer
  user-select none

  .knob-body
    fill #444
    stroke #888
    stroke-width 5

  .progress-ring
    fill none
    stroke #00ff88
    stroke-width 6
    stroke-linecap round
    filter drop-shadow(0 0 8px rgba(0, 255, 136, 0.6))
    transform-origin 50% 50%
    transform rotate(135deg)

  .knob-value
    fill #00ff88
    font-size 40px
    font-weight 600
    text-anchor middle
    dominant-baseline middle
    pointer-events none

  .knob-indicator
    fill #00ff88
</style>