<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Input from '../components/Input.vue'
import {isPrimary} from './pointer.js'
import {clamp, toPercent, fromPercent} from '../engine/portScale.js'


// A number you can drag as well as type.
//
// The two are one field rather than a field beside a knob: what the config
// panel asks for is a number, and reaching for the keyboard to nudge one by a
// hair is as wrong as typing four digits to sweep it.  So a press drags it and
// a click puts the caret in it, which is the gesture a DAW's number boxes have
// everywhere.
//
// It drags along the port's own CURVE -- the same percent-of-travel the knob
// drags (see BaseCtrl.onPointerMove) -- so a log port moves under the pointer
// the way its knob does and not in raw hertz.
//
// `input` is live and uncommitted, as a drag is; `change` is the edit, which is
// what the caller makes undoable.  Typing emits only the second: there is
// nothing to hear between keystrokes.  Either way the value stays inside the
// spec's range, as the knob's does.
export default {
  name:       'NumberField',
  components: {Input},
  emits:      ['input', 'change'],


  props: {
    modelValue: {},
    // The curve to drag along: a port spec, or any {min, max, scale, step}
    spec:       {type: Object, required: true},
    format:     {type: String, default: 'float'},
  },


  data() {
    return {dragging: false, moved: false, startY: 0, startP: 0, sensitivity: 200}
  },


  methods: {
    limit(value) {return clamp(this.spec, value)},


    at(percent) {
      return fromPercent(this.spec, Math.max(0, Math.min(1, percent)))
    },


    onPointerDown(e) {
      if (!isPrimary(e)) return

      // Already being typed in: the press is a caret, not a drag
      if (document.activeElement == this.$refs.input?.$el) return

      // Before focus, which is what a press on an <input> would otherwise take
      // -- and with it the drag, since the caret would start selecting text
      e.preventDefault()
      this.$el.setPointerCapture(e.pointerId)

      this.dragging = true
      this.moved    = false
      this.startY   = e.clientY
      this.startP   = toPercent(this.spec, this.modelValue ?? 0)
    },


    onPointerMove(e) {
      if (!this.dragging) return
      if (2 < Math.abs(e.clientY - this.startY)) this.moved = true

      const value = this.at(this.startP + (this.startY - e.clientY) / this.sensitivity)
      if (value != this.modelValue) this.$emit('input', value)
    },


    onPointerUp() {
      if (!this.dragging) return
      this.dragging = false

      // A press that went nowhere is a click, and a click on a number is
      // someone about to type one
      if (!this.moved) return this.$refs.input?.focus()

      this.$emit('change', this.modelValue)
    },
  },
}
</script>


<template lang="pug">
.number-field(@pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="onPointerUp", @pointercancel="onPointerUp")
  Input(ref="input", :modelValue="modelValue", :format="format", :limit="limit",
    @change="$emit('change', $event)")
</template>


<style lang="stylus" scoped>
.number-field
  display flex
  cursor ns-resize
  touch-action none

  .input
    flex 1
    min-width 0
</style>
