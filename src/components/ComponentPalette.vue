<script>

const transparentImg = new Image()
transparentImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///' +
  'yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'


export default {
  name: 'ComponentPalette',

  props: {
    components: {type: Array, default: () => []}
  },

  methods: {
    onDragStart(comp, e) {
      this.$emit('start-drag', comp)
      e.dataTransfer.setDragImage(transparentImg, 0, 0)
      e.dataTransfer.setData('comp', comp.type)
      e.dataTransfer.effectAllowed = 'move'
    }
  }
}
</script>


<template lang="pug">
.component-palette
  .palette-items
    .palette-item(v-for="comp in components", :key="comp.type",
      draggable="true", @dragstart="onDragStart(comp, $event)")
      .component-label {{comp.type}}
</template>


<style lang="stylus">
.component-palette
  flex 1
  display flex
  align-items center
  gap 12px
  background #252525
  border-bottom 1px solid #3a3a3a
  padding 12px
  overflow-x auto
  overflow-y hidden
  user-select none

  .palette-items
    display flex
    gap 8px

    .palette-item
      display flex
      flex-direction column
      align-items center
      gap 4px
      padding 8px 12px
      background #2a2a2a
      border 1px solid #3a3a3a
      border-radius 4px
      cursor grab
      transition all 0.2s
      min-width 80px

      &:hover
        background #3a3a3a
        border-color #4a9eff
        transform translateY(-2px)

      &:active
        cursor grabbing

      .component-icon
        width 40px
        height 30px
        background #1a1a1a
        border 1px solid #3a3a3a
        border-radius 2px
        display flex
        align-items center
        justify-content center

        .size-indicator
          font-size 10px
          color #666

      .component-label
        font-size 11px
        color #ccc
        white-space nowrap
</style>
