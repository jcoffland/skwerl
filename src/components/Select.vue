<script>
import Popup from './Popup.vue'
import {isPrimary} from '../ui/pointer.js'


export default {
  name: 'Select',
  components: {Popup},
  emits: ['update:modelValue', 'change'],


  props: {
    modelValue: {type: [String, Number]},
    choices:    {type: Array},
    labels:     {type: Object},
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
.select(:inert="disabled")
  .control(ref="control", @click.stop="toggle", @pointerdown.stop,
      :class="{active}")
    span.current {{getLabel(modelValue)}}
    span.arrow(v-html="active ? '&#9652;' : '&#9662;'")

  Popup.select-menu(ref="popup")
    .item(v-for="choice in choices", :key="choice",
        :class="{selected: choice == modelValue}",
        @pointerdown.stop="onPick(choice, $event)")
      | {{getLabel(choice)}}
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

  .control
    flex 1
    display flex
    justify-content space-between
    align-items center
    background #2e2e2e
    border 1px solid #3d3d3d
    border-radius 3px
    padding 0 4px
    // Whoever puts a select somewhere may own its color -- an EQ band's, which
    // its dot and its curve wear too.  Unset everywhere else, which is $text.
    color var(--sel-color, $text)
    cursor pointer
    font-size 9pt
    transition border-color 0.2s
    white-space nowrap
    width 100%

    .current
      flex 1
      text-overflow ellipsis
      overflow hidden
      width 100%

    &:hover
      border-color #555

    .arrow
      margin-left 4px
      font-size 20px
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
</style>
