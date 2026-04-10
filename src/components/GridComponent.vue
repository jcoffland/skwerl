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


export default {
  name:   'GridComponent',
  inject: {
    parentSetPortLayout: {from: 'setPortLayout'},
    parentDelPortLayout: {from: 'delPortLayout'},
    delCompLayout: {},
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
  },


  provide() {
    return {
      setPortLayout: (name, isOut, dims) => {
        if (!this.id) return

        const offsets = {
          x: dims.x + dims.w / 2 + 14,
          y: dims.y + dims.h / 2 + 17.5,
        }

        this.parentSetPortLayout(this.id, name, isOut, offsets)
      },


      delPortLayout: (name, isOut) => {
        if (!this.id) return
        this.parentDelPortLayout(this.id, name, isOut)
      },
    }
  },


  computed: {
    menu() {
      return [
        {
          name:  'active',
          label: 'Active',
          type:  'check',
          active: !this.comp.disabled,
        },
      ]
    },


    style() {
      const style = {
        width:  `${this.comp.width  * this.gridSize}px`,
        height: `${this.comp.height * this.gridSize}px`
      }

      if (this.id) {
        style.left     = `${this.comp.x * this.gridSize}px`
        style.top      = `${this.comp.y * this.gridSize}px`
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


    uiBlock() {
      return {
        w: (this.comp.width  * this.gridSize - 28) / this.comp.width,
        h: (this.comp.height * this.gridSize - 23) / this.comp.height
      }
    },


    modulation() {
      for (let port of Object.values(this.comp.inputs))
        if (port.type != 'audio') return true
    }
  },


  beforeUnmount() {this.delCompLayout(this.id)},


  methods: {
    isPortActive(port, out = false) {
      const fn = this.$parent.isPortActive
      if (fn) return fn({id: this.id, port, out})
    },


    canResize() {return this.comp.resize != undefined},


    startResize(e) {
      if (e.buttons == 1) this.$emit('start-resize', e, this.id)
    },


    onContextMenu(e) {this.$refs.menu.open(e)},


    onMenu(item) {
      switch (item.name) {
      case 'active':
        const start = this.comp.disabled
        const data = {id: this.id, key: 'disabled', start, end: !start}
        this.$root.command('set-value', data)
        break
      }
    },


    onModulation() {
    },
  }
}
</script>


<template lang="pug">
.grid-component(:style="style", :class="{selected: isSelected}",
  @contextmenu.prevent="onContextMenu")
  PopupMenu(ref="menu", :label="comp.name ?? comp.type", :menu="menu",
    @select="onMenu")

  .component-wrapper(:inert="comp.disabled")
    .component-header
      AudioWaveformIcon.component-modulation(
        v-if="modulation", @click.stop="onModulation")
      .component-title {{comp.name ?? comp.type}}

    .component-body
      .component-ui(:style="uiStyle")
        UIView(v-for="ui of comp.ui", :id="id", :comp="comp", :ui="ui",
          :block="uiBlock",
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
        padding 0 2px
        font-size 10pt
        font-weight 600
        color #bbb
        height 16px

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
