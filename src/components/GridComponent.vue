<script>
import GridPort         from './GridPort.vue'
import PopupMenu        from './PopupMenu.vue'
import UIView           from './UIView.vue'
import KnobCtrl         from '../ui/KnobCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import SelectCtrl       from '../ui/SelectCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'
import {uiCell}         from '../engine/Compound.js'
import {SAVABLE}        from '../engine/mediaSave.js'


export default {
  name:   'GridComponent',
  inject: {
    portMap: {default: null},
    onFace:  {default: false},   // this is the face being edited (FaceEditor)
  },


  components: {
    GridPort,
    PopupMenu, UIView,
    KnobCtrl, ButtonCtrl,  SelectCtrl,
    SignalPlot, SpectrumAnalyzer, WaveformPlot
  },


  props: {
    id:         {type: String,   default:  ''},
    comp:       {type: Object,   required: true},
    gridSize:   {type: Number,   default:  80},
    isSelected: {type: Boolean,  default:  false},
    positioned: {type: Boolean,  default:  true},   // false: render in-flow (panels)
    noMenu:     {type: Boolean,  default:  false},   // disable the context menu
  },


  computed: {
    menu() {
      const items = [
        {
          name:  'active',
          label: 'Active',
          type:  'check',
          active: !this.comp.disabled,
        },
      ]

      // Only where it means anything: a component that renders differently in
      // every voice, or a compound that may contain one.  Pinned, it runs once
      // and every voice hears the same thing.
      if (this.comp.perVoice || this.comp.type == 'compound')
        items.push({
          name:   'shared',
          label:  'Shared across voices',
          type:   'check',
          active: !!this.comp.shared,
        })

      if (this.comp.type == 'compound') {
        // A linked compound is a black box: import it to get its internals
        if (this.comp.ref) items.push({name: 'import', label: 'Import'})
        else items.push({name: 'edit-comp', label: 'Edit'},
          {name: 'ungroup', label: 'Ungroup'})

        items.push({name: 'save-lib', label: 'Save to Library…'})
      }

      // A component whose data is a library kind in its own right (a curve, a
      // set of patterns) can put it there
      if (SAVABLE[this.comp.type])
        items.push({name: 'save-media', label: 'Save to Library…'})

      return items
    },


    dims() {
      return {
        x: this.comp.x      * this.gridSize,
        y: this.comp.y      * this.gridSize,
        w: this.comp.width  * this.gridSize,
        h: this.comp.height * this.gridSize,
      }
    },


    style() {
      const style = {
        width:  `${this.dims.w}px`,
        height: `${this.dims.h}px`
      }

      if (this.id && this.positioned) {
        style.left     = `${this.dims.x}px`
        style.top      = `${this.dims.y}px`
        style.position = 'absolute'
      }

      return style
    },


    uiStyle() {
      return {
        width:  `${this.uiBlock.w * this.comp.width}px`,
        height: `${this.uiBlock.h * this.comp.height}px`,
      }
    },


    uiBlock() {return uiCell(this.comp, this.gridSize)},


    modulation() {
      for (let port of Object.values(this.comp.inputs))
        if (port.type != 'audio') return true
    },
  },


  watch: {
    dims: {
      immediate: true,
      handler() {
        if (this.id) this.portMap.setCompDims(this.id, this.dims)
      },
    }
  },


  beforeUnmount() {this.portMap.delComp(this.id)},


  methods: {
    isPortActive(port, out = false) {
      const fn = this.$parent.isPortActive
      if (fn) return fn({id: this.id, port, out})
    },


    // A compound's size is part of its face, so it's resized where the face is
    // edited -- not from the grid, where a library instance can't own a size.
    canResize() {
      return this.comp.resize != undefined &&
        (this.comp.type != 'compound' || this.onFace)
    },


    startResize(e) {
      if (e.buttons == 1) this.$emit('start-resize', e, this.id)
    },


    onContextMenu(e) {this.$refs.menu.open(e)},


    onMenu(item) {
      switch (item.name) {
      case 'active':
        const start = this.comp.disabled
        const data = {id: this.id, key: 'disabled', start, end: !start}
        this.$parent.command('set-value', data)
        break

      case 'shared': {
        const was = !!this.comp.shared
        this.$parent.command('set-value',
          {id: this.id, key: 'shared', start: was, end: !was})
        break
      }

      case 'ungroup':    this.$emit('ungroup',    this.id); break
      case 'save-media': this.$emit('save-media', this.id); break
      case 'import':    this.$emit('import',    this.id); break
      case 'edit-comp': this.$emit('edit-comp', this.id); break
      case 'save-lib':  this.$emit('save-lib',  this.id); break
      }
    },


    onModulation() {
    },
  }
}
</script>


<template lang="pug">
.grid-component(:style="style", :class="{selected: isSelected}",
  @contextmenu.prevent="noMenu || onContextMenu($event)")
  PopupMenu(ref="menu", :label="comp.name ?? comp.type", :menu="menu",
    @select="onMenu")

  .component-wrapper(:inert="comp.disabled")
    .component-header
      AudioWaveformIcon.component-modulation(
        v-if="modulation", @click.stop="onModulation")
      .component-title {{comp.name ?? comp.type}}

    .component-body
      .component-ui(:style="uiStyle")
        UIView(v-for="(ui, i) of comp.ui", :id="id", :comp="comp", :ui="ui",
          :uiIndex="i", :block="uiBlock",
          :highlight="isPortActive(ui.input ?? ui.output, !!ui.output)")

    .component-resize-grip(v-if="canResize()", @pointerdown.stop="startResize")
</template>


<style lang="stylus">
.grid-component
  display flex
  padding 1.5px
  min-height 0

  .component-wrapper
    display flex
    flex 1
    flex-direction column
    min-height 0
    min-width 0
    padding-bottom 4px
    cursor move
    border-radius 4px
    background linear-gradient(to bottom, #282828 0, #2e2e2e 20px,
      #2e2e2e calc(100% - 20px), #262626 100%)

    &[inert]
      > *
        filter grayscale(100%) contrast(0.6) brightness(0.5)

    .component-header
      display flex
      height 16px
      padding 0 2px

      .component-modulation
        width 16px
        height 16px
        color #888
        cursor pointer
        opacity 0.7

        &:hover
          opacity 1

        &.active
          opacity 1
          background #ffd700
          box-shadow 0 0 8px #ffd700

      .component-title
        flex 1
        padding 0 2px
        font-size 8pt
        font-weight 600
        color #bbb
        height 16px
        min-width 0
        white-space nowrap
        overflow hidden
        text-overflow ellipsis

    .component-body
      flex 1
      display flex
      min-width 0
      min-height 0
      align-items center
      justify-content center

      .component-ui
        min-width 0
        min-height 0
        display flex
        position relative

    .component-resize-grip
      content ""
      position absolute
      bottom 1px
      right 1px
      width 16px
      height 16px
      cursor se-resize
      border-radius 3px
      border 3px solid #4a4a4a
      border-left none
      border-top none
      clip-path polygon(100% 15%, 100% 100%, 15% 100%)

  &.selected .component-wrapper
    z-index 50
    box-shadow 0 0 0 2px rgba(#4a9Eff, 0.6)
</style>
