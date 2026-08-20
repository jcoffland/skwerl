<script>
import BaseCtrl     from './BaseCtrl.vue'
import {voiceColor} from './voiceColor.js'


// Horizontal slider over an input, with the value read out on the track.  Used
// by the inspector, which lays every control out the same way -- so it drags on
// x and jumps to where it is clicked, unlike the knob.
export default {
  name:    'SliderCtrl',
  extends: BaseCtrl,


  // The face control owns the modulation depth; this is the inspector's view
  // of the same input, and it shows what modulation did without setting it.
  data() {return {klass: 'slider-ctrl', canMod: false}},


  computed: {
    // From where the port rests to where it is set, so a control that rests in
    // the middle reads as off there rather than half on
    fillStyle() {
      const a = Math.min(this.percent, this.restPct)
      const b = Math.max(this.percent, this.restPct)
      return {left: `${a * 100}%`, width: `${(b - a) * 100}%`}
    },


    // Where the DSP actually is, one tick per voice (see BaseCtrl)
    voiceTicks() {
      return this.actualMarks.map(m => ({vo: m.vo, style: {
        left:       `${m.at * 100}%`,
        background: voiceColor(m.vo, m.live ? 1 : 0.55),
      }}))
    },
  },


  methods: {
    // The alt-click gesture belongs to the face control; this is the
    // inspector's second view of the same input.  The mapping itself lives on
    // the component (see MidiMap), so both views show it either way -- and
    // either can set it from the dialog, which arms learnMIDI directly.
    mapMIDI() {},


    // Absolute: the whole width is the travel (see BaseCtrl.percentAt)
    percentAt(e) {
      const r = this.$el.getBoundingClientRect()
      return (e.clientX - r.left) / (r.width || 1)
    },
  }
}
</script>


<template lang="pug">
.sl-track
  .sl-fill(:style="fillStyle")
  .sl-tick(v-for="t in voiceTicks", :key="t.vo", :style="t.style")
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

    // What the DSP actually used, per voice
    .sl-tick
      position absolute
      top 1px
      bottom 1px
      width 2px
      margin-left -1px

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
