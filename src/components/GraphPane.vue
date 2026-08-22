<script>
import Grid       from './Grid.vue'
import SidePanel  from './SidePanel.vue'
import FaceEditor from './FaceEditor.vue'


// The graph editor and, under it, the compound's face.  The face is its own
// resizable panel across the bottom rather than a section of the side panel:
// stacked in that column under the element inspector, selecting an element grew
// the inspector and pushed the face down out of sight.
export default {
  name:       'GraphPane',
  components: {Grid, SidePanel, FaceEditor},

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
    graph:    {type: Object, default: () => ({components: {}, connections: []})},
    path:     {type: String, default: ''},
    compound: {type: Object, default: null},   // current compound face, or null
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

    // Palette lives above this pane (in App); relay its drag to the grid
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
    growTo(id, n)    {return this.$refs.grid.resize(id, n)},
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
  .gp-main
    SidePanel(:style="{width: `${panelWidth}px`}", :graph="graph",
      :selectedIds="selectedIds", @rename="onRename",
      @msg="$emit('msg', $event)")

    .pane-grip(@pointerdown="startResize")

    Grid(ref="grid", :graph="graph",
      @cmd="command", @msg="$emit('msg', $event)",
      @open-compound="$emit('open-compound', $event)",
      @import="$emit('import', $event)", @edit-comp="$emit('edit-comp', $event)",
      @save-lib="$emit('save-lib', $event)",
      @save-media="$emit('save-media', $event)",
      @media-drop="$emit('media-drop', $event)",
      @selection="onSelection")

  //- Only inside a compound: at the top level there is no face to show
  FaceEditor(v-if="compound", :compound="compound",
    @edit="$emit('edit', $event)", @rename-port="$emit('rename-port', $event)",
    @toggle-ui-edit="$emit('toggle-ui-edit')", @msg="$emit('msg', $event)")
</template>


<style lang="stylus">
.graph-pane
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0

  // The graph itself: side panel, grip, grid.  The face panel sits under all
  // three, so it spans the window rather than the width of one column.
  .gp-main
    flex 1
    display flex
    min-height 0
    min-width 0

  .pane-grip
    width 5px
    flex-shrink 0
    cursor ew-resize
    background #2a2a2a

    &:hover
      background #4a9eff
</style>
