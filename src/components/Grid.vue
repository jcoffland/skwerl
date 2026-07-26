<script>
import GridPortMap       from './GridPortMap.js'
import GridPanZoom       from './GridPanZoom.vue'
import GridSelection     from './GridSelection.vue'
import GridComponent     from './GridComponent.vue'
import GridConnection    from './GridConnection.vue'
import GridPort          from './GridPort.vue'
import GridMinimap       from './GridMinimap.vue'
import ConnectGridAction from './ConnectGridAction.js'
import MoveGridAction    from './MoveGridAction.js'
import ResizeGridAction  from './ResizeGridAction.js'
import PanGridAction     from './PanGridAction.js'
import SelectGridAction  from './SelectGridAction.js'
import DragGridAction    from './DragGridAction.js'
import Connection        from '../engine/Connection.js'
import {buildCompound, ungroupCompound, renameCommands} from '../engine/Compound.js'


const rectanglesOverlap = (a, b) => {
  return !(a.x + a.width <= b.x || b.x + b.width <= a.x ||
    a.y + a.height <= b.y || b.y + b.height <= a.y)
}


const portsEqual = (a, b) => {
  return a?.id == b?.id && a?.port == b?.port && a?.out == b?.out
}


export default {
  name: 'Grid',
  mixins: [GridPanZoom, GridSelection],
  components: {GridComponent, GridConnection, GridPort, GridMinimap},


  props: {
    graph: {type: Object, default: () => {}},
  },


  data() {
    return {
      action:   null,
      snapPort: null,
      portMap:  new GridPortMap
    }
  },


  provide() {return {portMap: this.portMap}},


  computed: {
    container()     {return this.$refs.container},
    actionType()    {return this.action?.type},
    contentBounds() {return this.portMap.bounds},


    components() {
      let comps = this.graph.components || {}
      if (this.actionType == 'drag')
        comps = {...comps, ...this.action.components}
      return comps
    },


    connections() {
      let cons = this.graph?.connections ?? []
      if (this.actionType == 'drag')
        cons = cons.concat(this.action.connections ?? [])

      return cons
    },


    // Coalesce member connections into logical wires: one per (srcID,
    // srcEndpoint) -> (dstID, dstEndpoint) where endpoint = the group name if
    // the port is grouped, else the port itself.  A plain connection is a wire
    // of one.  All UI interaction happens on wires; group vs plain differs only
    // here (read) and at command time (write).
    wires() {
      const map = new Map()
      for (const con of this.connections) {
        const src = this.portGroup(con.srcID, con.srcPort, true)  ?? con.srcPort
        const dst = this.portGroup(con.dstID, con.dstPort, false) ?? con.dstPort
        const key = `${con.srcID}.${src}->${con.dstID}.${dst}`
        let wire  = map.get(key)
        if (!wire) {
          wire = {key, srcID: con.srcID, srcPort: src,
            dstID: con.dstID, dstPort: dst, cons: []}
          map.set(key, wire)
        }
        wire.cons.push(con)
      }
      return [...map.values()]
    },


    // A grabbable dot at each connected input, drawn above the components so
    // controls (knobs) can't swallow the pointer — detach/reroute like a port
    inputPorts() {
      const dots = []
      for (const wire of this.wires) {
        const pos = this.portMap.getPortPosition(wire.dstID, wire.dstPort, false)
        if (!pos) continue

        const comp = this.graph.components?.[wire.dstID]
        const g    = comp?.ui?.find(
          u => u.ui == 'group' && u.input == wire.dstPort)
        dots.push({
          key:    wire.key,
          label:  `${wire.dstID}.${wire.dstPort}`,
          pos,
          config: g ? {color: g.color} : (comp?.inputs?.[wire.dstPort] ?? {}),
          active: portsEqual({id: wire.dstID, port: wire.dstPort, out: false},
            this.snapPort),
        })
      }
      return dots
    },


    // Reliable dependency for watching selection changes (iterating the Set
    // tracks add/delete/clear); emitted up so the side panel can follow.
    selectedArray() {return [...this.selection]},
  },


  watch: {
    selectedArray(v) {this.$emit('selection', v)},
  },


  mounted() {
    document.addEventListener('keydown', this.onKeyDown)
    this.$emit('selection', this.selectedArray)
  },


  beforeUnmount() {document.removeEventListener('keydown', this.onKeyDown)},


  methods: {
    cancelAction() {this.action = null},


    startAction(action, e) {
      this.cancelAction()
      this.action = action
      this.action.onStart(e)  // Note, must call via this for reactivity
    },


    endAction(e) {
      if (this.action) this.action.onEnd(e)
      this.cancelAction()
    },


    capturePointer(e) {this.$refs.canvas.setPointerCapture(e.pointerId)},


    onKeyDown(e) {
      if (e.key == 'Delete' || e.key == 'Backspace') {
        if (document.activeElement.tagName == 'INPUT') return
        e.preventDefault()
        this.deleteSelection()
      }
    },


    onComponentPointerDown(id, e) {
      if (e.buttons != 1) return

      // Double-click a compound to open its editor (pointer capture below
      // swallows the DOM dblclick, so detect it by timing here).
      const now = Date.now()
      const dbl = id == this._lastDownID && now - (this._lastDownAt || 0) < 400
      this._lastDownID = id
      this._lastDownAt = now
      if (dbl && this.graph.components[id]?.type == 'compound') {
        e.stopPropagation()
        return this.$emit('open-compound', id)
      }

      this.capturePointer(e)

      if (e.ctrlKey || e.metaKey) {
        this.startAction(new DragGridAction(this), e)
        e.stopPropagation()

      } else if (e.shiftKey) {
        e.stopPropagation()
        this.toggleSelect(id)
        if (this.isSelected(id)) this.startAction(new MoveGridAction(this), e)

      } else if (this.snapPort) this.startAction(new ConnectGridAction(this), e)
      else {
        this.groupSelect(id)
        this.startAction(new MoveGridAction(this), e)
      }
    },


    onPointerDown(e) {
      if (e.buttons != 1) return

      this.capturePointer(e)
      this.onPinchStart(e)

      if (this.action) return

      if (e.shiftKey) return this.startAction(new PanGridAction(this), e)
      if (!e.ctrlKey && !e.metaKey) this.clearSelection()

      if (this.snapPort) this.startAction(new ConnectGridAction(this), e)
      else this.startAction(new SelectGridAction(this), e)
    },


    onPointerMove(e) {
      this.onPinchMove(e)
      this.updateSnapPort(e)
      if (this.action) this.action.onMove(e)
    },


    onPointerUp(e)     {this.endAction(e)},
    onPointerCancel(e) {this.endAction(e)},
    onDrop(e)          {this.endAction(e)},
    onDragEnd()        {this.cancelAction()},


    onDragOver(e) {
      e.preventDefault()
      if (!this.action) this.startAction(new DragGridAction(this, true), e)
      if (this.actionType == 'drag') this.action.onMove(e)
    },


    startComponentResize(e, id) {
      this.capturePointer(e)
      this.startAction(new ResizeGridAction(this, id), e)
    },


    newCompID(type, exists = id => !!this.components[id]) {
      for (let i = 0; i < 10000; i++)
        if (!exists(`${type}-${i}`)) return `${type}-${i}`

      throw TypeError('Could not allocate component ID')
    },


    canPlaceComponent(bb, id) {
      for (const [cID, comp] of Object.entries(this.components))
        if (id != cID && rectanglesOverlap(bb, comp)) return false

      return true
    },


    isPortActive(port) {return portsEqual(port, this.snapPort)},


    // Member ports of a `ui:'group'` named `port` on component `id`, or null
    groupMembers(id, port, out) {
      const comp = this.graph.components?.[id]
      if (!comp) return null
      for (const ui of comp.ui || [])
        if (ui.ui == 'group' && (out ? ui.output : ui.input) == port)
          return ui.ports
      return null
    },


    // Name of the `ui:'group'` on `id` whose members include `port`, or null
    portGroup(id, port, out) {
      const comp = this.graph.components?.[id]
      if (!comp) return null
      for (const ui of comp.ui || [])
        if (ui.ui == 'group' && (out ? ui.output : ui.input) &&
            ui.ports.includes(port))
          return out ? ui.output : ui.input
      return null
    },


    // The wire feeding an input endpoint (group name or plain port), or null
    findWire(dstID, dstPort) {
      return this.wires.find(w => w.dstID == dstID && w.dstPort == dstPort)
    },


    updateSnapPort(e) {
      this.snapPort = null

      if (!this.action || this.actionType == 'connect') {
        const inputOnly = this.actionType == 'connect'
        const port = this.portMap.findNearByPort(this.getRelativeCoords(e))
        if (port && (!inputOnly || !port.out)) this.snapPort = port
      }
    },


    getConnectionID(con) {return Connection.toString(con)},


    getConnection(con) {
      return {
        id:    this.getConnectionID(con),
        start: this.portMap.getPortPosition(con.srcID, con.srcPort, true),
        end:   this.portMap.getPortPosition(con.dstID, con.dstPort, false),
      }
    },


    // Pack the current selection into a new compound (see buildCompound).
    groupSelection() {
      if (!this.selection.size) return
      const {cid, compound, boundary, delIds} =
        buildCompound(this.graph, [...this.selection])

      this.command('begin-block', 'group into compound')
      for (const id of delIds) this.command('del-comp', id)
      this.command('add-comp', {id: cid, config: compound})
      for (const con of boundary) this.command('add-con', con)
      this.command('end-block')
      this.clearSelection()
      this.message('Grouped into compound')
    },


    // Dissolve a compound back into this graph (see ungroupCompound).
    ungroup(id) {
      for (const [cmd, data] of ungroupCompound(this.graph, id))
        this.command(cmd, data)
      this.clearSelection()
      this.message('Ungrouped compound')
    },


    // Rename a component's identifier (see renameCommands).
    rename(oldId, newId) {
      const comps = this.graph.components
      if (!comps[oldId] || newId == oldId) return
      if (!newId || comps[newId])
        return this.message(`Name "${newId}" already in use`)

      for (const [cmd, data] of renameCommands(this.graph, oldId, newId))
        this.command(cmd, data)
      this.clearSelection()
      this.message(`Renamed to ${newId}`)
    },


    command(cmd, data) {this.$emit('cmd', cmd, data)},
    message(msg)       {this.$emit('msg', msg)},
  }
}
</script>


