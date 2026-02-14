<script>
import ComponentPalette from './ComponentPalette.vue'
import GridComponent    from './GridComponent.vue'


const parsePath = path => {
  const [id, ...rest] = path.split('.')
  return [id, rest.join('.')]
}


const parseConnection = conn => {
  return parsePath(conn[0]).concat(parsePath(conn[1]))
}



export default {
  name: 'ModularGrid',


  components: {ComponentPalette, GridComponent},


  props: {
    gridSize:    {type: Number, default: 80},
    components:  {type: Object, default: () => {}},
    connections: {type: Array,  default: () => []}
  },


  data() {
    return {
      width:       96 * this.gridSize,
      height:      64 * this.gridSize,
      zoom:        1,
      dragging:    null,
      preview:     null,
      moving:      null,
      connecting:  null,
      selection:   [],
      selecting:   null,
      panning:     null,
      availableComponentTypes: [
        {
          type: 'oscillator',
          width: 4,
          height: 3,
          label: 'Oscillator',
          inputs: [
            {id: 'freq', type: 'cv', label: 'Frequency'},
            {id: 'pwm', type: 'cv', label: 'PWM'}
          ],
          outputs: [
            {id: 'out', type: 'audio', label: 'Output'}
          ]
        },
        {
          type: 'filter',
          width: 3,
          height: 3,
          label: 'Filter',
          inputs: [
            {id: 'in', type: 'audio', label: 'Input'},
            {id: 'cutoff', type: 'cv', label: 'Cutoff'},
            {id: 'res', type: 'cv', label: 'Resonance'}
          ],
          outputs: [
            {id: 'out', type: 'audio', label: 'Output'}
          ]
        },
        {
          type: 'envelope',
          width: 3,
          height: 2,
          label: 'Envelope',
          inputs: [
            {id: 'gate', type: 'trigger', label: 'Gate'}
          ],
          outputs: [
            {id: 'out', type: 'cv', label: 'Output'}
          ]
        },
        {
          type: 'mixer',
          width: 4,
          height: 4,
          label: 'Mixer',
          inputs: [
            {id: 'in1', type: 'audio', label: 'Input 1'},
            {id: 'in2', type: 'audio', label: 'Input 2'},
            {id: 'in3', type: 'audio', label: 'Input 3'},
            {id: 'in4', type: 'audio', label: 'Input 4'}
          ],
          outputs: [
            {id: 'out', type: 'audio', label: 'Mix Out'}
          ]
        },
        {
          type: 'output',
          width: 2,
          height: 2,
          label: 'Output',
          inputs: [
            {id: 'left', type: 'audio', label: 'Left'},
            {id: 'right', type: 'audio', label: 'Right'}
          ],
          outputs: []
        }
      ]
    }
  },

  computed: {
    scaledGridSize() {return this.gridSize * this.zoom},


    canvasStyle() {
      return {
        width:  `${this.width  * this.zoom}px`,
        height: `${this.height * this.zoom}px`
      }
    },


    previewStyle() {
      if (!this.preview) return {}

      return {
        left:   `${this.preview.x      * this.zoom}px`,
        top:    `${this.preview.y      * this.zoom}px`,
        width:  `${this.preview.width  * this.scaledGridSize}px`,
        height: `${this.preview.height * this.scaledGridSize}px`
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


    onKeyDown(e) {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const notInInput = document.activeElement.tagName !== 'INPUT'

        if (this.selection.length && notInInput) {
          e.preventDefault()

          for (const id of this.selection)
            this.$emit('remove-component', id)

          this.selection = []
          this.$emit('status-message', 'Deleted selected components')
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


    startComponentDrag(componentType) {this.dragging = componentType},


    onComponentMouseDown(id, e) {
      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation()
        const index = this.selection.indexOf(id)

        if (index >= 0) this.selection.splice(index, 1)
        else this.selection.push(id)

      } else if (!this.selection.includes(id))
        this.selection = [id]
    },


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

      } else if (this.dragging) {
        const rect = this.$refs.gridCanvas.getBoundingClientRect()
        const x    = (e.clientX - rect.left) / this.zoom
        const y    = (e.clientY - rect.top)  / this.zoom

        this.preview = {
          x: Math.floor(x / this.gridSize) * this.gridSize,
          y: Math.floor(y / this.gridSize) * this.gridSize,
          width:  this.dragging.width,
          height: this.dragging.height
        }

      } else if (this.moving) {
        const {x: sx, y: sy} = this.moving.start
        const dx = (e.clientX - sx) / this.scaledGridSize
        const dy = (e.clientY - sy) / this.scaledGridSize

        for (const [id, pos] of Object.entries(this.moving.comps)) {
          const x = Math.round(pos.x + dx)
          const y = Math.round(pos.y + dy)

          this.$emit('update-component', id, {x, y})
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

      } else if (this.dragging && this.preview) {
        if (this.canPlaceComponent(this.preview)) {
          const id = `comp_${Date.now()}`
          const newComponent = {
            id,
            type:    this.dragging.type,
            x:       this.preview.x / this.gridSize,
            y:       this.preview.y / this.gridSize,
            width:   this.dragging.width,
            height:  this.dragging.height,
            inputs:  this.dragging.inputs  || {},
            outputs: this.dragging.outputs || {},
          }

          this.$emit('add-component', id, newComponent)
          this.$emit('status-message', `Added ${this.dragging.label}`)

        } else this.$emit('status-message', 'Cannot place component here')

        this.dragging = null
        this.preview      = null
      }

      this.moving = this.connecting = null
    },


    canPlaceComponent(preview) {
      const x = preview.x / this.gridSize
      const y = preview.y / this.gridSize

      for (const comp of Object.values(this.components))
        if (this.rectanglesOverlap(x, y, preview.width, preview.height,
          comp.x, comp.y, comp.width, comp.height))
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
        const {x, y} = this.components[id]
        return [id, {x, y}]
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

        this.$emit('add-connection', con)
        this.$emit('status-message', 'Connection created')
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
    ComponentPalette(:components="availableComponentTypes",
      @start-drag="startComponentDrag")
    button.fit-view-button(@click="fitToView") Fit to View

  .grid-container(ref="gridContainer", @wheel="onWheel")
    .grid-canvas(ref="gridCanvas", :style="canvasStyle",
      @mousedown="onCanvasMouseDown", @mousemove="onCanvasMouseMove",
      @mouseup="onCanvasMouseUp")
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

        path(v-for="conn in connections", :key="conn.id",
          :d="getConnectionPath(conn)", stroke="rgba(74, 158, 255, 0.3)",
          stroke-width="2", fill="none", marker-end="url(#arrowhead)")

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

      .component-preview(v-if="preview", :style="previewStyle")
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

      .selection-box
        position absolute
        border 2px solid #4a9eff
        background rgba(74, 158, 255, 0.1)
        pointer-events none
        z-index 100

      .grid-component
        &.selected
          z-index 90

      .component-preview
        position absolute
        background rgba(74, 158, 255, 0.3)
        border 2px dashed #4a9eff
        border-radius 4px
        pointer-events none
</style>
