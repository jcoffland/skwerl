<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
// One DX7 parameter as a number: read-only, or dragged up and down, stepped by
// the wheel, or typed after a double-click.  `label` shows it in units, the
// DX7's own value on hover; `bar` draws it as a fill as well.  A drag previews
// as it goes and commits once on release, carrying where it started, so the
// edit it makes records only what reverses it (see components/Pm6Editor.vue).
export default {
  name:  'Pm6Num',
  emits: ['preview', 'commit'],

  props: {
    value:    {type: Number, default: 0},
    min:      {type: Number, default: 0},
    max:      {type: Number, default: 99},
    editable: {type: Boolean, default: false},
    label:    {type: String, default: null},   // shown in place of the value
    bar:      {type: Boolean, default: false},
  },


  data() {return {typing: false}},


  computed: {
    fill() {return `${(this.value - this.min) / (this.max - this.min) * 100}%`},
  },


  methods: {
    clamp(v) {return Math.max(this.min, Math.min(this.max, Math.round(v)))},


    onDown(e) {
      if (!this.editable || e.button) return
      e.preventDefault()
      e.target.setPointerCapture(e.pointerId)
      this.drag = {y: e.clientY, start: this.value, at: this.value}
    },


    // A pixel of travel a step, at most a fifth of the range per 40px
    onMove(e) {
      const d = this.drag
      if (!d) return
      const span = Math.max(1, (this.max - this.min) / 200)
      const v = this.clamp(d.start + (d.y - e.clientY) / 4 * span)
      if (v == d.at) return
      d.at = v
      this.$emit('preview', v)
    },


    onUp() {
      const d = this.drag
      this.drag = null
      if (d && d.at != d.start) this.$emit('commit', d.at, d.start)
    },


    onWheel(e) {
      if (!this.editable) return
      e.preventDefault()
      const v = this.clamp(this.value + (e.deltaY < 0 ? 1 : -1))
      if (v != this.value) this.$emit('commit', v, this.value)
    },


    onType(e) {
      this.typing = false
      const v = this.clamp(+e.target.value)
      if (!isNaN(v) && v != this.value) this.$emit('commit', v, this.value)
    },


    startTyping() {
      if (!this.editable) return
      this.typing = true
      this.$nextTick(() => this.$refs.input?.select())
    },
  },
}
</script>


<template lang="pug">
input.pm6-num.typing(v-if="typing", ref="input", :value="value",
  @keydown.enter="onType", @keydown.esc="typing = false", @blur="onType")
span.pm6-num(v-else, :class="{editable, bar}", :title="label ? value : null",
  @pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
  @pointercancel="onUp", @wheel="onWheel", @dblclick="startTyping")
  span.pn-fill(v-if="bar", :style="{width: fill}")
  span.pn-text {{label ?? value}}
</template>


<style lang="stylus">
.pm6-num
  display inline-block
  min-width 20px
  padding 1px 2px
  text-align right
  font-family monospace
  font-size 10px
  color #cde
  user-select none

  &.editable
    background #1a2228
    border-radius 2px
    cursor ns-resize

    &:hover
      background #24303a

  &.bar
    position relative
    min-width 34px
    text-align left
    background #10171c

    .pn-fill
      position absolute
      left 0
      top 0
      bottom 0
      background #1e3a4a
      border-radius 2px

    .pn-text
      position relative

  &.typing
    width 28px
    border 1px solid #468
    background #000
    color #fff
    outline none
</style>
