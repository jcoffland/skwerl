<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import Input         from './Input.vue'
import {GRID_SIZE}   from '../engine/Compound.js'
import {hideDragImage} from './dragImage.js'
import {compHelp}    from './uiElement.js'
import {layoutOf} from '../engine/layout.js'


// Every component to drop on the grid, by category.  It had a help box of its
// own down the right; each item now says where its own text lives and the help
// panel reads it, which is the same text under the pointer whether the
// component is in here or already on the grid (see src/help/panel.js).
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
      active:  'all',
      search:  '',
    }
  },


  methods: {
    // Where the entry's own text lives, as the candidates the panel resolves:
    // the same pair a component on the grid answers with -- its class, or the
    // library entry it stands for (see uiElement.compHelp)
    itemHelp(comp) {return {chain: compHelp(comp), label: comp.name ?? comp.type}},


    // The tab hands the keyboard straight to the search box (see BottomPanel)
    focusSearch() {this.$refs.search?.focus()},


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
      // 'copy', not 'move': the grid names the drop 'copy' and a dropEffect
      // outside effectAllowed kills the drag -- no drop event, nothing added
      e.dataTransfer.effectAllowed = 'copy'
    },


    onDragEnd(e) {this.$emit('end-drag', e)},


    // Always render at GRID_SIZE and scale the whole thing down: px-positioned
    // face elements don't follow the grid size (see GRID_SIZE).
    getComponentScale(comp) {
      if (layoutOf(comp).height == 1) return 0.4
      return 60 / (layoutOf(comp).height * GRID_SIZE)
    },


    getComponentStyle(comp) {
      const scale = this.getComponentScale(comp) * GRID_SIZE

      return {
        width:  `${layoutOf(comp).width  * scale}px`,
        height: `${layoutOf(comp).height * scale}px`,
      }
    },


    gridSize() {return GRID_SIZE}
  }
}
</script>


<template lang="pug", scoped>
.component-palette(v-help)
  .categories-container
    .search(v-help="'part.search'")
      SearchIcon.icon
      Input(ref="search", v-model="search", @keyup.esc="search = ''",
        :immediate="true")
      XIcon.icon.clear-search(@click="search = ''")

    .categories(v-help="'part.categories'")
      .category(v-for="cat in ['all'].concat(categoryNames)",
        :class="{active: cat == active && !search}",
        @click="setCategory(cat)") {{cat}}

  .items(ref="items")
    template(v-for="cat in categoryNames")
      .cat-block(v-if="showCategory(cat)")
        .cat-name(v-if="showName(cat)") {{cat}}
        .cat-items
          //- What it IS is read from the help panel before it is dropped rather
          //- than after (see itemHelp)
          .palette-item(v-for="comp in categories[cat]", draggable="true",
              v-help="itemHelp(comp)",
              @dragstart="onDragStart($event, comp)", @dragend="onDragEnd")

            .palette-component(:style="getComponentStyle(comp)")
              GridComponent(:comp="comp", inert, :gridSize="gridSize()",
                :style="{scale: getComponentScale(comp)}")

            label.palette-label {{comp.name ?? comp.type}}
</template>


<style lang="stylus">
// A tab of the bottom panel: the search and the category strip down the left,
// the components beside them in as many rows as it takes.  The left column is
// fixed; only the items scroll.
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

    // Two columns: one per row outgrew the panel once there were more than a
    // dozen of them, and the names are short enough to pair up
    .categories
      flex 1
      display grid
      grid-template-columns repeat(2, 1fr)
      align-content start
      gap 1px 10px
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
        flex 1
        min-width 0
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

        // Marks the one the help panel is talking about.  Border and padding
        // are always there, only the colour changes, so nothing moves.
        padding 3px
        border-radius 4px
        border 1px solid rgba(#000, 0)

        &:hover
          border-color #4a9eff
          background rgba(#4a9eff, 0.12)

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
