<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Icon    from './Icon.vue'
import MsgType from '../engine/MsgType.js'
import {elData} from '../components/uiElement.js'
import {ctrlKey} from './pointer.js'


export default {
  name: 'ButtonCtrl',
  ctrl:      true,
  emits: ['change'],
  components: {Icon},


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object,  default: {}},
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
  },


  computed: {
    // A boxed button is square by default -- a thing to press rather than a
    // bar.  One anchored on BOTH edges of an axis was given its size on
    // purpose, though, and staying square inside it is not filling the space
    // that was asked for (see UIView.dims, which resolves the span).
    fills() {
      const {l, r, t, b} = this.ui
      return (l != null && r != null) || (t != null && b != null)
    },


    // What it says on it.  A component that lets the text be edited keeps it in
    // its own data, where the inspector can reach it (see Button.js); the rest
    // take what the face element says.  A port name is the last resort, and
    // only where there is no icon -- an icon already says what the button does,
    // and captioning it `enable0` says nothing.
    text() {
      const own = elData(this.comp, this.ui)?.label
      return own || this.ui.label || (this.ui.icon ? '' : this.port)
    },


    // A button whose two states are two shapes shows which one it is IN rather
    // than what pressing it does: `onIcon` is what it wears while it is on (see
    // Crossfader, where the icon is the fade law).  Without one the icon never
    // changes and the colour is the whole of the state, as it always was.
    iconUI() {
      const {onIcon} = this.ui
      return this.value && onIcon ? {...this.ui, icon: onIcon} : this.ui
    },
  },


  data() {
    return {value: 0}
  },


  watch: {
    'config.value'(value) {this.value = value}
  },


  mounted() {
    this.value = this.config.value || 0
  },


  methods: {
    // Ctrl is the grid's copy drag: leave the press alone so it gets there
    grabbed(e) {return !ctrlKey(e)},


    onDown(e) {
      if (!this.grabbed(e)) return
      e.preventDefault()
      e.stopPropagation()
      if (this.ui.hold) this.hold(e, 1)
    },


    // Held down: on while the finger is on it and off when it lifts, which is
    // what a momentary switch is.  Sent straight to the worker rather than
    // through `set-value`: a press is not an edit -- the port is back where it
    // started by the time it is over, and two undo steps per press would be
    // nothing but noise.
    //
    // The pointer is captured, so a finger that slides off the button still
    // ends the press here rather than leaving it stuck on.
    hold(e, value) {
      if (value) this.$el.setPointerCapture?.(e.pointerId)
      this.value = value
      this.$root.engine.sendMsg(MsgType.VALUE, this.config._index, value)
    },


    onUp(e) {
      if (this.ui.hold && this.value) this.hold(e, 0)
    },


    onClick(e) {
      if (!this.grabbed(e) || this.ui.hold) return
      e.stopPropagation()

      if (this.ui.momentary) {
        this.$root.engine.sendMsg(MsgType.PULSE, this.config._index, 1)
        this.value = 1
        setTimeout(() => {this.value = 0}, 250)

      } else {
        const start = this.value
        this.value  = this.value ? 0 : 1
        const end   = this.value
        const data  = {id: this.compID, port: this.port, start, end}
        this.$root.command('set-value', data)
      }
    }
  }
}
</script>


<template lang="pug">
.button-ctrl(@click="onClick", @pointerdown="onDown", @pointerup="onUp",
  @pointercancel="onUp", @lostpointercapture="onUp",
  :class="{active: value, boxed: ui.boxed, fill: fills}")
  Icon(v-if="ui.icon", :ui="iconUI")
  span(v-if="text") {{text}}
</template>


<style lang="stylus" scoped>
// Bare by default: a button on a face is an icon or a word sitting on the
// panel, beside the knobs it belongs with.  Only one that IS the component
// wears a box, which it asks for (see Button.js).
.button-ctrl
  display flex
  align-items center
  justify-content center
  gap 4px
  cursor pointer
  pointer-events auto
  min-width  30px
  min-height 30px
  height 30px
  color #888
  user-select none

  &:hover
    color #fff

  &.active
    color #cf0f76

  // Square, filling its element: the width is the box's and the height follows
  // it, so the button is a thing to press rather than a bar.  Centred in
  // whatever is left over -- the face element it sits in is a flex box (see
  // UIView).
  &.boxed
    width 100%
    height auto
    min-width  0
    min-height 0
    aspect-ratio 1
    max-height 100%
    margin auto
    padding 0 4px
    background #262626
    border 1px solid #3d3d3d
    border-radius 3px
    white-space nowrap
    overflow hidden

    // ...and one that was given a shape takes it
    &.fill
      width 100%
      height 100%
      max-height none
      aspect-ratio auto
      margin 0

    &:hover
      background #333
      border-color #6a6a6a

    &.active
      border-color #cf0f76
      background #2e2026
</style>