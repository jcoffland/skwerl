<script>
import GridPanZoom       from './GridPanZoom.vue'
import GridPortSnap      from './GridPortSnap.vue'
import GridSelection     from './GridSelection.vue'
import ComponentPalette  from './ComponentPalette.vue'
import GridComponent     from './GridComponent.vue'
import GridMinimap       from './GridMinimap.vue'
import ConnectGridAction from './ConnectGridAction.js'
import MoveGridAction    from './MoveGridAction.js'
import ResizeGridAction  from './ResizeGridAction.js'
import PanGridAction     from './PanGridAction.js'
import SelectGridAction  from './SelectGridAction.js'
import DragGridAction    from './DragGridAction.js'


const rectanglesOverlap = (x1, y1, w1, h1, x2, y2, w2, h2) => {
  return !(x1 + w1 <= x2 || x2 + w2 <= x1 || y1 + h1 <= y2 || y2 + h2 <= y1)
}


export default {
  name: 'Grid',
  mixins: [GridPanZoom, GridPortSnap, GridSelection],
  components: {ComponentPalette, GridComponent, GridMinimap},


  props: {
    graph:          {type: Object, default: () => {}},
    componentTypes: {type: Array,  default: () => []},
  },


  data() {
    return {
      action: null,
    }
  },


  computed: {
    components() {return this.graph.components || {}},


    connections() {
      let connections = this.graph?.connections ?? []
      if (this.action?.type == 'drag')
        connections = connections.concat(this.action.connections ?? [])

      return connections.map(con => {
        const src   = `${con.srcID}:${con.srcPort}`
        const dst   = `${con.dstID}:${con.dstPort}`
        const start = this.ports[con.srcID].outputs[con.srcPort]
        const end   = this.ports[con.dstID].inputs[con.dstPort]
        const path  = (start && end) ? this.createPath(start, end) : ''
        return {...con, start, end, path, id: `con-${src}-${dst}`}
      })
    },


    ports() {
      const ports = {}
      let comps = Object.entries(this.components)
      if (this.action?.type == 'drag')
        comps = comps.concat(Object.entries(this.action.components ?? {}))

      for (const [id, comp] of comps)
        ports[id] = {
          inputs:  this.getCompPortPositions(comp, comp.inputs,  false),
          outputs: this.getCompPortPositions(comp, comp.outputs, true),
        }

      return ports
    },


    contentBounds() {
      if (Object.keys(this.components).length) {
        // Find component bounds
        let [minX, minY, maxX, maxY] =
          [Infinity, Infinity, -Infinity, -Infinity]

        for (const comp of Object.values(this.components)) {
          minX = Math.min(minX, comp.x * this.gridSize)
          minY = Math.min(minY, comp.y * this.gridSize)
          maxX = Math.max(maxX, (comp.x + comp.width)  * this.gridSize)
          maxY = Math.max(maxY, (comp.y + comp.height) * this.gridSize)
        }

        return {min: {x: minX, y: minY}, max: {x: maxX, y: maxY}}
      }
    },
  },


  mounted() {document.addEventListener('keydown', this.onKeyDown)},
  beforeUnmount() {document.removeEventListener('keydown', this.onKeyDown)},


  methods: {
    cancelAction() {this.action = null},


    startAction(action, e) {
      this.cancelAction()
      this.action = action
      action.onStart(e)
    },


    endAction(e) {
      if (this.action) this.action.onEnd(e)
      this.cancelAction()
    },


    onKeyDown(e) {
      if (e.key == 'Delete' || e.key == 'Backspace') {
        if (document.activeElement.tagName == 'INPUT') return
        e.preventDefault()
        this.deleteSelection()
      }
    },


    onComponentPointerDown(id, e) {
      if (e.buttons != 1) return

      this.$refs.gridCanvas.setPointerCapture(e.pointerId)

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

      this.$refs.gridCanvas.setPointerCapture(e.pointerId)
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
      if (this.action?.type == 'drag') this.action.onMove(e)
    },


    startComponentResize(e, id) {
      this.$refs.gridCanvas.setPointerCapture(e.pointerId)
      this.startAction(new ResizeGridAction(this, id), e)
    },


    getCompPortPosition(comp, index, isOut) {
      const x = (comp.x + (isOut ? comp.width : 0)) * this.gridSize
      return {
        x: x + (isOut ? -4 : 4),
        y: comp.y * this.gridSize + (1 + index) * 16 + 5.5
      }
    },


    getUIDims(comp, ui) {
      let {r, l, t, b, w = 1, h = 1} = ui

      const gridW  = (comp.width  * this.gridSize - 28) / comp.width
      const gridH  = (comp.height * this.gridSize - 26) / comp.height
      const scaleX = ui.units == 'px' ? 1 : gridW
      const scaleY = ui.units == 'px' ? 1 : gridH
      const compW  = comp.width  * gridW
      const compH  = comp.height * gridH

      l *= scaleX
      r *= scaleX
      w *= scaleX
      t *= scaleY
      b *= scaleY
      h *= scaleY

      const x = isFinite(l) ? l : (isFinite(r) ? compW - r : 0)
      const y = isFinite(t) ? t : (isFinite(b) ? compH - b : 0)
      w = (isFinite(l) && isFinite(r)) ? compW - r - l : (isFinite(w) ? w : 1)
      h = (isFinite(t) && isFinite(b)) ? compW - t - b : (isFinite(h) ? h : 1)

      return {x, y, w, h}
    },


    getPortUI(comp, port, isOut) {
      for (let ui of comp.ui)
        if (ui[isOut ? 'output' : 'input'] == port)
          return ui
    },


    getCompPortPositions(comp, ports, isOut) {
      return Object.fromEntries(
        Object.keys(ports).map(port => {
          const ui   = this.getPortUI(comp, port, isOut)
          const dims = this.getUIDims(comp, ui)
          const pos  = {
            x: this.gridSize * comp.x + dims.x + dims.w / 2 + 10,
            y: this.gridSize * comp.y + dims.y + dims.h / 2 + 19,
          }

          return [port, pos]
        })
      )
    },


    canPlaceComponent(bb, id) {
      for (const [cID, c] of Object.entries(this.components)) {
        if (id == cID) continue
        if (rectanglesOverlap(bb.x, bb.y, bb.width, bb.height, c.x, c.y,
            c.width, c.height))
          return false
      }

      return true
    },


    createPath(start, end) {
      const {x: x1, y: y1} = start
      const {x: x2, y: y2} = end
      const off = Math.abs(x2 - x1) * 0.4 + 12
      return `M ${x1} ${y1} C ${x1 + off} ${y1}, ${x2 - off} ${y2}, ${x2} ${y2}`
    },


    command(cmd, data) {this.$emit('cmd', cmd, data)},
    message(msg)       {this.$emit('msg', msg)},
  }
}
</script>


