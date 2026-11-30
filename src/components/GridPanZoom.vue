<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {GRID_CELLS, GRID_SIZE} from '../engine/Compound.js'
import {wheelAct, wheelPx, NOTCH} from '../ui/pointer.js'
import {rescaled} from '../ui/Canvas.js'


// How far one wheel notch scrolls the view (px), and how much it zooms
const PAN  = 90
const ZOOM = 0.1
// How long the zoom holds still before the faces are drawn again at it
const RESCALE_MS = 150


export default {
  name: 'PanZoom',


  props: {
    gridSize: {type: Number, default: GRID_SIZE},
  },


  data() {
    return {
      width:      GRID_CELLS.x * this.gridSize,
      height:     GRID_CELLS.y * this.gridSize,
      zoom:       1,
      panX:       0,
      panY:       0,
      activePtrs: new Map,
      ptrDist:    0,
    }
  },

  // The canvases on the faces are drawn at the zoom (see ui/Canvas.scaleOf),
  // so they are told when it settles -- once, not per notch of the wheel
  watch: {
    zoom() {
      clearTimeout(this._rescaleT)
      this._rescaleT = setTimeout(rescaled, RESCALE_MS)
    },
  },


  computed: {
    contentBounds()  {},
    scaledGridSize() {return this.gridSize * this.zoom},


    canvasStyle() {
      return {
        transformOrigin: '0 0',
        transform:
          `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`,
        width:  `${this.width}px`,
        height: `${this.height}px`
      }
    },
  },


  // A snap asked for while the viewport has no area -- the bottom panel taking
  // all of it -- is made once it has one.  Made then, it fitted the graph into
  // nothing: a zoom of 0, which no later resize undid (Joseph, 2026-09-29).
  mounted() {
    this.ro = new ResizeObserver(() => {if (this.snapWait) this.snap()})
    this.ro.observe(this.container)
    this.snap()
  },


  unmounted() {
    this.ro?.disconnect()
    clearTimeout(this._rescaleT)
  },


  methods: {
    // Where the viewport is on screen.  A method, not a computed: a client rect
    // is not reactive state, so a cached one survives every layout change that
    // moves the grid -- resizing the side panel, say -- and every screen
    // coordinate mapped through it is then out by the difference.
    bounds() {return this.container.getBoundingClientRect()},


    snap() {
      const cont = this.container
      if (!cont) return

      this.snapWait = !cont.clientWidth || !cont.clientHeight
      if (this.snapWait) return

      let zoom    = 1
      let centerX = this.width  / 2
      let centerY = this.height / 2

      // Fit to content
      const bb = this.contentBounds
      if (bb) {
        // Adjust zoom
        const width  = bb.max.x - bb.min.x
        const height = bb.max.y - bb.min.y
        const xZoom  = cont.clientWidth  / width
        const yZoom  = cont.clientHeight / height
        zoom         = Math.min(xZoom, yZoom) * 0.95

        // Center
        centerX = (bb.min.x + bb.max.x) / 2
        centerY = (bb.min.y + bb.max.y) / 2
      }

      this.zoom = Math.min(1, zoom)
      this.panX = cont.clientWidth  / 2 - centerX * this.zoom
      this.panY = cont.clientHeight / 2 - centerY * this.zoom
      this.constrainPan()
    },


    mapScreenCoords(p) {
      const bb = this.bounds()
      return {
        x: (p.x - this.panX - bb.left) / this.zoom,
        y: (p.y - this.panY - bb.top)  / this.zoom
      }
    },


    getRelativeCoords(e) {
      return this.mapScreenCoords({x: e.clientX, y: e.clientY})
    },


    nearest(e) {
      const bb = this.bounds()
      return {
        x: Math.max(bb.left, Math.min(bb.right,  e.clientX)),
        y: Math.max(bb.top,  Math.min(bb.bottom, e.clientY)),
      }
    },


    // The wheel SCROLLS and Ctrl zooms, as everywhere (see
    // docs/Mouse_Input.md).  A plain wheel used to be preventDefaulted and
    // then thrown away, so the one surface you most want to scroll could only
    // be moved by the minimap or by Ctrl-wheel.
    onWheel(e) {
      const by = wheelPx(e) / NOTCH * PAN

      switch (wheelAct(e)) {
      case 'zoom': case 'zoomY':
        // Scaled by how far the wheel actually asked to go, so a trackpad and
        // a notched wheel zoom by the same amount per unit of travel rather
        // than by the same amount per EVENT
        return this.updateZoom(Math.exp(-wheelPx(e) / NOTCH * ZOOM),
          {x: e.clientX, y: e.clientY})

      case 'scrollX': this.panX -= by; break
      case 'scroll':  this.panY -= by; break
      default: return                       // Alt is not ours
      }

      this.constrainPan()
    },


    updateZoom(ratio, center) {
      const p       = this.mapScreenCoords(center)
      const cont    = this.container
      const vpW     = cont.clientWidth
      const vpH     = cont.clientHeight
      const minZoom = Math.max(vpW / this.width, vpH / this.height)
      const newZoom = Math.max(minZoom, Math.min(4, this.zoom * ratio))
      const bb      = this.bounds()
      this.zoom     = newZoom
      this.panX     = center.x - bb.left - p.x * newZoom
      this.panY     = center.y - bb.top  - p.y * newZoom

      this.constrainPan()
    },


    constrainPan() {
      const cont = this.container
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


    onPinchStart(e) {this.activePtrs.set(e.pointerId, e)},


    // A pointer that has gone up is not part of a pinch any more.  Without
    // this the map only ever grew: a mouse reuses one pointerId so it stayed
    // at one entry, but touch and pen allocate a new id per contact, so two
    // taps left two stale pointers behind and EVERY later move was read as a
    // pinch -- the canvas zoomed under a single finger.
    //
    // `ptrDist` goes with them, or the next real pinch measures its first
    // ratio against a span from the last one.
    onPinchEnd(e) {
      if (!this.activePtrs.delete(e.pointerId)) return
      if (this.activePtrs.size < 2) this.ptrDist = 0
    },


    onPinchMove(e) {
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
    },


    panTo(pos) {
      const cont = this.container
      this.panX  = cont.clientWidth  / 2 - pos.x * this.zoom
      this.panY  = cont.clientHeight / 2 - pos.y * this.zoom
      this.constrainPan()
    },
  }
}
</script>
