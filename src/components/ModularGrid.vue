<script>
import {toRaw}           from 'vue'
import ComponentPalette  from './ComponentPalette.vue'
import GridComponent     from './GridComponent.vue'


const parsePath = path => {
  const [id, ...rest] = path.split('.')
  return [id, rest.join('.')]
}


const parseConnection = conn => {
  return parsePath(conn[0]).concat(parsePath(conn[1]))
}


const connectionEq = (a, b) => {return a[0] == b[0] && a[1] == b[1]}



export default {
  name: 'ModularGrid',


  components: {ComponentPalette, GridComponent},


  props: {
    gridSize:       {type: Number, default: 80},
    graph:          {type: Object, default: () => {}},
    componentTypes: {type: Array,  default: () => []},
  },


  data() {
    return {
      width:            96 * this.gridSize,
      height:           64 * this.gridSize,
      zoom:             1,
      dragging:         null,
      moving:           null,
      connecting:       null,
      activeConnection: null,
      selection:        [],
      selecting:        null,
      panning:          null,
    }
  },

  computed: {
    components()     {return this.graph.components  || []},
    connections()    {return this.graph.connections || []},
    scaledGridSize() {return this.gridSize * this.zoom},


    canvasStyle() {
      return {
        width:  `${this.width  * this.zoom}px`,
        height: `${this.height * this.zoom}px`
      }
    },


    selectBoxStyle() {
      if (!this.selecting) return {}

      const {x, y, width, height} = this.selecting.box
      if (!width || !height) return {}

      return {
        left:   `${x}px`,
        top:    `${y}px`,
        width:  `${width}px`,
        height: `${height}px`
      }
    }
  },


  mounted() {
    this.fitToView()
    document.addEventListener('keydown', this.onKeyDown)
  },


  beforeUnmount() {
    document.removeEventListener('keydown', this.onKeyDown)
  },


  methods: {
    fitToView() {
      const cont = this.$refs.gridContainer

      let zoom    = 1
      let centerX = this.width  / 2
      let centerY = this.height / 2

      if (Object.keys(this.components).length) {
        // Find component bounds
        let [minX, minY, maxX, maxY] =
          [Infinity, Infinity, -Infinity, -Infinity]

        for (const comp of Object.values(this.components)) {
          minX = Math.min(minX, comp.x)
          minY = Math.min(minY, comp.y)
          maxX = Math.max(maxX, comp.x + comp.width)
          maxY = Math.max(maxY, comp.y + comp.height)
        }

        // Adjust zoom
        const width  = (maxX - minX) * this.gridSize
        const height = (maxY - minY) * this.gridSize

        const xZoom  = cont.clientWidth  / width
        const yZoom  = cont.clientHeight / height
        zoom         = Math.min(xZoom, yZoom) * 0.9

        // Center
        centerX = (minX + maxX) / 2 * this.gridSize * zoom
        centerY = (minY + maxY) / 2 * this.gridSize * zoom
      }

      this.zoom = zoom
      this.$nextTick(() => {
        cont.scrollLeft = centerX - cont.clientWidth  / 2
        cont.scrollTop  = centerY - cont.clientHeight / 2
      })
    },


    getRelativeCoords(e) {
      const cont = this.$refs.gridContainer
      const rect = cont.getBoundingClientRect()

      return {
        x: e.clientX - rect.left + cont.scrollLeft,
        y: e.clientY - rect.top  + cont.scrollTop
      }
    },


    haveConnection(con) {
      return this.connections.some(c => connectionEq(con, c))
    },


    onKeyDown(e) {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.activeConnection) {
          e.preventDefault()
          this.$emit('cmd', 'del-con', this.activeConnection)
          this.$emit('msg', 'Connection deleted')
          this.activeConnection = null
          return
        }

        const notInInput = document.activeElement.tagName !== 'INPUT'

        if (this.selection.length && notInInput) {
          e.preventDefault()

          for (const id of this.selection)
            this.$emit('cmd', 'del-comp', id)

          this.selection = []
          this.$emit('msg', 'Deleted selected components')
        }
      }
    },


    onWheel(e) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const delta      = 0 < e.deltaY ? 0.9 : 1.1
        const newZoom    = Math.max(0.25, Math.min(4, this.zoom * delta))

        const con        = this.$refs.gridContainer
        const rect       = con.getBoundingClientRect()
        const mouseX     = e.clientX - rect.left
        const mouseY     = e.clientY - rect.top

        const scrollX    = con.scrollLeft
        const scrollY    = con.scrollTop

        const zoomPointX = (scrollX + mouseX) / this.zoom
        const zoomPointY = (scrollY + mouseY) / this.zoom

        this.zoom        = newZoom

        con.scrollLeft = zoomPointX * this.zoom - mouseX
        con.scrollTop  = zoomPointY * this.zoom - mouseY
      }
    },


    startComponentDrag(compType) {
      let comp = structuredClone(toRaw(compType))

      let id
      for (let i = 0; i < 1000; i++) {
        id = `${compType.type}-${i}`
        if (!this.components[id]) break
      }

      if (this.components[id]) id = `${compType.type}-${Date.now()}`

      comp.id = id
      this.dragging = comp
    },


    onComponentMouseDown(id, e) {
      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation()
        const index = this.selection.indexOf(id)

        if (index >= 0) this.selection.splice(index, 1)
        else this.selection.push(id)

      } else if (!this.selection.includes(id))
        this.selection = [id]
    },


    onConnectionMouseEnter(con) {this.activeConnection = con},
    onConnectionMouseLeave()    {this.activeConnection = null},


    onCanvasMouseDown(e) {
      if (e.shiftKey) {
        const cont = this.$refs.gridContainer
        this.panning = {
          x: e.clientX + cont.scrollLeft,
          y: e.clientY + cont.scrollTop
        }
        e.preventDefault()

      } else if (!this.dragging && !this.moving && !this.connecting) {
        if (!e.ctrlKey && !e.metaKey) this.selection = []
        const {x, y} = this.getRelativeCoords(e)
        this.selecting = {start: {x, y}, box: {x, y, width: 0, height: 0}}
      }
    },


    onCanvasMouseMove(e) {
      if (e.buttons != 1) return this.onCanvasMouseUp()

      if (this.panning) {
        const cont      = this.$refs.gridContainer
        cont.scrollLeft = this.panning.x - e.clientX
        cont.scrollTop  = this.panning.y - e.clientY

      } else if (this.selecting) {
        let {x, y} = this.getRelativeCoords(e)

        const start = this.selecting.start
        const minX  = Math.min(start.x, x)
        const minY  = Math.min(start.y, y)
        const maxX  = Math.max(start.x, x)
        const maxY  = Math.max(start.y, y)

        this.selecting.box =
          {x: minX, y: minY, width: maxX - minX, height: maxY - minY}

        this.updateSelectionFromBox()

      } else if (this.moving) {
        const {x: sx, y: sy} = this.moving.start
        const dx = (e.clientX - sx) / this.scaledGridSize
        const dy = (e.clientY - sy) / this.scaledGridSize

        for (const [id, pos] of Object.entries(this.moving.comps)) {
          const comp = this.components[id]
          comp.x = Math.round(pos.startX + dx)
          comp.y = Math.round(pos.startY + dy)
        }

      } else if (this.connecting) {
        const a = this.connecting.start
        const b = this.getRelativeCoords(e)

        const start = this.connecting.out ? a : b
        const end   = this.connecting.out ? b : a

        this.connecting.path = this.createPath(start, end)
      }
    },


    onCanvasMouseUp(e) {
      if (this.panning) this.panning = null

      else if (this.selecting) {
        this.updateSelectionFromBox()
        this.selecting = null

      } else if (this.moving) {
        for (const [id, pos] of Object.entries(this.moving.comps)) {
          const comp = this.components[id]
          pos.endX = comp.x
          pos.endY = comp.y
        }

        this.$emit('cmd', 'mov-comps', this.moving.comps)
        this.moving = null
      }

      this.connecting = this.dragging = null
    },


    onDragOver(e) {
      e.preventDefault()

      if (!this.dragging) {
        const compType = this.pendingComp
        this.pendingComp = null
        if (!compType) return

        let comp = structuredClone(toRaw(compType))

        let id
        for (let i = 0; i < 1000; i++) {
          id = `${compType.type}-${i}`
          if (!this.components[id]) break
        }

        if (this.components[id]) id = `${compType.type}-${Date.now()}`

        comp.id = id
        this.dragging = comp
      }

      let {x, y} = this.getRelativeCoords(e)
      this.dragging.x = Math.round(x / this.scaledGridSize)
      this.dragging.y = Math.round(y / this.scaledGridSize)
    },


    onDrop(e) {
      if (this.canPlaceComponent(this.dragging)) {
        let comp = this.dragging
        this.$emit('cmd', 'add-comp', {id: comp.id, config: comp})
        this.$emit('msg', `Added ${comp.id}`)
      }

      this.dragging = null
    },


    canPlaceComponent(comp) {
      for (const c of Object.values(this.components))
        if (this.rectanglesOverlap(comp.x, comp.y, comp.width, comp.height,
            c.x, c.y, c.width, c.height))
          return false

      return true
    },


    rectanglesOverlap(x1, y1, w1, h1, x2, y2, w2, h2) {
      return !(x1 + w1 <= x2 || x2 + w2 <= x1 || y1 + h1 <= y2 || y2 + h2 <= y1)
    },


    updateSelectionFromBox() {
      if (!this.selecting) return
      const {x, y, width, height} = this.selecting.box

      const bl = x / this.zoom
      const bt = y / this.zoom
      const br = bl + width  / this.zoom
      const bb = bt + height / this.zoom

      const selected = []
      for (const [id, comp] of Object.entries(this.components)) {
        const cl = comp.x * this.gridSize
        const ct = comp.y * this.gridSize
        const cr = cl + comp.width  * this.gridSize
        const cb = ct + comp.height * this.gridSize

        if (!(br < cl || cr < bl || bb < ct || cb < bt))
          selected.push(id)
      }

      this.selection = selected
    },


    startComponentMove(id, e) {
      if (e.ctrlKey || e.metaKey) return

      const start   = {x: e.clientX, y: e.clientY}
      let selection = [id]

      if (this.selection.indexOf(id) != -1)
        selection = selection.concat(this.selection)

      const comps = Object.fromEntries(selection.map(id => {
        const {x: startX, y: startY} = this.components[id]
        return [id, {startX, startY}]
      }))

      this.moving = {start, comps}
    },


    startPortConnection(id, port, out, e) {
      this.connecting = {id, out, port, start: this.getRelativeCoords(e)}
    },


    endPortConnection(id, port, out, e) {
      if (this.connecting && this.connecting.out != out) {
        let portA = `${this.connecting.id}.${this.connecting.port}`
        let portB = `${id}.${port}`
        const con = out ? [portB, portA] : [portA, portB]

        if (!this.haveConnection(con)) {
          // TODO check for cycles in the graph
          this.$emit('cmd', 'add-con', con)
          this.$emit('msg', 'Connection created')
          return
        }

        this.$emit('msg', 'Invalid connection')
      }

      this.connecting = null
    },


    getPortPosition(id, port, out) {
      const comp = this.components[id]
      if (!comp) return

      const ports = Object.keys((out ? comp.outputs : comp.inputs) || {})
      const index = ports.indexOf(port)
      if (index < 0) return

      const x = comp.x + (out ? comp.width : 0)
      const y = comp.y + (index + 1) / (ports.length + 1) * comp.height

      return {x: x * this.scaledGridSize, y: y * this.scaledGridSize}
    },


    getConnectionPath(conn) {
      const [srcID, srcPort, dstID, dstPort] = parseConnection(conn)
      const start = this.getPortPosition(srcID, srcPort, true)
      const end   = this.getPortPosition(dstID, dstPort, false)
      if (start && end) return this.createPath(start, end)
    },


    createPath(start, end) {
      const {x: x1, y: y1} = start
      const {x: x2, y: y2} = end
      const off = Math.abs(x2 - x1) * 0.5
      return `M ${x1} ${y1} C ${x1 + off} ${y1}, ${x2 - off} ${y2}, ${x2} ${y2}`
    },
  }
}
</script>


