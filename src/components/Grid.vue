<script>
import {toRaw}           from 'vue'
import ComponentPalette  from './ComponentPalette.vue'
import GridComponent     from './GridComponent.vue'
import GridMinimap       from './GridMinimap.vue'
import Connection        from '../engine/Connection.js'


export default {
  name: 'Grid',


  components: {ComponentPalette, GridComponent, GridMinimap},


  props: {
    gridSize:       {type: Number, default: 90},
    graph:          {type: Object, default: () => {}},
    componentTypes: {type: Array,  default: () => []},
  },


  data() {
    return {
      width:      96 * this.gridSize,
      height:     64 * this.gridSize,
      zoom:       1,
      panX:       0,
      panY:       0,
      dragging:   null,
      moving:     null,
      connecting: null,
      selection:  new Set,
      selecting:  null,
      resizing:   null,
      panning:    null,
      snapPort:   null,
      activePort: null,
    }
  },

  computed: {
    scaledGridSize() {return this.gridSize * this.zoom},
    components()     {return this.graph.components || []},


    connections() {
      if (!this.graph?.connections) return []

      let id = 0

      return this.graph.connections.map(con => {
        const start = this.getPortPosition(con.srcID, con.srcPort, true)
        const end   = this.getPortPosition(con.dstID, con.dstPort, false)
        const path  = (start && end) ? this.createPath(start, end) : ''
        return {...con, start, end, path, id: `con-${id++}`}
      })
    },


    canvasStyle() {
      return {
        transformOrigin: '0 0',
        transform:
          `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`,
        width:  `${this.width}px`,
        height: `${this.height}px`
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
    this.snap()
    document.addEventListener('keydown', this.onKeyDown)
  },


  beforeUnmount() {
    document.removeEventListener('keydown', this.onKeyDown)
  },


  methods: {
    snap() {
      const cont = this.$refs.gridContainer
      if (!cont) return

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
        zoom         = Math.min(xZoom, yZoom) * 0.95

        // Center
        centerX = (minX + maxX) / 2 * this.gridSize
        centerY = (minY + maxY) / 2 * this.gridSize
      }

      this.zoom  = Math.min(1, zoom)
      this.panX  = cont.clientWidth  / 2 - centerX * this.zoom
      this.panY  = cont.clientHeight / 2 - centerY * this.zoom
      this.constrainPan()
    },


    getRelativeCoords(e) {
      const cont = this.$refs.gridContainer
      const rect = cont.getBoundingClientRect()

      const screenX = e.clientX - rect.left
      const screenY = e.clientY - rect.top

      return {
        x: (screenX - this.panX) / this.zoom,
        y: (screenY - this.panY) / this.zoom
      }
    },


    haveConnection(con) {
      return this.graph.connections.some(c => Connection.equals(con, c))
    },


    getInputConnections(id, port) {
      return this.graph.connections.filter(c => {
        return id == c.dstID && port == c.dstPort
      })
    },


    inputPortInUse(id, port) {return this.getInputConnections(id, port).length},


    portCanSnap(targetPort) {
      if (!targetPort) return false

      if (this.connecting) {
        // TODO check for cycles in the graph

        if (this.connecting.id  == targetPort.id)  return false
        if (this.connecting.out == targetPort.out) return false

        const {id, port} = targetPort.id
        if (!targetPort.out && this.inputPortInUse(id, port)) return false
      }

      return true
    },


    onKeyDown(e) {
      if (e.key == 'Delete' || e.key == 'Backspace') {
        const notInInput = document.activeElement.tagName !== 'INPUT'

        if (this.selection.size && notInInput) {
          e.preventDefault()

          for (const id of this.selection)
            this.command('del-comp', id)

          this.selection.clear()
          this.message('Deleted selected components')
        }
      }
    },


    onWheel(e) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()

        const cont     = this.$refs.gridContainer
        const vpW      = cont.clientWidth
        const vpH      = cont.clientHeight
        const minZoom  = Math.max(vpW / this.width, vpH / this.height)
        const delta    = 0 < e.deltaY ? 0.9 : 1.1
        const newZoom  = Math.max(minZoom, Math.min(4, this.zoom * delta))

        const rect     = cont.getBoundingClientRect()
        const vpCtrX   = e.clientX - rect.left
        const vpCtrY   = e.clientY - rect.top

        const worldX   = (vpCtrX - this.panX) / this.zoom
        const worldY   = (vpCtrY - this.panY) / this.zoom

        this.zoom      = newZoom
        this.panX      = vpCtrX - worldX * newZoom
        this.panY      = vpCtrY - worldY * newZoom

        this.constrainPan()
      }
    },


    constrainPan() {
      const cont    = this.$refs.gridContainer
      if (!cont) return

      const vpW     = cont.clientWidth
      const vpH     = cont.clientHeight
      const scaledW = this.width  * this.zoom
      const scaledH = this.height * this.zoom
      const minPanX = vpW - scaledW
      const minPanY = vpH - scaledH

      if (scaledW < vpW) this.panX = (vpW - scaledW) / 2
      else this.panX = Math.max(minPanX, Math.min(0, this.panX))

      if (scaledH < vpH) this.panY = (vpH - scaledH) / 2
      else this.panY = Math.max(minPanY, Math.min(0, this.panY))
    },


    startComponentResize(id, e) {
      const comp  = this.components[id]
      const start = {x: e.clientX, y: e.clientY, w: comp.width, h: comp.height}
      this.resizing = {id, start}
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
      if (e.buttons != 1) return

      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation()
        if (this.selection.has(id)) this.selection.delete(id)
        else this.selection.add(id)

      } else if (this.snapPort) this.startPortAction()
      else {
        this.setActivePort(null)
        this.selection  = new Set([id])
        this.startComponentMove(id, e)
      }
    },


    onCanvasMouseDown(e) {
      if (e.buttons != 1) return

      if (e.shiftKey) {
        this.panning = {x: e.clientX, y: e.clientY}
        e.preventDefault()

      } else if (!this.dragging && !this.moving && !this.connecting) {
        if (!e.ctrlKey && !e.metaKey) this.selection.clear()
        this.setActivePort(null)

        if (this.snapPort) this.startPortAction()
        else {
          const pos = this.getRelativeCoords(e)
          const box = {x: pos.x, y: pos.y, width: 0, height: 0}
          const selection = new Set([...this.selection])
          this.selecting = {start: pos, box, selection}
        }
      }
    },


    onCanvasMouseMove(e) {
      let pos = this.getRelativeCoords(e)

      // Try to snap to nearby port
      if (!this.panning && !this.selecting && !this.moving && !this.resizing) {
        this.setSnapPort(this.findNearByPort(pos.x, pos.y))
        if (!this.portCanSnap(this.snapPort)) this.setSnapPort(null)

      } else this.setSnapPort(null)

      if (e.buttons != 1) return this.onCanvasMouseUp()

      if (this.resizing) {
        const {x, y, w, h} = this.resizing.start
        const newW = Math.round((e.clientX - x) / this.scaledGridSize + w)
        const newH = Math.round((e.clientY - y) / this.scaledGridSize + h)

        const comp   = this.components[this.resizing.id]
        const wDims  = comp.dims.width
        const hDims  = comp.dims.height
        const bounds = {
          x:      comp.x,
          y:      comp.y,
          width:  Math.max(wDims.min, Math.min(wDims.max, newW)),
          height: Math.max(hDims.min, Math.min(hDims.max, newH)),
        }

        if (this.canPlaceComponent(bounds, this.resizing.id)) {
          comp.width  = bounds.width
          comp.height = bounds.height
        }

      } if (this.panning) {
        const dx   = e.clientX - this.panning.x
        const dy   = e.clientY - this.panning.y
        this.panX += dx
        this.panY += dy
        this.panning.x = e.clientX
        this.panning.y = e.clientY
        this.constrainPan()

      } else if (this.selecting) {
        const start = this.selecting.start
        const minX  = Math.min(start.x, pos.x)
        const minY  = Math.min(start.y, pos.y)
        const maxX  = Math.max(start.x, pos.x)
        const maxY  = Math.max(start.y, pos.y)

        this.selecting.box = {
          x:      minX,
          y:      minY,
          width:  maxX - minX,
          height: maxY - minY
        }

        // Update selection from box bounds
        const selection = new Set([...this.selecting.selection])

        for (const [id, comp] of Object.entries(this.components)) {
          const cl = comp.x * this.gridSize
          const ct = comp.y * this.gridSize
          const cr = cl + comp.width  * this.gridSize
          const cb = ct + comp.height * this.gridSize

          if (!(maxX < cl || cr < minX || maxY < ct || cb < minY))
            selection.add(id)
        }

        this.selection = selection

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
        let out = this.connecting.out

        // If we've moved far enough away, delete the old connection
        const {oldCon, oldDeleted} = this.connecting
        if (oldCon && !oldDeleted &&
          (this.snapPort?.dstPort != oldCon.dstPort ||
           this.snapPort?.dstID   != oldCon.dstID)) {
          this.connecting.oldDeleted = true
          this.command('del-con', oldCon)
        }

        if (this.snapPort && this.snapPort.out != out)
          pos = this.snapPort.pos

        const a     = this.connecting.pos
        const b     = pos
        const start = out ? a : b
        const end   = out ? b : a

        this.connecting.path = this.createPath(start, end)
      }
    },


    onCanvasMouseUp(e) {
      if (this.resizing) {
        const id   = this.resizing.id
        const comp = this.components[id]
        const dw   = comp.width  - this.resizing.start.w
        const dh   = comp.height - this.resizing.start.h

        if (dh || dw) {
          const data = {
            id,
            width:     comp.width,
            height:    comp.height,
            oldWidth:  this.resizing.start.w,
            oldHeight: this.resizing.start.h,
          }
          this.command('rsz-comp', data)
        }

        this.resizing = null

      } else if (this.panning) this.panning = null
      else if (this.selecting) this.selecting = null

      else if (this.moving) {
        let moved  = false
        let failed = false

        for (const [id, pos] of Object.entries(this.moving.comps)) {
          const comp = this.components[id]
          pos.endX = comp.x
          pos.endY = comp.y
          if (pos.startX != pos.endX || pos.startY != pos.endY) moved = true

          if (!this.canPlaceComponent(comp, id)) {
            failed = true
            break
          }
        }

        if (failed)
          for (const [id, pos] of Object.entries(this.moving.comps)) {
            const comp = this.components[id]
            comp.x = pos.startX
            comp.y = pos.startY
          }

        else if (moved) this.command('mov-comps', this.moving.comps)
        this.moving = null

      } else if (this.connecting) {
        this.endPortAction()
        this.connecting = null
      }

      this.dragging = null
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
      this.dragging.x = Math.round(x / this.gridSize - this.dragging.width  / 2)
      this.dragging.y = Math.round(y / this.gridSize - this.dragging.height / 2)
    },


    onDrop(e) {
      if (this.canPlaceComponent(this.dragging)) {
        let comp = this.dragging
        this.command('add-comp', {id: comp.id, config: comp})
        this.message(`Added ${comp.id}`)
      }

      this.dragging = null
    },


    canPlaceComponent(bb, id) {
      for (const [cID, c] of Object.entries(this.components)) {
        if (id == cID) continue
        if (this.rectanglesOverlap(bb.x, bb.y, bb.width, bb.height,
            c.x, c.y, c.width, c.height))
          return false
      }

      return true
    },


    rectanglesOverlap(x1, y1, w1, h1, x2, y2, w2, h2) {
      return !(x1 + w1 <= x2 || x2 + w2 <= x1 || y1 + h1 <= y2 || y2 + h2 <= y1)
    },


    startComponentMove(id, e) {
      if (e.ctrlKey || e.metaKey || this.snapPort) return

      const start = {x: e.clientX, y: e.clientY}

      this.selection.add(id)

      const comps = Object.fromEntries(Array.from(this.selection, id => {
        const {x: startX, y: startY} = this.components[id]
        return [id, {startX, startY}]
      }))

      this.moving = {start, comps}
    },



    setPortActive(_port, active) {
    },


    setSnapPort(port) {
      if (this.portsEqual(this.snapPort, port)) return
      if (this.snapPort) this.setPortActive(this.snapPort, false)
      this.snapPort = port
      if (port) this.setPortActive(port, true)
    },


    setActivePort(port) {
      if (this.portsEqual(this.activePort, port)) return
      if (this.activePort) this.setPortActive(this.activePort, false)
      this.activePort = port
      if (port) this.setPortActive(port, true)
    },


    startPortAction() {
      const {id, port, out} = this.snapPort
      this.setActivePort(null)

      if (!out) {
        // Remove connection
        const cons = this.getInputConnections(id, port)
        if (cons.length) {
          const {srcID, srcPort} = cons[0]
          const pos = this.getPortPosition(srcID, srcPort, true)
          this.connecting =
            {id: srcID, port: srcPort, out: true, pos, oldCon: cons[0]}

        } else this.setActivePort(this.snapPort)
      } else this.connecting = this.snapPort
    },


    endPortAction() {
      if (!this.snapPort) return
      const {id: dstID, port: dstPort, out} = this.snapPort
      const {id: srcID, port: srcPort}      = this.connecting

      const con = Connection.create(srcID, srcPort, dstID, dstPort)
      if (out) Connection.flip(con)

      if (this.connecting.oldCon &&
        Connection.equals(con, this.connecting.oldCon)) {

        if (this.connecting.oldDeleted) this.$emit('action', 'undo')
        else this.setActivePort(this.snapPort)

      } else {
        if (srcID == dstID) {
          if (srcPort == dstPort) this.setActivePort(this.snapPort)
          return // Cannot connect on same component
        }

        this.command('add-con', con)
        this.message('Connection created')
      }
    },


    getCompPortPosition(comp, index, isOut) {
      const x = (comp.x + (isOut ? comp.width : 0)) * this.gridSize
      return {
        x: x + (isOut ? -4 : 4),
        y: comp.y * this.gridSize + (1 + index) * 16 + 4
      }
    },


    getPortPosition(id, port, isOut) {
      const comp = this.components[id]
      if (!comp) return console.log('Component not found', id, port, isOut)

      const ports = Object.keys((isOut ? comp.outputs : comp.inputs) || {})
      const index = ports.indexOf(port)

      if (0 <= index) return this.getCompPortPosition(comp, index, isOut)
      else console.log(`${isOut ? 'Out' : 'In'} port ${id}.${port} not found`)
    },


    findNearByPort(x, y, minDist = 20) {
      let nearestPort
      let nearestDist = minDist

      for (const [id, comp] of Object.entries(this.components)) {
        for (let out = 0; out < 2; out++) {
          const ports = Object.keys(comp[out ? 'outputs' : 'inputs'])
          if (!ports) continue

          for (let i = 0; i < ports.length; i++) {
            const port = ports[i]
            const pos  = this.getCompPortPosition(comp, i, out)

            const dx = pos.x - x
            const dy = pos.y - y
            if (minDist < Math.abs(dx) || minDist < Math.abs(dy)) continue

            const dist = Math.sqrt(dx * dx + dy * dy)
            if (dist < nearestDist) {
              nearestPort = {id, port, out, pos}
              nearestDist = dist
            }
          }
        }
      }

      return nearestPort
    },


    portsEqual(a, b) {
      return a?.id == b?.id && a?.port == b?.port && a?.out == b?.out
    },


    isPortActive(port) {
      return this.portsEqual(port, this.snapPort) ||
        this.portsEqual(port, this.activePort)
    },


    getConnectionPath(con) {
      const start = this.getPortPosition(con.srcID, con.srcPort, true)
      const end   = this.getPortPosition(con.dstID, con.dstPort, false)
      if (start && end) return this.createPath(start, end)
    },


    createPath(start, end) {
      const {x: x1, y: y1} = start
      const {x: x2, y: y2} = end
      const off = Math.abs(x2 - x1) * 0.4 + 12
      return `M ${x1} ${y1} C ${x1 + off} ${y1}, ${x2 - off} ${y2}, ${x2} ${y2}`
    },


    command(cmd, data) {this.$emit('cmd', cmd, data)},
    message(msg)       {this.$emit('msg', msg)},


    onMinimapNavigate({worldX, worldY}) {
      const cont = this.$refs.gridContainer
      this.panX  = cont.clientWidth  / 2 - worldX * this.zoom
      this.panY  = cont.clientHeight / 2 - worldY * this.zoom
      this.constrainPan()
    },
  }
}
</script>


