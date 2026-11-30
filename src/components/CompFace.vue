<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import {GRID_SIZE}   from '../engine/Compound.js'
import {layoutOf} from '../engine/layout.js'

// How far a face may be blown up.  Fitting the box alone would fill the panel
// with a 1x1 component, and a knob a foot across says nothing a small one does
// not -- so a face is enlarged to fit, but only so far.
const MAX = 1.5


// One component's face, enlarged to fit whatever box it is given.  Live, not a
// picture: it is the component's own face, so its knobs turn and its scopes are
// the real thing (engine subscriptions are refcounted, so drawing a face in two
// places is no different from drawing it in one).
export default {
  name:       'CompFace',
  components: {GridComponent},

  // The grid's port map belongs to the grid; this face wants one of its own
  provide() {return {portMap: new GridPortMap}},


  props: {
    id:    {type: String, default: ''},
    comp:  {type: Object, required: true},
    wired: {type: Object, default: null},   // its wired ports, by side
    // A library entry has nothing behind it, so its controls cannot be live.
    // Declared, so it is not forwarded as the HTML attribute of the same name.
    inert: {type: Boolean, default: false},
  },


  data() {return {w: 0, h: 0}},


  mounted() {
    this.ro = new ResizeObserver(([e]) => {
      this.w = e.contentRect.width
      this.h = e.contentRect.height
    })
    this.ro.observe(this.$el)
  },


  unmounted() {this.ro?.disconnect()},


  computed: {
    // Where this component sits and how big it is (see engine/layout.js)
    at() {return layoutOf(this.comp)},

    gridSize() {return GRID_SIZE},


    // Rendered at GRID_SIZE and scaled: px-positioned face elements do not
    // follow the grid size, so any other size splits the face from its body.
    scale() {
      if (!this.w || !this.h) return 1

      return Math.min(this.w / (this.at.width  * GRID_SIZE),
        this.h / (this.at.height * GRID_SIZE), MAX)
    },


    style() {
      return {width:  `${this.at.width  * GRID_SIZE * this.scale}px`,
        height: `${this.at.height * GRID_SIZE * this.scale}px`}
    },


    // The grid behind it, at the face's own cell size and starting where the
    // face does -- which here is the middle of the box (see `.face-grid`).
    // Measured from the content box, which is what `w`/`h` are.
    gridStyle() {
      const cell = GRID_SIZE * this.scale
      return {'--cell': `${cell}px`,
        '--gx': `${(this.w - this.at.width  * cell) / 2}px`,
        '--gy': `${(this.h - this.at.height * cell) / 2}px`}
    },
  },
}
</script>


<template lang="pug">
.comp-face.face-grid(:style="gridStyle")
  .cf-sizer(:style="style")
    GridComponent(:id="id", :comp="comp", :gridSize="gridSize", :wired="wired",
      :positioned="false", noMenu, :inert="inert || undefined",
      :style="{transform: `scale(${scale})`, transformOrigin: 'top left'}")
</template>


<style lang="stylus">
.comp-face
  flex 1
  display flex
  align-items center
  justify-content center
  min-width 0
  min-height 0
  padding 6px
  overflow hidden
</style>
