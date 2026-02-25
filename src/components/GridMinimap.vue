<script>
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


  mounted() {
    document.addEventListener('mousemove', this.onMouseMove)
    document.addEventListener('mouseup',   this.onMouseUp)
    this.$el.addEventListener('wheel',     this.onWheel, {passive: false})
  },


  beforeUnmount() {
    document.removeEventListener('mousemove', this.onMouseMove)
    document.removeEventListener('mouseup',   this.onMouseUp)
    this.$el.removeEventListener('wheel',     this.onWheel)
  },


  methods: {
    navigateTo(e) {
      const rect  = this.$el.getBoundingClientRect()
      const x     = e.clientX - rect.left
      const y     = e.clientY - rect.top
      const worldX = x / this.minimapScale
      const worldY = y / this.minimapScale

      this.$emit('navigate', {worldX, worldY})
    },


    onMouseDown(e) {
      this.dragging = true
      this.navigateTo(e)
      e.preventDefault()
    },


    onMouseMove(e) {
      if (!this.dragging) return
      this.navigateTo(e)
    },


    onMouseUp() {this.dragging = false},
    onWheel(e)  {e.preventDefault()},


    getCompStyle(comp) {
      return {
        left:   `${comp.x * this.gridSize * this.minimapScale}px`,
        top:    `${comp.y * this.gridSize * this.minimapScale}px`,
        width:  `${comp.width  * this.gridSize * this.minimapScale}px`,
        height: `${comp.height * this.gridSize * this.minimapScale}px`
      }
    }
  }
}
</script>


<template lang="pug">
.grid-minimap(@mousedown="onMouseDown",
  :style="{width: `${minimapWidth}px`, height: `${minimapHeight}px`}")
  .minimap-component(v-for="(comp, id) in components", :key="id",
    :style="getCompStyle(comp)")
  .minimap-viewport(:style="viewportStyle")
</template>


<style lang="stylus">
.grid-minimap
  position fixed
  bottom 20px
  right 20px
  background rgba(0, 0, 0, 0.1)
  border 2px solid rgba(255, 255, 255, 0.2)
  border-radius 4px
  z-index 1000
  backdrop-filter blur(3px)
  overflow hidden
  cursor pointer
  user-select none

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