<template lang="pug">
.modular-grid(@contextmenu.prevent="")
  ComponentPalette(:components="componentTypes",
    @startDrag="pendingComp = $event", @endDrag="onDragEnd")

  GridMinimap(:width="width", :height="height", :gridSize="gridSize",
    :components="components", :panX="panX", :panY="panY", :zoom="zoom",
    :containerRef="$refs.gridContainer", @navigate="panTo",
    @wheel.prevent="onWheel")

  .grid-container(ref="gridContainer", @wheel.prevent="onWheel")
    .grid-canvas(ref="gridCanvas", :style="canvasStyle",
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
        :class="{connecting: action?.type == 'connect'}")
        defs
          marker#start(markerWidth="4", markerHeight="4",
            refX="4", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1.5", fill="#4a9Eff")
            line(x1="2", y1="2", x2="4", y2="2", stroke-width="1",
              stroke="#4a9Eff")

          marker#arrowhead(markerWidth="6", markerHeight="4",
            refX="2", refY="2", orient="auto")
            circle(cx="4", cy="2", r="1.5", fill="#4a9Eff")
            line(x1="2", y1="2", x2="4", y2="2", stroke-width="1",
              stroke="#4a9Eff")
            //- polygon(points="0 0, 4 2, 0 4", fill="#4a9Eff")

          //- Shared gradient definition for the fade circles
          radialGradient#con-grad(cx="50%" cy="50%" r="50%")
            stop(offset="0%" stop-color="#eee" stop-opacity="1")
            stop(offset="100%" stop-color="#eee" stop-opacity="0")

        template(v-for="con in connections", :key="con.id")
          defs
            //- The Mask using absolute coordinates
            mask(:id="'mask-' + con.id" maskUnits="userSpaceOnUse")
              //- Base opacity for the middle (e.g., #333 = ~20% visible)
              rect(x="-5000" y="-5000" width="10000" height="10000" fill="#333")

              //- Reveal start and end with absolute circles
              circle(:cx="con.start.x" :cy="con.start.y" r="40"
                fill="url(#con-grad)")
              circle(:cx="con.end.x" :cy="con.end.y" r="40"
                fill="url(#con-grad)")

          path(:d="con.path", stroke="#4a9Eff",
            stroke-width="2", fill="none", :mask="`url(#mask-${con.id})`",
            marker-start="url(#start)", marker-end="url(#arrowhead)")

        path(v-if="action?.type == 'connect'", :d="action.path",
          stroke="rgba(74, 158, 255, 0.6)", stroke-width="2",
          stroke-dasharray="5,5", fill="none", marker-end="url(#arrowhead)")

      .selection-box(v-if="action?.type == 'select'", :style="action.style")

      GridComponent(v-for="(comp, id) in components", :id="id", :comp="comp",
        :gridSize="gridSize", :isSelected="isSelected(id)",
        @pointerdown="onComponentPointerDown(id, $event)",
        @startResize="startComponentResize")

      template(v-if="action?.type == 'drag'")
        GridComponent.component-preview(v-for="comp of action.components",
          :id="comp.id", :comp="comp", :gridSize="gridSize")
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

      .selection-box
        position absolute
        border 2px solid #4a9eff
        background rgba(74, 158, 255, 0.1)
        pointer-events none
        z-index 100
</style>
