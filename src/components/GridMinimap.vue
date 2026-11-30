<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {isPrimary} from '../ui/pointer.js'
import {layoutOf} from '../engine/layout.js'


export default {
  name: 'GridMinimap',


  props: {
    width:        {type: Number, required: true},
    height:       {type: Number, required: true},
    gridSize:     {type: Number, required: true},
    components:   {type: Object, required: true},
    panX:         {type: Number, required: true},
    panY:         {type: Number, required: true},
    zoom:         {type: Number, required: true},
    containerRef: {type: Object, default: null},
    size:         {type: Number, default: 200},
  },


  data() {
    return {
      dragging: false
    }
  },


  computed: {
    aspectRatio() {return this.width / this.height},


    minimapWidth() {
      if (1 < this.aspectRatio) return this.size
      return this.size * this.aspectRatio
    },


    minimapHeight() {
      if (1 < this.aspectRatio) return this.size / this.aspectRatio
      return this.size
    },


    minimapScale() {return (this.minimapWidth - 3) / this.width},


    viewportStyle() {
      if (!this.containerRef) return {display: 'none'}

      const vpW  = this.containerRef.clientWidth
      const vpH  = this.containerRef.clientHeight
      const visL = -this.panX / this.zoom
      const visT = -this.panY / this.zoom
      const visW = vpW / this.zoom
      const visH = vpH / this.zoom

      return {
        left:   `${visL * this.minimapScale}px`,
        top:    `${visT * this.minimapScale}px`,
        width:  `${visW * this.minimapScale}px`,
        height: `${visH * this.minimapScale}px`
      }
    }
  },


  methods: {
    navigateTo(e) {
      const rect  = this.$el.getBoundingClientRect()
      const x     = e.clientX - rect.left
      const y     = e.clientY - rect.top
      const worldX = x / this.minimapScale
      const worldY = y / this.minimapScale

      this.$emit('navigate', {x: worldX, y: worldY})
    },


    // Left only: a right press here used to pan AND have its menu eaten by the
    // grid's blanket suppression, which is a gesture nothing offered on purpose
    // (see docs/Mouse_Input.md)
    onPointerDown(e) {
      if (!isPrimary(e)) return
      this.$el.setPointerCapture(e.pointerId)
      this.dragging = true
      this.navigateTo(e)
      e.preventDefault()
    },


    onPointerMove(e) {
      if (!this.dragging) return
      this.navigateTo(e)
    },


    endDrag() {this.dragging = false},


    getCompStyle(comp) {
      return {
        left:   `${layoutOf(comp).x * this.gridSize * this.minimapScale}px`,
        top:    `${layoutOf(comp).y * this.gridSize * this.minimapScale}px`,
        width:  `${layoutOf(comp).width  * this.gridSize * this.minimapScale}px`,
        height: `${layoutOf(comp).height * this.gridSize * this.minimapScale}px`
      }
    }
  }
}
</script>


<template lang="pug">
.grid-minimap(@pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="endDrag", @pointercancel="endDrag",
  @lostpointercapture="endDrag",
  :style="{width: `${minimapWidth}px`, height: `${minimapHeight}px`}")
  .minimap-component(v-for="(comp, id) in components", :key="id",
    :style="getCompStyle(comp)")
  .minimap-viewport(:style="viewportStyle")
</template>


<style lang="stylus">
.grid-minimap
  // Absolute, not fixed: it belongs to the grid, so it stays inside the grid's
  // own bottom right whatever sits under it (the face panel does)
  position absolute
  bottom 20px
  right 20px
  background rgba(0, 0, 0, 0.1)
  border 2px solid rgba(255, 255, 255, 0.2)
  border-radius 4px
  z-index 100
  backdrop-filter blur(3px)
  overflow hidden
  cursor pointer

  .minimap-component
    position absolute
    background rgba(74, 158, 255, 0.6)
    border 1px solid rgba(255, 255, 255, 0.3)
    border-radius 2px

  .minimap-viewport
    position absolute
    border 2px solid rgba(74, 158, 255, 0.5)
    border-radius 3px
    background rgba(74, 158, 255, 0.05)
    pointer-events none
    box-shadow 0 0 8px rgba(74, 158, 255, 0.3)
</style>
