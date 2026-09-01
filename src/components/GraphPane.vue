<script>
import Grid         from './Grid.vue'
import LibraryTree  from './LibraryTree.vue'
import TransportBar from './TransportBar.vue'
import PanelDivider from './PanelDivider.vue'
import BottomPanel  from './BottomPanel.vue'


// The whole editing area: the library down the left, and beside it the column
// that holds the song's timeline, the graph, and the tabbed panel across the
// bottom.  The panel is in the same column as the grid, not the window, so the
// library stays full height beside all of it.
export default {
  name:       'GraphPane',
  components: {Grid, LibraryTree, TransportBar, PanelDivider, BottomPanel},

  // Scope internal controls to the flattened leaf ids.  App keys this pane by
  // path, so a fresh instance (and provide) is created per level.  hoverState is
  // shared across both panes so a face element and its subgraph twin link.
  // faceView carries the face editor's zoom back to the grid pane, so a UI
  // element dragged toward the face can preview itself at the face's scale.
  provide() {
    return {compoundPath: this.path, hoverState: this.hoverState,
      setHover: k => this.hoverState.key = k, faceView: this.faceView,
      faceDrag: this.faceDrag}
  },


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
      selectedIds: [],
      panelWidth:  +localStorage.getItem('sidePanelWidth') || 300,
      hoverState:  {key: null},   // {id, port} of the linked element being hovered
      faceView:    {zoom: 1},     // the face editor's zoom, shared with the grid
      faceDrag:    {el: null},    // element being dragged from the grid onto the
                                  // face: the source stashes it here because
                                  // dataTransfer is unreadable during dragover
    }
  },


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
    growTo(id, n)    {return this.$refs.grid.setStrips(id, n)},
    insStrip(id, at) {return this.$refs.grid.insStrip(id, at)},
    delStrip(id, at) {return this.$refs.grid.delStrip(id, at)},
    snap()           {this.$refs.grid.snap()},
    selectAll()      {this.$refs.grid.selectAll()},
    groupSelection() {this.$refs.grid.groupSelection()},
    clearSelection() {this.$refs.grid.clearSelection()},
    abortAction()    {return this.$refs.grid.abortAction()},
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

    Grid(ref="grid", :graph="graph",
      @cmd="command", @msg="$emit('msg', $event)",
      @open-compound="$emit('open-compound', $event)",
      @import="$emit('import', $event)", @edit-face="$emit('edit-face', $event)",
      @save-lib="$emit('save-lib', $event)",
      @save-media="$emit('save-media', $event)",
      @media-drop="$emit('media-drop', $event)",
      @selection="onSelection")

    PanelDivider

    BottomPanel(:graph="graph", :selectedIds="selectedIds",
      :compound="compound", :components="components", :classFace="classFace",
      @rename="onRename", @edit="$emit('edit', $event)",
      @rename-port="$emit('rename-port', $event)", @edit-face="$emit('edit-face', $event)",
      @toggle-ui-edit="$emit('toggle-ui-edit')", @msg="$emit('msg', $event)")
</template>


<style lang="stylus">
.graph-pane
  flex 1
  display flex
  min-height 0
  min-width 0

  .gp-side
    flex none
    display flex
    flex-direction column
    min-height 0
    background #141414
    border-right 1px solid #3a3a3a
    overflow hidden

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
</style>
