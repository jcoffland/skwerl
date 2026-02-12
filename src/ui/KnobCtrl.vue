<script>
export default {
  name: 'AudioKnob',
  props: {config: {type: Object, default: {}}},


  data() {
    return {
      value:       0,
      dragging:    false,
      startY:      0,
      startP:      0,
      sensitivity: 200
    }
  },


  computed: {
    min()  {return this.config.min  || 0},
    max()  {return this.config.max  || 1},
    step() {return this.config.step || 0.000001},


    percent() {
      let p = (this.value - this.min) / (this.max - this.min)
      if (this.config.type == 'log') return Math.log10(99 * p + 1) / 2
      return p
    },


    display() {
      let format = this.config.format || 'string'
      return this.$fmt[format](this.value)
    },


    rotation() {return (this.percent * 270) - 135},


    knobStyles() {
      return {
        transform: `rotate(${this.rotation}deg)`,
        transition: this.dragging ? 'none' : 'transform 0.2s ease-out'
      }
    },


    ringStrokeStyle() {
      const circ = 2 * Math.PI * 45
      return {
        strokeDasharray: `${circ * this.percent * 0.75} ${circ}`,
        transition: this.dragging ? 'none' : 'stroke-dasharray 0.2s ease-out'
      }
    }
  },


  mounted() {this.value = this.config.value || 0},


  methods: {
    startDrag(e) {
      this.dragging = true
      this.startY   = e.touches ? e.touches[0].clientY : e.clientY
      this.startP   = this.percent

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
      this.dragging = false
      window.removeEventListener('mousemove', this.onDrag)
      window.removeEventListener('mouseup',   this.stopDrag)
      window.removeEventListener('touchmove', this.onDrag)
      window.removeEventListener('touchend',  this.stopDrag)
    },


    update(newVal) {
      if (newVal != this.value) this.$emit('change', this.value = newVal)
    },


    reset() {this.update(this.config.default || 0)}
  }
}
</script>


<template lang="pug">
.knob-container(@mousedown="startDrag", @touchstart.prevent="startDrag",
  @dblclick="reset")
  .knob-wrapper
    .knob-body(:style="knobStyles")
      .knob-marker

    svg.knob-ring(viewBox="0 0 100 100")
      circle.ring-bg(cx="50", cy="50", r="45")
      circle.ring-value(cx="50", cy="50", r="45", :style="ringStrokeStyle")

    .knob-value {{display}}

  label.knob-label(v-if="config.label") {{config.label}}
</template>


<style lang="stylus" scoped>
// Variables
$knob-color = #00ffcc
$bg-dark = #222
$bg-light = #333

.knob-container
  display flex
  flex-direction column
  align-items center
  user-select none
  cursor ns-resize
  scale 60%
  height 80px
  width 40px

.knob-wrapper
  position relative
  width 60px
  height 60px
  scale 80%

.knob-value
  position absolute
  top 50%
  left 50%
  transform translate(-50%, -50%)
  color #bbb
  font-size 80%

.knob-body
  width 100%
  height 100%
  border-radius 50%
  background linear-gradient(145deg, $bg-light, $bg-dark)
  box-shadow 0 4px 8px rgba(0,0,0,0.4)
  position relative
  display flex
  justify-content center

.knob-marker
  width 4px
  height 12px
  background $knob-color
  margin-top 6px
  border-radius 2px
  box-shadow 0 0 8px $knob-color

.knob-ring
  position absolute
  top -5px
  left -5px
  width 70px
  height 70px
  transform rotate(135deg)
  pointer-events none

.ring-bg
  fill none
  stroke #444
  stroke-width 5

.ring-value
  fill none
  stroke $knob-color
  stroke-width 5
  stroke-linecap round

.knob-label
  font-size 12px
  color #ccc
</style>
