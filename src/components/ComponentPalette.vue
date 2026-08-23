<script>
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import Input         from './Input.vue'
import {GRID_SIZE}   from '../engine/Compound.js'
import {hideDragImage} from './dragImage.js'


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
      active: 'all',
      search: '',
    }
  },


  methods: {
    showCategory(cat) {
      if (!this.categories[cat]?.length) return false
      return cat == this.active || this.active == 'all' || this.search
    },


    // Named only where there is more than one on show; one category on its own
    // is already named by the strip above it
    showName(cat) {return this.active == 'all' || !!this.search},


    setCategory(cat) {this.active = cat},


    onDragStart(e, comp) {
      this.$emit('start-drag', comp)
      hideDragImage(e)                  // the grid previews the drop itself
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

  .items(ref="items")
    template(v-for="cat in categoryNames")
      .cat-block(v-if="showCategory(cat)")
        .cat-name(v-if="showName(cat)") {{cat}}
        .cat-items
          .palette-item(v-for="comp in categories[cat]", draggable="true",
              @dragstart="onDragStart($event, comp)", @dragend="onDragEnd")

            .palette-component(:style="getComponentStyle(comp)")
              GridComponent(:comp="comp", inert, :gridSize="gridSize()",
                :style="{scale: getComponentScale(comp)}")

            label.palette-label {{comp.name ?? comp.type}}
</template>


<style lang="stylus">
// A tab of the bottom panel: the category strip down the left, and the
// components beside it in as many rows as it takes, scrolling vertically.
.component-palette
  flex 1
  display flex
  min-height 0
  min-width 0
  background #0e0e0e

  .categories-container
    display flex
    flex-direction column
    border-right 1px solid #3a3a3a
    min-width max-content
    flex-shrink 0

    // One per row: the panel is tall now, so the strip is a list rather than a
    // grid of columns squeezed into a toolbar
    .categories
      flex 1
      display flex
      flex-direction column
      gap 1px
      overflow-y auto
      font-size 9pt
      padding 4px 6px

      .category
        cursor pointer
        border-bottom 2px solid rgba(#000, 0)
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

  .items
    flex 1
    min-width 0
    display flex
    flex-direction column
    gap 4px
    padding 4px 6px
    overflow-y auto

    .cat-name
      font-size 8pt
      color #667
      text-transform uppercase
      letter-spacing 0.5px
      border-bottom 1px solid #2a2a2a

    .cat-items
      display flex
      flex-wrap wrap
      align-items flex-end
      gap 10px
      padding 4px 0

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

          .component-wrapper
            overflow hidden

        .palette-label
          font-size 7pt
          color #ccc
</style>
