<script>
import BaseCtrl from './BaseCtrl.vue'


// Horizontal slider over an input, with the value read out on the track.  Used
// by the inspector, which lays every control out the same way -- so it drags on
// x and jumps to where it is clicked, unlike the knob.
export default {
  name:    'SliderCtrl',
  extends: BaseCtrl,


  data() {return {klass: 'slider-ctrl'}},


  // A second view of the same input: don't restore config.midi here, or one
  // control message would drive both this and the face control (see mapMIDI).
  mounted() {this.value = this.clamp(this.config.value || 0)},


  methods: {
    // MIDI-learn belongs to the face control -- two mappings on one input would
    // each send a value and each push an undo entry.
    mapMIDI() {},


    percentAt(e) {
      const r = this.$el.getBoundingClientRect()
      return Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)))
    },


    slideTo(percent) {
      const value = this.getUnscaledValue(percent)
      if (value == this.value) return
      this.sendValue(this.value = value)
      this.config.value = value       // mirror the knob: live reactive config
    },


    onPointerDown(e) {
      this.$super('onPointerDown', e)
      if (this.dragging) this.slideTo(this.percentAt(e))
    },


    onPointerMove(e) {if (this.dragging) this.slideTo(this.percentAt(e))},
  }
}
</script>


<template lang="pug">
.sl-track
  .sl-fill(:style="{width: `${percent * 100}%`}")
  .sl-value {{display}}
</template>


<style lang="stylus">
.slider-ctrl
  flex 1
  position relative
  align-items stretch
  height 16px
  min-width 60px
  background #1c1c1c
  border 1px solid #3a3a3a
  border-radius 3px
  cursor ew-resize

  .sl-track
    flex 1
    display flex
    align-items center
    position relative
    overflow hidden
    border-radius 2px

    .sl-fill
      position absolute
      top 0
      bottom 0
      left 0
      background #cf0f76
      opacity 0.5

    .sl-value
      flex 1
      position relative
      text-align center
      font-size 8.5pt
      color #eee
      white-space nowrap
      text-shadow 0 0 2px #000

  .base-ctrl-label
    display none
</style>
