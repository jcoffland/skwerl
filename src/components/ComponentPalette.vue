<script>
import GridComponent     from './GridComponent.vue'


const transparentImg = new Image()
transparentImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///' +
  'yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'


export default {
  name: 'ComponentPalette',
  components: {GridComponent},
  props: {components: {type: Array, default: () => []}},


  computed: {
    scale() {return 80 / 4},
  },


  methods: {
    onDragStart(comp, e) {
      this.$emit('start-drag', comp)
      e.dataTransfer.setDragImage(transparentImg, 0, 0)
      e.dataTransfer.setData('comp', comp.type)
      e.dataTransfer.effectAllowed = 'move'
    },


    getComponentStyle(comp) {
      return {
        width:  `${comp.width  * this.scale}px`,
        height: `${comp.height * this.scale}px`,
      }
    }
  }
}
</script>


<template lang="pug">
.component-palette
  .palette-item(v-for="comp in components", :key="comp.type",
      draggable="true",  @dragstart="onDragStart(comp, $event)")
     .palette-component(:style="getComponentStyle(comp)")
      GridComponent(:comp="comp", inert)
     label.palette-label {{comp.name ?? comp.type}}
</template>


<style lang="stylus">
.component-palette
  display flex
  position relative
  gap 6px
  background #0e0e0e
  padding 12px
  user-select none
  -webkit-user-select none
  overflow-x auto
  overflow-y hidden
  scrollbar-width none
  &::-webkit-scrollbar
    display none

  .palette-item
    display flex
    text-align center
    align-items center
    flex-direction column
    justify-content end
    gap 5px
    cursor grab
    min-width 50px

    &:hover
      border-color #4a9eff

    &:active
      cursor grabbing

    .grid-component
      transform-origin top left
      scale 0.25

    .palette-label
      font-size 8pt
      color #ccc
</style>
