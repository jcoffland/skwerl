<script>
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import Input         from './Input.vue'
import {GRID_SIZE}   from '../engine/Compound.js'


const transparentImg = new Image()
transparentImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///' +
  'yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'


export default {
  name: 'ComponentPalette',
  components: {GridComponent, Input},

  // Rendered outside the grid subtree now; its inert GridComponents inject a
  // portMap, so give them one.
  provide() {return {portMap: new GridPortMap}},

  props: {components: {type: Array, default: () => []}},


  computed: {
    categories() {
      const cats  = {}
      const regex = this.search ? new RegExp(this.search, 'i') : undefined

      for (let comp of this.components) {
        if (regex && !regex.test(comp.name ?? comp.type)) continue

        if (!cats[comp.cat]) cats[comp.cat] = []
        cats[comp.cat].push(comp)
      }

      this.updateScrollArrows()

      return cats
    },


    categoryNames() {
      const cats = new Set

      for (let comp of this.components)
        cats.add(comp.cat)

      return [...cats].sort()
    },
  },


  data() {
    return {
      active:      'all',
      scrollLeft:  false,
      scrollRight: false,
      search:      '',
    }
  },


  mounted() {this.$nextTick(this.updateScrollArrows)},


  methods: {
    updateScrollArrows() {
      if (!this.$refs.items) return
      const {scrollLeft, scrollWidth, clientWidth} = this.$refs.items
      this.scrollLeft  = 0 < scrollLeft
      this.scrollRight = scrollLeft + clientWidth < scrollWidth - 1
    },


    scroll(amount) {
      this.$refs.items.scrollLeft += amount
      this.updateScrollArrows()
    },


    onWheel(e) {this.scroll(e.deltaY + e.deltaX)},


    showCategory(cat) {
      if (!this.categories[cat]?.length) return false
      return cat == this.active || this.active == 'all' || this.search
    },


    setCategory(cat) {
      this.active = cat
      this.$nextTick(this.updateScrollArrows)
    },


    onDragStart(e, comp) {
      this.$emit('start-drag', comp)
      e.dataTransfer.setDragImage(transparentImg, 0, 0)
      e.dataTransfer.setData('comp', comp.type)
      e.dataTransfer.effectAllowed = 'move'
    },


    onDragEnd(e) {this.$emit('end-drag', e)},


    // Always render at GRID_SIZE and scale the whole thing down: px-positioned
    // face elements don't follow the grid size (see GRID_SIZE).
    getComponentScale(comp) {
      if (comp.height == 1) return 0.4
      return 60 / (comp.height * GRID_SIZE)
    },


    getComponentStyle(comp) {
      const scale = this.getComponentScale(comp) * GRID_SIZE

      return {
        width:  `${comp.width  * scale}px`,
        height: `${comp.height * scale}px`,
      }
    },


    gridSize() {return GRID_SIZE}
  }
}
</script>


<template lang="pug", scoped>
.component-palette
  .categories-container
    .categories
      .category(v-for="cat in categoryNames.concat(['all'])",
        :class="{active: cat == active && !search}",
        @click="setCategory(cat)") {{cat}}

    .search
      SearchIcon.icon
      Input(v-model="search", @keyup.esc="search = ''", :immediate="true")
      XIcon.icon.clear-search(@click="search = ''")

  .items-container
    ChevronLeftIcon.icon-left(v-if="scrollLeft", @click="scroll(-200)")
    ChevronRightIcon.icon-right(v-if="scrollRight", @click="scroll(200)")

    .items(ref="items", @wheel.prevent="onWheel")
      template(v-for="cat in categoryNames")
        .category(v-if="showCategory(cat)")
          .palette-item(v-for="comp in categories[cat]", draggable="true",
              @dragstart="onDragStart($event, comp)", @dragend="onDragEnd")

            .palette-component(:style="getComponentStyle(comp)")
              GridComponent(:comp="comp", inert, :gridSize="gridSize()",
                :style="{scale: getComponentScale(comp)}")

            label.palette-label {{comp.name ?? comp.type}}
</template>


<style lang="stylus">
.component-palette
  display flex
  height 90px
  background #0e0e0e
  border-bottom 1px solid #3a3a3a
  flex-shrink 0

  .categories-container
    display flex
    flex-direction column
    border-right 1px solid #3a3a3a
    min-width max-content
    flex-shrink 0

    .categories
      flex 1
      display grid
      grid-template-rows repeat(3, 1fr)
      grid-auto-flow column
      grid-auto-columns 1fr
      column-gap 8px
      align-items end
      font-size 8pt
      padding 2px

      .category
        cursor pointer
        border-bottom 2px solid rgba(#000, 0)
        text-align center
        text-transform capitalize

        &:hover
          color #fff
          border-color #fff

        &.active
          color #5ccacb
          border-color #5ccacb

    .search
      display flex
      gap 2px
      align-items center
      background #000
      padding 0 2px

      > .icon
        height 12px
        width 12px

      > .input
        grid 1
        background #000
        text-align left

      > .clear-search
        cursor pointer

  .items-container
    display flex
    position relative
    overflow hidden

    > .icon-left, > .icon-right
      position absolute
      color #bbb
      z-index 100
      top 50%
      transform translate(0, -50%) scale(1.5)
      cursor pointer

      &:hover
        font-weight bold
        color #fff

      &.icon-left
        left 2px

      &.icon-right
        right 2px

    .items
      flex 1
      display flex
      position relative
      padding 0 6px
      overflow-x auto
      overflow-y hidden
      scrollbar-width none
      &::-webkit-scrollbar
        display none

      .category
        display flex
        gap 10px
        padding 4px

        &:not(:last-child)
          border-right 1px solid #3a3a3a
          margin-right 20px
          padding-right 20px

        .palette-item
          display flex
          text-align center
          align-items center
          flex-direction column
          justify-content end
          gap 5px
          cursor grab
          border 1px solid rgba(#000, 0)

          &:hover > .component-wrapper
            border-color #4a9eff

          &:active
            cursor grabbing

          .grid-component
            transform-origin top left

          .palette-label
            font-size 7pt
            color #ccc
</style>