<template lang="pug">
.modular-grid
  ComponentPalette(:components="componentTypes",
    @start-drag="pendingComp = $event")

  GridMinimap(:width="width", :height="height", :gridSize="gridSize",
    :components="components", :panX="panX", :panY="panY", :zoom="zoom",
    :containerRef="$refs.gridContainer", @navigate="onMinimapNavigate")

  .grid-container(ref="gridContainer", @wheel="onWheel")
    .grid-canvas(ref="gridCanvas", :style="canvasStyle",
      @mousedown="onCanvasMouseDown", @mousemove="onCanvasMouseMove",
      @mouseup="onCanvasMouseUp", @dragover="onDragOver", @drop="onDrop")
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
        :class="{connecting: connecting}")
        defs
          marker(id="start", markerWidth="4", markerHeight="4",
            refX="4", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1", fill="#4a9Eff")

          marker(id="arrowhead", markerWidth="4", markerHeight="4",
            refX="1", refY="2", orient="auto")
            polygon(points="0 0, 4 2, 0 4", fill="#4a9Eff")

        template(v-for="con in connections", :key="con.id")
          defs
            //- Shared gradient definition for the fade circles
            radialGradient(:id="'grad-' + con.id" cx="50%" cy="50%" r="50%")
              stop(offset="0%" stop-color="white" stop-opacity="1")
              stop(offset="100%" stop-color="white" stop-opacity="0")

            //- The Mask using absolute coordinates
            mask(:id="'mask-' + con.id" maskUnits="userSpaceOnUse")
              //- Base opacity for the middle (e.g., #333 = ~20% visible)
              rect(x="-5000" y="-5000" width="10000" height="10000" fill="#333")

              //- Reveal start and end with absolute circles
              circle(:cx="con.start.x" :cy="con.start.y" r="40"
                :fill="`url(#grad-${con.id})`")
              circle(:cx="con.end.x" :cy="con.end.y" r="40"
                :fill="`url(#grad-${con.id})`")

          path(:d="con.path", stroke="#4a9Eff",
            stroke-width="2", fill="none", :mask="`url(#mask-${con.id})`",
            marker-start="url(#start)", marker-end="url(#arrowhead)")

        path(v-if="this.connecting", :d="connecting.path",
          stroke="rgba(74, 158, 255, 0.6)", stroke-width="2",
          stroke-dasharray="5,5", fill="none", marker-end="url(#arrowhead)")

      .selection-box(v-if="selecting", :style="selectBoxStyle")

      GridComponent(v-for="(comp, id) in components", :id="id", :comp="comp",
        :gridSize="gridSize", :isSelected="selection.has(id)",
        @mousedown.stop="onComponentMouseDown(id, $event)",
        @start-resize="startComponentResize", @cmd="command")

      GridComponent.component-preview(
        v-if="dragging", :id="dragging.id", :comp="dragging",
        :gridSize="gridSize")
</template>


<style lang="stylus">
.modular-grid
  flex 1
  display flex
  flex-direction column
  overflow hidden

  .component-palette
    border-bottom 1px solid #3a3a3a

  .grid-container
    flex 1
    overflow hidden
    background #0e0e0e
    position relative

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

        &.connecting path
          pointer-events none

      .selection-box
        position absolute
        border 2px solid #4a9eff
        background rgba(74, 158, 255, 0.1)
        pointer-events none
        z-index 100
</style>
