<script>
export default {
  name: 'PopupMenu',


  props: {
    label: {type: String},
    menu:  {type: Array}
  },


  data() {
    return {
      show: false,
      top:  0,
      left: 0,
    }
  },


  computed: {
    style() {
      return {
        top:  `${this.top}px`,
        left: `${this.left}px`,
      }
    }
  },


  methods: {
    open(x, y, e) {
      if (e) {
        e.stopPropagation()
        this.$el.setPointerCapture(e.pointerId)
      }

      this.left = x
      this.top  = y
      this.show = true
      document.addEventListener('click', this.onClick, true)
      document.addEventListener('contextmenu', this.onClick, true)
    },


    close() {
      this.show = false
      document.removeEventListener('click', this.onClick)
      document.removeEventListener('contextmenu', this.onClick)
    },


    onClick(e) {
      if (!this.$el.contains(e.target)) {
        e.preventDefault()
        this.close()
      }
    },


    select(item) {
      this.close()
      this.$emit('select', item)
    }
  }
}
</script>

<template lang="pug">
ul.popup-menu(v-show="show", :style="style", @pointerdown.stop="")
  li.menu-title(v-if="label") {{label}}

  template(v-for="item in menu")
    li.separator(v-if="item.type == 'separator'")
    li.menu-item(v-else, @click="select(item)")
      CheckIcon.icon(v-if="item.type == 'check' && item.active")
      label {{item.label}}
</template>

<style lang="stylus" scoped>
.popup-menu
  position fixed
  user-select none
  width max-content
  background #2d2d2d
  padding 4px 0
  list-style none
  z-index 1000
  box-shadow 0 4px 12px rgba(#000, 0.5)

  > .menu-title
    font-family 'Courier New', monospace
    text-transform uppercase
    color #5ccacb

  > .separator
    border-bottom 1px solid #bbb

  > .menu-item, .menu-title
    display flex
    align-items center
    padding 4px 8px
    font-size 13px

  > .icon
    position absolute

  > .menu-item
    cursor pointer

    &:hover
      color #222
      background #888

    > label
      margin-left 16px
</style>