<template lang="pug">
.modular-grid
  .grid-controls
    ComponentPalette(:components="componentTypes",
      @start-drag="pendingComp = $event")
    button.fit-view-button(@click="fitToView") Fit to View

  .grid-container(ref="gridContainer", @wheel="onWheel")
    .grid-canvas(ref="gridCanvas", :style="canvasStyle",
      @mousedown="onCanvasMouseDown", @mousemove="onCanvasMouseMove",
      @mouseup="onCanvasMouseUp", @dragover="onDragOver", @drop="onDrop")
      svg.grid-lines(:style="canvasStyle")
        defs
          pattern(id="grid", :width="scaledGridSize", :height="scaledGridSize",
            patternUnits="userSpaceOnUse")
            path(:d="`M ${scaledGridSize} 0 L 0 0 0 ${scaledGridSize}`",
              fill="none", stroke="#333", stroke-width="0.5")
        rect(width="100%", height="100%", fill="url(#grid)")
        line(stroke="#343434", stroke-width="1" x1="50%", x2="50%",
          :y1="(height / 2 - gridSize) * zoom",
          :y2="(height / 2 + gridSize) * zoom")
        line(stroke="#343434", stroke-width="1" y1="50%", y2="50%",
          :x1="(width / 2 - gridSize) * zoom",
          :x2="(width / 2 + gridSize) * zoom")

      svg.connections-layer(:style="canvasStyle")
        defs
          marker(id="arrowhead", markerWidth="4", markerHeight="4",
            refX="0", refY="2", orient="auto")
            polygon(points="0 0, 4 2, 0 4", fill="rgba(74, 158, 255, 0.8)")

        path(v-for="con in connections", :key="con.id",
          :d="getConnectionPath(con)", stroke="rgba(74, 158, 255, 0.3)",
          stroke-width="2", fill="none", marker-end="url(#arrowhead)",
          @mouseenter="onConnectionMouseEnter(con)",
          @mouseleave="onConnectionMouseLeave(con)")

        path(v-if="this.connecting", :d="connecting.path",
          stroke="rgba(74, 158, 255, 0.6)", stroke-width="2",
          stroke-dasharray="5,5", fill="none", marker-end="url(#arrowhead)")

      .selection-box(v-if="selecting", :style="selectBoxStyle")

      GridComponent(v-for="(comp, id) in components", :id="id",
        :comp="comp", :gridSize="scaledGridSize", :zoom="zoom",
        :isSelected="selection.includes(id)",
        @mousedown.stop="onComponentMouseDown(id, $event)",
        @start-move="startComponentMove", @start-port="startPortConnection",
        @end-port="endPortConnection")

      GridComponent.component-preview(
        v-if="dragging", :id="dragging.id", :comp="dragging",
        :gridSize="scaledGridSize", :zoom="zoom")
</template>


<style lang="stylus">
.modular-grid
  flex 1
  display flex
  flex-direction column
  overflow hidden

  .grid-controls
    display flex
    align-items stretch
    background #252525
    border-bottom 1px solid #3a3a3a

    .fit-view-button
      padding 12px 20px
      background #2a2a2a
      border none
      border-left 1px solid #3a3a3a
      color #e0e0e0
      cursor pointer
      font-size 12px
      transition background 0.2s
      white-space nowrap

      &:hover
        background #3a3a3a

  .grid-container
    flex 1
    overflow auto
    background #0e0e0e
    position relative

    scrollbar-width none
    -ms-overflow-style none

    &::-webkit-scrollbar
      display none

    .grid-canvas
      position relative
      cursor crosshair
      user-select none
      -webkit-user-select none
      -moz-user-select none
      -ms-user-select none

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

        path
          pointer-events stroke
          cursor pointer

          &:hover
            stroke #5aafff
            stroke-width 3

      .selection-box
        position absolute
        border 2px solid #4a9eff
        background rgba(74, 158, 255, 0.1)
        pointer-events none
        z-index 100

      .grid-component
        &.selected
          z-index 90
</style>
