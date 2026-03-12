<script>
export default {
  name: 'BetterSelect',


  props: {
    compID: {type: String},
    port:   {type: String},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {
    return {
      value:  '',
      isOpen: false
    }
  },


  watch: {
    'config.value'(value) {this.value = value}
  },


  computed: {
    choices()       {return this.config.choices ?? []},
    defaultChoice() {return this.choices[0]}
  },


  mounted() {
    this.value = this.config.value || this.defaultChoice
    document.addEventListener('click', this.onClick)
  },


  beforeUnmount() {document.removeEventListener('click', this.onClick)},


  methods: {
    getLabel(choice) {return this.ui.labels?.[choice] ?? choice},


    onClick(e) {
      if (!this.$el.contains(e.target)) this.isOpen = false
    },


    onChange(value) {
      this.isOpen = false
      const start = this.value
      const end   = value

      if (start != end) {
        const data = {id: this.compID, port: this.port, start, end}
        this.$root.command('set-value', data)
      }
    }
  }
}
</script>

<template lang="pug">
.better-select
  label.label(v-if="ui.label") {{ui.label}}

  .control(@click="isOpen = !isOpen", :class="{active: isOpen}")
    span.current {{getLabel(value)}}
    span.arrow(v-html="isOpen ? '&#9652;' : '&#9662;'")

  ul.menu(v-if="isOpen")
    li.item(v-for="choice in config.choices", :key="choice",
      :class="{selected: choice == value}", @click="onChange(choice)")
      | {{getLabel(choice)}}
</template>

<style lang="stylus" scoped>
$bg = #1a1a1a
$surface = #2d2d2d
$accent = #00ff9f
$text = #e0e0e0

.better-select
  position relative
  user-select none
  font-family 'Inter', sans-serif

  .label
    display block
    font-size 10px
    text-transform uppercase
    letter-spacing 1px
    color alpha($text, 0.5)

  .control
    background $surface
    border 1px solid #3d3d3d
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

    &.active
      border-color $accent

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
    background $surface
    padding 0
    list-style none
    z-index 100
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
