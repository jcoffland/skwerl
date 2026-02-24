<script>
import KnobCtrl         from '../ui/KnobCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'


export default {
  name: 'GridComponent',
  components: {KnobCtrl, SignalPlot, SpectrumAnalyzer, WaveformPlot},


  props: {
    id:         {type: String,  default:  ''},
    comp:       {type: Object,  required: true},
    gridSize:   {type: Number,  default:  80},
    isSelected: {type: Boolean, default:  false},
    snapPort:   {type: Object,  default:  null}
  },


  computed: {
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
  },


  methods: {
    send(index, value)      {this.$root.engine.sendValue(index, value)},
    command(cmd, data)      {this.$emit('cmd', cmd, data)},


    getPorts(ports) {
      return Object.entries(ports).map(([id, config], index) => {
        return [id, config, index]
      })
    },


    endChange(port, change) {
      if (change.start != change.end)
        this.command('set-value', {id: this.id, port, ...change})
    },


    changeEnum(port, value) {
      const start = this.comp.inputs[port].value
      this.command('set-value', {id: this.id, port, start, end: value})
    },


    isPortSnapped(portID, isOutput) {
      if (!this.snapPort || this.snapPort.id != this.id) return false
      return this.snapPort.port == portID && this.snapPort.out == isOutput
    },


    getPortClass(id, config, isOut) {
      const snapped = this.isPortSnapped(id, isOut)
      return ['port-' + config.kind, {snapped}]
    },


    canResize()    {return this.comp.dims != undefined},
    startResize(e) {this.$emit('start-resize', this.id, e)},


    getMarker(comp) {return comp.inputs.pretrig?.value || 0}
  }
}
</script>


<template lang="pug">
.grid-component(:style="style", :class="{selected: isSelected}")
  .component-wrapper
    .component-title {{comp.type}}
    .component-resize-grip(v-if="canResize()", @mousedown.stop="startResize")

    .component-body
      .ports-container.inputs
        template(v-for="[id, config, index] in getPorts(comp.inputs)")
          .port(:class="getPortClass(id, config, false)", :title="id"
            :style="{top: `${(index + 1) * 16}px`, left: '4px'}")

      .component-content
        template(v-for="(config, port) in (comp.state || {})")
          signal-plot(v-if="config.kind == 'signal'", :config="config")
          spectrum-analyzer(v-if="config.kind == 'fft'", :config="config")
          waveform-plot(v-if="config.kind == 'waveform'", :config="config",
            :marker="getMarker(comp)")

        template(v-for="(config, port) in (comp.inputs || {})")
          knob-ctrl(v-if="config.kind == 'control'", :config="config",
            :title="port", @change="send(config.index, $event)",
            @end-change="endChange(port, $event)")

          div(v-if="config.kind == 'enum'")
            select(@change="changeEnum(port, $event.target.value)",
              @mousedown.stop="")
              option(v-for="(choice, index) in config.choices", :value="choice",
                :selected="choice == config.value") {{choice}}

      .ports-container.outputs
        template(v-for="[id, config, index] in getPorts(comp.outputs)")
          .port(:class="getPortClass(id, config, true)", :title="id"
            :style="{top: `${(index + 1) * 16}px`, right: '4px'}")
</template>


<style lang="stylus">
.grid-component
  display flex
  overflow hidden
  padding 2px
  min-height 0

  .component-wrapper
    display flex
    flex 1
    flex-direction column
    overflow hidden
    cursor move
    border-radius 4px
    background #2a2a2a
    border 1px solid #2a2a2a
    padding-bottom 8px
    min-height 0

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
      font-size 11px
      font-weight 600
      color #bbb

    .component-body
      flex 1
      display flex
      min-height 0

      .ports-container
        width 8px
        height 100%

        .port
          width 8px
          height 8px
          border-radius 50%
          border 2px solid #888
          cursor pointer
          opacity 0.7
          background #111
          position absolute

          &.port-audio
            border-color #4ade80

          &.port-control
            border-color #fbbf24

          &.port-phase
            border-color #f87171

          &.port-gate
            border-color #a78bfa

          &:hover
            opacity 1

          &.snapped
            opacity 1
            background #ffd700
            border-color #ffa500
            transform scale(1.3)
            box-shadow 0 0 8px #ffd700

      .component-content
        flex 1
        display flex
        flex-wrap wrap
        padding 4px
        overflow hidden
        align-items begin
        justify-content space-between
        gap 2px

        > .signal-plot, > .waveform-plot, > .spectrum-analyzer
          flex 1

  &.selected .component-wrapper
    border-color #4a9eff
    box-shadow 0 0 0 2px rgba(74, 158, 255, 0.5)
</style>
