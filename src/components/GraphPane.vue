<script>
import Grid      from './Grid.vue'
import SidePanel from './SidePanel.vue'


export default {
  name:       'GraphPane',
  components: {Grid, SidePanel},

  // Scope internal controls to the flattened leaf ids.  App keys this pane by
  // path, so a fresh instance (and provide) is created per level.  hoverState is
  // shared across both panes so a face element and its subgraph twin link.
  provide() {
    return {compoundPath: this.path, hoverState: this.hoverState,
      setHover: k => this.hoverState.key = k}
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
    snap()           {this.$refs.grid.snap()},
    selectAll()      {this.$refs.grid.selectAll()},
    groupSelection() {this.$refs.grid.groupSelection()},
    clearSelection() {this.$refs.grid.clearSelection()},
  },
}
</script>


<template lang="pug">
.graph-pane
  SidePanel(:style="{width: `${panelWidth}px`}", :graph="graph",
    :selectedIds="selectedIds", :compound="compound",
    @rename="onRename", @edit="$emit('edit', $event)",
    @rename-port="$emit('rename-port', $event)", @msg="$emit('msg', $event)")

  .pane-grip(@pointerdown="startResize")

  Grid(ref="grid", :graph="graph",
    @cmd="command", @msg="$emit('msg', $event)",
    @open-compound="$emit('open-compound', $event)",
    @selection="onSelection")
</template>


<style lang="stylus">
.graph-pane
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
