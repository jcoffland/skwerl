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
  name: 'GridComponent',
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
    getRelativeCoords: {type: Function},
  },


  computed: {
    menu() {
      return [
        {
          name: 'active',
          label: 'Active',
          type: 'check',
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
        h: (this.comp.height * this.gridSize - 26) / this.comp.height
      }
    }
  },


  methods: {
    isPortActive(port, out = false) {
      const fn = this.$parent.isPortActive
      if (fn) return fn({id: this.id, port, out})
    },


    canResize() {return this.comp.resize != undefined},


    startResize(e) {
      if (e.buttons == 1) this.$emit('start-resize', e, this.id)
    },


    onContextMenu(e) {
      const {x, y} = this.getRelativeCoords(e)
      this.$refs.menu.open(x, y, e)
    },


    onMenu(item) {
      switch (item.name) {
      case 'active':
        const start = this.comp.disabled
        const data = {id: this.id, key: 'disabled', start, end: !start}
        this.$root.command('set-value', data)
        break
      }
    }
  }
}
</script>


<template lang="pug">
.grid-component(:style="style", :class="{selected: isSelected}",
  @contextmenu.prevent="onContextMenu")
  PopupMenu(ref="menu", :label="comp.name ?? comp.type", :menu="menu",
    @select="onMenu")

  .component-wrapper(:inert="comp.disabled")
    .component-title {{comp.name ?? comp.type}}
    .component-resize-grip(v-if="canResize()", @pointerdown.stop="startResize")

    .component-body
      .ports-container.inputs
        template(v-for="(config, port) in comp.inputs")
          GridPort(:id="port", :config="config",
            :active="isPortActive(port, false)")

      .component-ui(v-if="comp.ui", ref="ui")
        .component-ui-wrapper(:style="uiStyle")
          UIView(v-for="ui of comp.ui", :id="id", :comp="comp", :ui="ui",
            :block="uiBlock", :highlight="isPortActive(ui.input)")

      .ports-container.outputs
        template(v-for="(config, port) in comp.outputs")
          GridPort(:id="port", :config="config",
            :active="isPortActive(port, true)")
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

    .component-title
      text-align center
      font-size 10pt
      font-weight 600
      color #bbb
      height 16px

    .component-body
      flex 1
      display flex
      min-height 0

      .ports-container
        display flex
        flex-direction column
        gap 8px
        width 8px
        height 100%

        &.outputs
          margin-right 2.5px

        &.inputs
          margin-left 2.5px

      .component-ui
        flex 1
        min-width 0
        min-height 0
        display flex
        align-items center
        justify-content center

        .component-ui-wrapper
          position relative
          display flex

      .component-content
        flex 1
        display flex
        flex-wrap wrap
        padding 4px
        align-items begin
        justify-content space-between
        gap 2px

        .component-views
          flex 1
          display flex
          min-height 0
          height 100%

          &:empty
            display none

        .component-ctrls
          display flex
          flex-wrap wrap
          flex-direction column
          align-items center
          gap 5px

          > *
            flex 0 0 auto
            min-height 0

        .component-views:empty ~ .component-ctrls
          flex-direction row
          justify-content center
          flex 1

  &.selected .component-wrapper
    z-index 50
    box-shadow 0 0 0 2px rgba(#4a9Eff, 0.6)
</style>
