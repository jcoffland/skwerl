<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Popup from './Popup.vue'
import {isPrimary} from '../ui/pointer.js'


export default {
  name: 'Select',
  components: {Popup},
  emits: ['update:modelValue', 'change'],


  // `icons` and `iconOnly` are the picture form of the same control: a choice
  // that has a glyph shows it, and a control with no room for words shows the
  // glyph alone and spells the choices out only once it is open.  A toolbar is
  // full of those -- one line of icon buttons and then a select three words
  // wide sitting among them -- and the menu is where there IS room to say what
  // each one is.  `hints` is the far column of that menu: the key that picks
  // the row, in brackets.
  //
  // `long` is the same idea for words: the control shows the SHORT name a face
  // the size of three grid cells has room for -- `LP24` -- and the menu reads
  // `LP24 - Low-pass 24dB`, so the short name is learned from the long one
  // rather than instead of it.
  props: {
    modelValue: {type: [String, Number]},
    choices:    {type: Array},
    labels:     {type: Object},
    long:       {type: Object},     // choice -> its full name, shown open only
    icons:      {type: Object},     // choice -> a Font Awesome name
    hints:      {type: Object},     // choice -> a shortcut, shown open only
    iconOnly:   {type: Boolean, default: false},
    disabled:   {type: Boolean, default: false},
  },


  computed: {
    active() {return this.$refs.popup?.isOpen}
  },


  beforeUnmount() {this.close()},


  methods: {
    async open(e) {
      const rect = this.$refs.control.getBoundingClientRect()
      const x = rect.left
      const y = rect.bottom
      return this.$refs.popup.open(e, x, y)
    },


    close() {this.$refs.popup.close()},


    toggle(e) {return this.active ? this.close() : this.open(e)},
    getLabel(choice) {return this.labels?.[choice] ?? choice},
    getIcon(choice)  {return this.icons?.[choice]},


    // Blank and not `fa-undefined` where a choice has no glyph of its own: the
    // element is still drawn, because it is what holds the column open
    iconClass(choice) {
      const i = this.getIcon(choice)
      return i ? `fa-${i}` : ''
    },


    // Left button only: a menu row fires on PRESS, so a right-press used to
    // pick whatever it was over (see PopupMenu.onPick)
    onPick(value, e) {if (isPrimary(e)) this.onChange(value)},


    onChange(value) {
      this.close()
      if (value != this.modelValue) {
        this.$emit('update:modelValue', value)
        this.$emit('change', value)
      }
    }
  }
}
</script>

<template lang="pug">
.select(:inert="disabled", :class="{'icon-only': iconOnly}")
  //- The arrow stays even with the words gone: it is what says this is a
  //- control and not another button on the bar.  `fa-fw` on every glyph, so
  //- the control is one width whichever choice is on it and a bar of them does
  //- not shift as one is picked.
  .control(ref="control", @click.stop="toggle", @pointerdown.stop,
      :class="{active}")
    i.fa.fa-fw(v-if="getIcon(modelValue)", :class="iconClass(modelValue)")
    span.current(v-if="!iconOnly") {{getLabel(modelValue)}}
    span.arrow(v-html="active ? '&#9652;' : '&#9662;'")

  Popup.select-menu(ref="popup")
    .item(v-for="choice in choices", :key="choice",
        :class="{selected: choice == modelValue}",
        @pointerdown.stop="onPick(choice, $event)")
      //- Rendered for every row once ANY row has one, so a choice without a
      //- glyph leaves a gap rather than pulling the words out of line
      i.fa.fa-fw(v-if="icons", :class="iconClass(choice)")
      span.label {{getLabel(choice)}}
      span.long(v-if="long?.[choice]") - {{long[choice]}}
      span.hint(v-if="hints?.[choice]") ({{hints[choice]}})
</template>

<style lang="stylus">
$accent = #00ff9f
$text   = #e0e0e0

.select
  display flex
  position relative
  user-select none
  pointer-events auto
  width 100%
  height 100%

  &[inert] .control
    opacity 0.4

  // Down to its glyph: a bar sizes this one by its content, where a select
  // with words in it has to be given a width (see ui/PanelTools.vue)
  &.icon-only
    width auto

    .control
      padding 0 2px

      .fa
        margin 0 2px

  .control
    flex 1
    display flex
    justify-content space-between
    align-items center
    background #2e2e2e
    border 1px solid #3d3d3d
    padding 0 4px
    // Whoever puts a select somewhere may own its color -- an EQ band's, which
    // its dot and its curve wear too.  Unset everywhere else, which is $text.
    color var(--sel-color, $text)
    cursor pointer
    font-size 9pt
    transition border-color 0.2s
    white-space nowrap
    width 100%

    .fa
      margin-right 4px

    .current
      flex 1
      text-overflow ellipsis
      overflow hidden
      width 100%

    &:hover
      border-color #555

    .arrow
      margin-left 4px
      font-size 16px
      color alpha($text, 0.4)

.select-menu
  position absolute
  width max-content
  background #111
  padding 0
  list-style none
  z-index 100
  border 1px solid #3d3d3d
  box-shadow 0 4px 12px rgba(0,0,0,0.5)

  .item
    display flex
    align-items center
    gap 8px
    padding 4px 10px
    font-size 13px
    color $text
    cursor pointer
    white-space nowrap
    text-overflow ellipsis

    &:hover
      background #383838

    &.selected
      color $accent
      background alpha($accent, 0.1)

    .label
      flex 1

    // What the short name on the control stands for.  Dimmer, so a menu read
    // down its left edge is still a column of short names.  It takes over the
    // label's stretch, which is what holds `.hint` out at the far column --
    // without the `:has` a row with both would put the two names apart
    .label:has(+ .long)
      flex 0 0 auto

    .long
      flex 1
      color alpha($text, 0.55)
      margin-left -4px

    // The far column: what picks this row, in the space the name leaves
    .hint
      color alpha($text, 0.4)
      font-size 11px
</style>
