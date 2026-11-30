<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Grid         from './Grid.vue'
import LibraryTree  from './LibraryTree.vue'
import TransportBar from './TransportBar.vue'
import PanelDivider from './PanelDivider.vue'
import BottomPanel  from './BottomPanel.vue'
import FaceModeBar  from './FaceModeBar.vue'
import HelpPanel    from './HelpPanel.vue'
import help         from '../help/panel.js'


// The whole editing area: the library down the left, the help down the right,
// and between them the column that holds the song's timeline, the graph, and
// the tabbed panel across the bottom.  The panel is in the same column as the
// grid, not the window, so both side columns stay full height beside all of it.
//
// The help panel's own state is a store and not held here: this pane is keyed
// by path, so entering a compound builds a fresh one, and a width kept here
// would have been re-read from storage on the way in and out (see help/panel).
export default {
  name:       'GraphPane',
  components: {Grid, LibraryTree, TransportBar, PanelDivider, BottomPanel,
    FaceModeBar, HelpPanel},

  // Scope internal controls to the flattened leaf ids.  App keys this pane by
  // path, so a fresh instance (and provide) is created per level.  hoverState is
  // shared across both panes so a face element and its subgraph twin link.
  // faceView carries the face editor's zoom back to the grid pane, so a UI
  // element dragged toward the face can preview itself at the face's scale.
  provide() {
    return {compoundPath: this.path, hoverState: this.hoverState,
      setHover: ks => this.hoverState.keys = ks, faceView: this.faceView,
      faceDrag: this.faceDrag, faceSel: this.faceSel}
  },


  inject: {uiEdit: {default: false}},


  props: {
    graph:      {type: Object, default: () => ({components: {}, connections: []})},
    path:       {type: String, default: ''},
    compound:   {type: Object, default: null},   // current compound face, or null
    classFace:  {type: Object, default: null},   // {type, config} while laying
                                                 // out a class's face
    components: {type: Array,  default: () => []},   // palette entries
  },


  data() {
    return {
      help,
      selectedIds: [],
      panelWidth:  +localStorage.getItem('sidePanelWidth') || 300,
      hoverState:  {keys: null},  // [{id, port}] the hovered element is linked to
      faceView:    {zoom: 1},     // the face editor's zoom, shared with the grid
      faceDrag:    {els: null},   // elements being dragged from the grid onto
                                  // the face: the source stashes them here
                                  // because dataTransfer is unreadable during
                                  // dragover
      // What the grid has picked to put on the face.  `keys` is the selection
      // and `els` is what each pickable element would add, published by the
      // elements themselves -- so a drag of the selection, or a band that never
      // touched them, carries elements this pane cannot otherwise describe
      // (see UIView, SelectGridAction).
      faceSel:     {keys: new Set(), els: new Map()},
    }
  },


  // Nothing outside the mode can act on the picked elements, so they go with it
  watch: {uiEdit(on) {if (!on) this.faceSel.keys = new Set()}},


  // GridPanZoom snaps on mount before children register their dims; re-snap
  // once content is measured so the graph is centered on open.
  mounted() {this.$nextTick(() => this.$refs.grid?.snap())},


  methods: {
    command(cmd, data) {this.$emit('cmd', cmd, data)},
    onSelection(ids)   {this.selectedIds = ids},
    onRename(e)        {this.$refs.grid.rename(e.oldId, e.newId)},

    // Palette lives in the bottom panel; relay its drag to the grid
    setPendingComp(comp) {this.$refs.grid.pendingComp = comp},
    paletteDragEnd()     {this.$refs.grid.onDragEnd()},

    // The library's own grip.  The help panel's is a PanelDivider: it
    // collapses, so it has the same arrows and the same stops as the bottom
    // panel and it drives its own store (see PanelDivider).
    startResize(e) {
      this._startX = e.clientX
      this._startW = this.panelWidth
      document.addEventListener('pointermove', this.onResize)
      document.addEventListener('pointerup',   this.endResize)
    },


    onResize(e) {
      const dx = e.clientX - this._startX
      this.panelWidth = Math.max(150, Math.min(600, this._startW + dx))
    },


    endResize() {
      document.removeEventListener('pointermove', this.onResize)
      document.removeEventListener('pointerup',   this.endResize)
      localStorage.setItem('sidePanelWidth', this.panelWidth)
    },

    // App-level actions delegate to the grid
    newCompID(type)  {return this.$refs.grid.newCompID(type)},
    canPlace(bb)     {return this.$refs.grid.canPlaceComponent(bb)},
    settle()         {return this.$refs.grid?.settle()},
    insStrip(id, at, o) {return this.$refs.grid.insStrip(id, at, o)},
    delStrip(id, at) {return this.$refs.grid.delStrip(id, at)},
    snap()           {this.$refs.grid.snap()},
    selectAll()      {this.$refs.grid.selectAll()},
    groupSelection() {this.$refs.grid.groupSelection()},
    clearSelection() {this.$refs.grid.clearSelection()},
    abortAction()    {return this.$refs.grid.abortAction()},

    // Whether a grid-scoped shortcut is the grid's to answer right now.  Asked
    // of the GRID and not of this pane: the bottom panel is a sibling of it in
    // here, so a face being laid out is inside the pane too (see App.onKeyDown).
    answersKeys()    {return !!this.$refs.grid?.answersKeys()},
  },
}
</script>


