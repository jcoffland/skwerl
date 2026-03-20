<script>
export default {
  name: 'Select',
  emits: ['update:modelValue', 'change'],

  props: {
    modelValue: {type: String},
    choices:    {type: Array},
    labels:     {type: Object, default: {}},
    disabled:   {type: Boolean, default: false},
  },


  data() {return {isOpen: false}},
  beforeUnmount() {this.close()},


  methods: {
    open() {
      if (this.isOpen) return
      this.isOpen = true
      document.addEventListener('click', this.onClick)
    },


    close() {
      if (!this.isOpen) return
      this.isOpen = false
      document.removeEventListener('click', this.onClick)
    },


    toggle() {return this.isOpen ? this.close() : this.open()},
    getLabel(choice) {return this.labels?.[choice] ?? choice},


    onClick(e) {
      if (!this.$el.contains(e.target)) this.isOpen = false
    },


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
  .control(@click.stop="toggle", @pointerdown.stop, :class="{active: isOpen}")
    span.current {{getLabel(modelValue)}}
    span.arrow(v-html="isOpen ? '&#9652;' : '&#9662;'")

  ul.menu(v-if="isOpen")
    li.item(v-for="choice in choices", :key="choice",
        :class="{selected: choice == modelValue}",
        @pointerdown.stop="onChange(choice)")
      | {{getLabel(choice)}}
</template>

<style lang="stylus">
$accent = #00ff9f
$text   = #e0e0e0

.select
  position relative
  user-select none
  pointer-events auto

  &[inert] .control
    opacity 0.4

  .control
    background #2e2e2e
    border 1px solid #3d3d3d
    border-radius 3px
    padding 0 4px
    color $text
    cursor pointer
    display flex
    justify-content space-between
    align-items center
    font-size 12px
    transition border-color 0.2s

    &:hover
      border-color #555

    .arrow
      margin-left 4px
      font-size 20px
      color alpha($text, 0.4)

  .menu
    position absolute
    top 100%
    left 0
    right 0
    min-width 100%
    width max-content
    background #111
    padding 0
    list-style none
    z-index 100
    border 1px solid #3d3d3d
    box-shadow 0 4px 12px rgba(0,0,0,0.5)

    .item
      padding 8px 10px
      font-size 13px
      color $text
      cursor pointer

      &:hover
        background #383838

      &.selected
        color $accent
        background alpha($accent, 0.1)
</style>
