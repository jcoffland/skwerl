<script>
import Popup from './Popup.vue'


export default {
  name: 'PopupMenu',
  components: {Popup},


  props: {
    label: {type: String},
    menu:  {type: Array}
  },


  methods: {
    async open(e) {return this.$refs.popup.open(e)},
    close() {this.$refs.popup.close()},


    select(item) {
      this.close()
      this.$emit('select', item)
    }
  }
}
</script>


<template lang="pug">
Popup.popup-menu(ref="popup")
  .menu-title(v-if="label") {{label}}

  template(v-for="item in menu")
    .separator(v-if="item.type == 'separator'")
    .menu-item(v-else, @pointerdown.stop="select(item)")
      CheckIcon.icon(v-if="item.type == 'check' && item.active")
      label {{item.label}}
</template>


<style lang="stylus">
.popup-menu
  padding 4px 0
  list-style none
  color #bbb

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