<template lang="pug">
.graph-pane
  .gp-side(:style="{width: `${panelWidth}px`}")
    LibraryTree

  .pane-grip(@pointerdown="startResize")

  .gp-col
    TransportBar

    //- The mode bar sits OVER the grid, so the grid needs a box of its own to
    //- be positioned against -- `.gp-col` starts at the timeline, which is not
    //- where "the top of the graph" is (see FaceModeBar)
    .gp-graph
      Grid(ref="grid", :graph="graph", :compound="compound",
        :palette="components",
        @cmd="command", @msg="$emit('msg', $event)",
        @upgrade="$emit('upgrade', $event)", @edit-face="$emit('edit-face', $event)",
        @save-lib="$emit('save-lib', $event)",
        @save-media="$emit('save-media', $event)",
        @media-drop="$emit('media-drop', $event)",
        @selection="onSelection")

      FaceModeBar

    PanelDivider

    BottomPanel(:graph="graph", :selectedIds="selectedIds",
      :compound="compound", :components="components", :classFace="classFace",
      @rename="onRename", @edit="$emit('edit', $event)",
      @rename-port="$emit('rename-port', $event)", @edit-face="$emit('edit-face', $event)",
      @msg="$emit('msg', $event)")

  //- The divider is always there, arrows and all: it is what brings the panel
    back, so it cannot go away with it.  The panel itself is unmounted while
    collapsed rather than hidden -- it keeps nothing, what it says being worked
    out from the ref it is handed, and the ref is tracked whether it is up or
    not (see help/panel.js).
  PanelDivider(axis="v", :store="help")

  //- Shrink is on, as the bottom panel's is: at full width the grips and the
    library come out of the panel rather than overflowing the pane
  .gp-help(v-if="help.open", :style="{flex: `0 1 ${help.frac * 100}%`}")
    HelpPanel
</template>


<style lang="stylus">
.graph-pane
  flex 1
  display flex
  min-height 0
  min-width 0

  .gp-side, .gp-help
    display flex
    flex-direction column
    min-height 0
    min-width 0
    background #141414
    overflow hidden

  .gp-side
    flex none
    border-right 1px solid #3a3a3a

  .gp-help
    border-left 1px solid #3a3a3a

  .pane-grip
    width 5px
    flex-shrink 0
    cursor ew-resize
    background #2a2a2a

    &:hover
      background #4a9eff

  // The timeline, the graph, the grip and the panel: one column, so the panel
  // spans exactly what the graph does and the library stays beside all of it
  .gp-col
    flex 1
    display flex
    flex-direction column
    min-height 0
    min-width 0

  // What the mode bar is pinned to.  Takes the flex the grid used to have, and
  // gives nothing else away: one child, laid out exactly as before.
  .gp-graph
    position relative
    flex 1
    display flex
    min-height 0
    min-width 0
</style>