<template lang="pug">
.modular-grid(@contextmenu.prevent="")
  GridMinimap(:width="width", :height="height", :gridSize="gridSize",
    :components="components", :panX="panX", :panY="panY", :zoom="zoom",
    :containerRef="$refs.container", @navigate="panTo",
    @wheel.prevent="onWheel")

  .grid-container(ref="container", @wheel.prevent="onWheel")
    .grid-canvas(ref="canvas", :style="canvasStyle",
      @pointerdown="onPointerDown", @pointermove="onPointerMove",
      @pointerup="onPointerUp", @pointercancel="onPointerCancel",
      @dragover="onDragOver", @drop="onDrop")
      svg.grid-lines(:viewBox="`0 0 ${width} ${height}`",
        :style="{width: `${width}px`, height: `${height}px`}")
        defs
          pattern(id="grid", :width="gridSize", :height="gridSize",
            patternUnits="userSpaceOnUse")
            path(:d="`M ${gridSize} 0 L 0 0 0 ${gridSize}`",
              fill="none", stroke="#333", stroke-width="0.5")
        rect(width="100%", height="100%", fill="url(#grid)")
        line(stroke="#343434", stroke-width="1" x1="50%", x2="50%",
          :y1="(height / 2 - gridSize)",
          :y2="(height / 2 + gridSize)")
        line(stroke="#343434", stroke-width="1" y1="50%", y2="50%",
          :x1="(width / 2 - gridSize)",
          :x2="(width / 2 + gridSize)")

      svg.connections-layer(:viewBox="`0 0 ${width} ${height}`",
        :style="{width: `${width}px`, height: `${height}px`}",
        :class="{connecting: actionType == 'connect'}")
        defs
          marker#con-start(markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#4a9Eff")

          marker#con-end(markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#4a9Eff")
            //- polygon(points="0 0, 4 2, 0 4", fill="#4a9Eff")

          //- Shared gradient definition for the fade circles
          radialGradient#con-grad(cx="50%" cy="50%" r="50%")
            stop(offset="0%" stop-color="#eee" stop-opacity="1")
            stop(offset="100%" stop-color="#eee" stop-opacity="0")

        GridConnection(v-for="wire in wires",
          :key="wire.key", :con="getConnection(wire)")

        GridConnection(v-if="actionType == 'connect'", :con="action")

      .selection-box(v-if="actionType == 'select'", :style="action.style")

      GridComponent(v-for="(comp, id) in components", :key="id", :id="id",
        :comp="comp", :gridSize="gridSize", :isSelected="isSelected(id)",
        @pointerdown="onComponentPointerDown(id, $event)",
        @startResize="startComponentResize", @ungroup="ungroup",
        @import="$emit('import', $event)", @edit-comp="$emit('edit-comp', $event)",
        @save-lib="$emit('save-lib', $event)")

      .ports-layer
        GridPort(v-for="d in inputPorts", :key="d.key", :id="d.label",
          :config="d.config", :active="d.active",
          :style="{left: `${d.pos.x}px`, top: `${d.pos.y}px`}")
</template>


<style lang="stylus">
.modular-grid
  flex 1
  display flex
  flex-direction column
  overflow hidden
  user-select none
  -webkit-user-select none

  .component-palette
    border-bottom 1px solid #3a3a3a

  .grid-container
    flex 1
    overflow hidden
    background #0d0d0d
    position relative

    .grid-canvas
      position relative
      cursor crosshair

      .grid-lines
        position absolute
        top 0
        left 0
        pointer-events none

      .connections-layer
        position absolute
        top 0
        left 0
        pointer-events none
        z-index 80

        &.connecting path
          pointer-events none

        .live-connection
          stroke-dasharray 5,5
          stroke-width 3

      .ports-layer
        position absolute
        top 0
        left 0
        pointer-events none
        z-index 90

        .grid-port
          position absolute
          pointer-events auto
          transform translate(-50%, -50%)

      .selection-box
        position absolute
        border 2px solid #4a9eff
        background rgba(74, 158, 255, 0.1)
        pointer-events none
        z-index 100
</style>
