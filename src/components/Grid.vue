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
    gridSize:       {type: Number, default: 85},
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
      activePtrs: new Map,
      ptrDist:    0,
    }
  },

  computed: {
    scaledGridSize() {return this.gridSize * this.zoom},
    components()     {return this.graph.components || {}},


    connections() {
      let connections = this.graph?.connections ?? []
      connections = connections.concat(this.dragging?.connections ?? [])

      let id = 0

      return connections.map(con => {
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


    getBounds() {return this.$refs.gridContainer.getBoundingClientRect()},


    mapScreenCoords(p) {
      const bb = this.getBounds()
      return {
        x: (p.x - this.panX - bb.left) / this.zoom,
        y: (p.y - this.panY - bb.top)  / this.zoom
      }
    },


    getRelativeCoords(e) {
      return this.mapScreenCoords({x: e.clientX, y: e.clientY})
    },


    isInside(e) {
      const bb = this.getBounds()
      const {clientX: x, clientY: y} = e
      return bb.left <= x && x <= bb.right && bb.top <= y && y <= bb.bottom
    },


    nearest(e) {
      const bb = this.getBounds()
      return {
        x: Math.max(bb.left, Math.min(bb.right,  e.clientX)),
        y: Math.max(bb.top,  Math.min(bb.bottom, e.clientY)),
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


    portCanSnap(targetPort) {
      if (!targetPort) return false

      if (this.connecting && this.connecting.out == targetPort.out)
        return false

      return true
    },


    onKeyDown(e) {
      if (e.key == 'Delete' || e.key == 'Backspace') {
        const notInInput = document.activeElement.tagName !== 'INPUT'

        if (this.selection.size && notInInput) {
          e.preventDefault()

          if (1 < this.selection.size)
            this.command('begin-block', 'delete components')

          for (const id of this.selection)
            this.command('del-comp', id)

          if (1 < this.selection.size) this.command('end-block')

          this.selection.clear()
          this.message('Deleted selected components')
        }
      }
    },


    onWheel(e) {
      if (e.ctrlKey || e.metaKey) {
        const ratio  = 0 < e.deltaY ? 0.9 : 1.1
        const center = {x: e.clientX, y: e.clientY}
        this.updateZoom(ratio, center)
      }
    },


    updateZoom(ratio, center) {
      const p       = this.mapScreenCoords(center)
      const cont    = this.$refs.gridContainer
      const vpW     = cont.clientWidth
      const vpH     = cont.clientHeight
      const minZoom = Math.max(vpW / this.width, vpH / this.height)
      const newZoom = Math.max(minZoom, Math.min(4, this.zoom * ratio))
      const bb      = this.getBounds()
      this.zoom     = newZoom
      this.panX     = center.x - bb.left - p.x * newZoom
      this.panY     = center.y - bb.top  - p.y * newZoom

      this.constrainPan()
    },


    constrainPan() {
      const cont = this.$refs.gridContainer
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


    startComponentResize(e, id) {
      this.$refs.gridCanvas.setPointerCapture(e.pointerId)
      const comp  = this.components[id]
      const start = {x: e.clientX, y: e.clientY, w: comp.width, h: comp.height}
      this.resizing = {id, start}
    },


    onComponentPointerDown(id, e) {
      if (e.buttons != 1) return

      this.$refs.gridCanvas.setPointerCapture(e.pointerId)

      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation()
        this.selection.add(id)
        this.dragging = this.copyComponents(e, this.selection)

      } else if (e.shiftKey) {
        e.stopPropagation()
        if (this.selection.has(id)) this.selection.delete(id)
        else {
          this.selection.add(id)
          this.startComponentMove(id, e)
        }
      } else if (this.snapPort) this.startPortAction()
      else this.startComponentMove(id, e)
    },


    onPointerDown(e) {
      if (e.buttons != 1) return

      this.$refs.gridCanvas.setPointerCapture(e.pointerId)
      this.activePtrs.set(e.pointerId, e)

      if (!this.dragging && !this.moving && !this.connecting) {
        if (e.shiftKey) {
          this.panning = {x: e.clientX, y: e.clientY}
          return e.preventDefault()
        }

        if (!e.ctrlKey && !e.metaKey) this.selection.clear()

        if (this.snapPort) this.startPortAction()
        else {
          const pos = this.getRelativeCoords(e)
          const box = {x: pos.x, y: pos.y, width: 0, height: 0}
          const selection = new Set([...this.selection])
          this.selecting = {start: pos, box, selection}
        }
      }
    },


    onPointerMove(e) {
      if (this.activePtrs.has(e.pointerId)) this.activePtrs.set(e.pointerId, e)

      // Handle pinch zoom
      if (this.activePtrs.size === 2) {
        const [p1, p2] = Array.from(this.activePtrs.values())
        const dist =
          Math.hypot(p1.clientX - p2.clientX, p1.clientY - p2.clientY)

        if (0 < this.ptrDist) {
          const ratio  = dist / this.ptrDist
          const center = {
            x: (p1.clientX + p2.clientX) / 2,
            y: (p1.clientY + p2.clientY) / 2,
          }

          this.updateZoom(ratio, center)
        }

        this.ptrDist = dist
      }

      let pos = this.getRelativeCoords(e)

      // Try to snap to nearby port
      if (!this.panning && !this.selecting && !this.moving && !this.resizing) {
        this.setSnapPort(this.findNearByPort(pos.x, pos.y))
        if (!this.portCanSnap(this.snapPort)) this.setSnapPort(null)

      } else this.setSnapPort(null)

      if (this.resizing) {
        const {x, y, w, h} = this.resizing.start
        const newW = Math.round((e.clientX - x) / this.scaledGridSize + w)
        const newH = Math.round((e.clientY - y) / this.scaledGridSize + h)

        const comp   = this.components[this.resizing.id]
        const resize = comp.resize
        const bounds = {
          x:      comp.x,
          y:      comp.y,
          width:  Math.max(resize.minX, Math.min(resize.maxX, newW)),
          height: Math.max(resize.minY, Math.min(resize.maxY, newH)),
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
        const {x: mX, y: mY} = this.nearest(e)
        const {x: sX, y: sY} = this.moving.start
        const dX = (mX - sX) / this.scaledGridSize
        const dY = (mY - sY) / this.scaledGridSize

        for (const [id, pos] of Object.entries(this.moving.comps)) {
          const comp = this.components[id]
          comp.x = Math.round(pos.startX + dX)
          comp.y = Math.round(pos.startY + dY)
        }

      } else if (this.connecting) {
        pos = this.mapScreenCoords(this.nearest(e))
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

      } else if (this.dragging) this.updateDrag(e)
    },


    onPointerUp(e) {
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

      } else if (this.dragging) {
        this.placeComponents(this.dragging)
        this.dragging = null
      }
    },


    onPointerCancel(e) {this.onPointerUp(e)},


    onDragOver(e) {
      e.preventDefault()

      if (!this.dragging) {
        const tmpl = this.pendingComp
        this.pendingComp = null
        if (!tmpl) return
        const comp = this.createComponent(tmpl)
        comp._xOff = Math.round(-comp.width  / 2)
        comp._yOff = Math.round(-comp.height / 2)
        this.dragging = {components: {[comp.id]: comp}}
      }

      this.updateDrag(e)
    },


    onDrop(e) {
      if (!this.dragging) return
      this.placeComponents(this.dragging)
      this.dragging = null
     },


    onDragEnd() {this.dragging = null},


    selectAll() {this.selection = new Set(Object.keys(this.components))},


    newCompID(type) {
      for (let i = 0; i < 1000; i++) {
        const id = `${type}-${i}`
        if (!this.components[id]) return id
      }

      return `${type}-${Date.now()}`
    },


    copyComponents(e, ids) {
      let {x, y} = this.getRelativeCoords(e)
      x = Math.round(x / this.gridSize)
      y = Math.round(y / this.gridSize)
      const components  = {}
      const connections = []

      // Components
      const idMap = new Map
      for (const id of ids) {
        const comp = this.createComponent(this.components[id])
        comp._xOff = comp.x - x
        comp._yOff = comp.y - y
        components[comp.id] = comp
        idMap.set(id, comp.id)
      }

      this.graph.connections.map(con => {
        if (ids.has(con.srcID) && ids.has(con.dstID)) {
          const newCon = structuredClone(toRaw(con))
          newCon.srcID = idMap.get(con.srcID)
          newCon.dstID = idMap.get(con.dstID)
          connections.push(newCon)
        }
      })

      return {components, connections}
    },


    updateDrag(e) {
      let {x, y} = this.getRelativeCoords(e)

      x = Math.round(x / this.gridSize)
      y = Math.round(y / this.gridSize)

      for (let comp of Object.values(this.dragging.components)) {
        comp.x = x + comp._xOff
        comp.y = y + comp._yOff
      }
    },


    createComponent(tmpl) {
      let comp = structuredClone(toRaw(tmpl))
      comp.id = this.newCompID(tmpl.type)
      return comp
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


    placeComponents(graph) {
      const comps = Object.values(graph.components)
      if (!comps.length) return

      for (let comp of comps)
        if (!this.canPlaceComponent(comp))
          return this.message('Cannot place component')

      this.command('begin-block', 'copy components')

      // Components
      for (const comp of comps) {
        delete comp._xOff
        delete comp._yOff
        this.command('add-comp', {id: comp.id, config: comp})
      }

      // Connections
      for (let con of (graph.connections ?? []))
        this.command('add-con', con)

      this.command('end-block')

      this.message('Added components')
    },


    rectanglesOverlap(x1, y1, w1, h1, x2, y2, w2, h2) {
      return !(x1 + w1 <= x2 || x2 + w2 <= x1 || y1 + h1 <= y2 || y2 + h2 <= y1)
    },


    startComponentMove(id, e) {
      const start = {x: e.clientX, y: e.clientY}

      if (!this.selection.has(id) || this.selection.size == 1)
        this.selection.clear()

      this.selection.add(id)

      const comps = Object.fromEntries(Array.from(this.selection, id => {
        const {x: startX, y: startY} = this.components[id]
        return [id, {startX, startY}]
      }))

      this.moving = {start, comps}
    },


    setSnapPort(port) {this.snapPort = port},


    startPortAction() {
      const {id, port, out} = this.snapPort

      if (!out) {
        // Remove connection
        const cons = this.getInputConnections(id, port)
        if (cons.length) {
          const {srcID, srcPort} = cons[0]
          const pos = this.getPortPosition(srcID, srcPort, true)
          this.connecting =
            {id: srcID, port: srcPort, out: true, pos, oldCon: cons[0]}
        }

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

      } else {
        // Replace connection
        const cons = this.getInputConnections(dstID, dstPort)
        if (cons.length) this.command('begin-block', 'replace connection')
        for (let con of cons) this.command('del-con', con)

        this.command('add-con', con)
        if (cons.length) this.command('end-block')
        this.message('Connection created')
      }
    },


    getCompPortPosition(comp, index, isOut) {
      const x = (comp.x + (isOut ? comp.width : 0)) * this.gridSize
      return {
        x: x + (isOut ? -4 : 4),
        y: comp.y * this.gridSize + (1 + index) * 16 + 5.5
      }
    },


    getPortPosition(id, port, isOut) {
      let comp = this.components[id]
      if (!comp && this.dragging) comp = this.dragging.components[id]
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


    isPortActive(port) {return this.portsEqual(port, this.snapPort)},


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
.modular-grid(@contextmenu.prevent="")
  ComponentPalette(:components="componentTypes",
    @startDrag="pendingComp = $event", @endDrag="onDragEnd")

  GridMinimap(:width="width", :height="height", :gridSize="gridSize",
    :components="components", :panX="panX", :panY="panY", :zoom="zoom",
    :containerRef="$refs.gridContainer", @navigate="onMinimapNavigate",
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
        :class="{connecting: connecting}")
        defs
          marker(id="start", markerWidth="4", markerHeight="4",
            refX="4", refY="2", orient="auto")
            circle(cx="2", cy="2", r="1", fill="#4a9Eff")
            line(x1="2", y1="2", x2="4", y2="2", stroke-width="1",
              stroke="#4a9Eff")

          marker(id="arrowhead", markerWidth="4", markerHeight="4",
            refX="2", refY="2", orient="auto")
            polygon(points="0 0, 4 2, 0 4", fill="#4a9Eff")

        template(v-for="con in connections", :key="con.id")
          defs
            //- Shared gradient definition for the fade circles
            radialGradient(:id="'grad-' + con.id" cx="50%" cy="50%" r="50%")
              stop(offset="0%" stop-color="#eee" stop-opacity="1")
              stop(offset="100%" stop-color="#eee" stop-opacity="0")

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
        :gridSize="gridSize", :getRelativeCoords="getRelativeCoords",
        :isSelected="selection.has(id)",
        @pointerdown="onComponentPointerDown(id, $event)",
        @startResize="startComponentResize")

      template(v-if="dragging")
        GridComponent.component-preview(v-for="comp of dragging.components",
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
