<script>
import KnobCtrl         from '../ui/KnobCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'


export default {
  name: 'GridComponent',
  components: {KnobCtrl, SignalPlot, SpectrumAnalyzer, WaveformPlot},


  props: {
    id:         {type: String,  required: true},
    comp:       {type: Object,  required: true},
    gridSize:   {type: Number,  default:  80},
    isSelected: {type: Boolean, default:  false},
    snapPort:   {type: Object,  default:  null}
  },


  computed: {
    style() {
      return {
        left:   `${this.comp.x      * this.gridSize}px`,
        top:    `${this.comp.y      * this.gridSize}px`,
        width:  `${this.comp.width  * this.gridSize}px`,
        height: `${this.comp.height * this.gridSize}px`
      }
    },
  },


  methods: {
    startMove(e)            {this.$emit('start-move', this.id, e)},
    startPort(port, out, e) {this.$emit('start-port', this.id, port, out, e)},
    endPort  (port, out, e) {this.$emit('end-port',   this.id, port, out, e)},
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


    isPortSnapped(portId, isOutput) {
      if (!this.snapPort) return false
      return this.snapPort.port === portId && this.snapPort.out === isOutput
    },
  }
}
</script>


<template lang="pug">
.grid-component(:style="style", :class="{selected: isSelected}")
  .component-wrapper(@mousedown="startMove")
    .component-title {{comp.type}}

    .component-body
      .ports-container.inputs
        template(v-for="[id, config, index] in getPorts(comp.inputs)")
          .port(:class="['port-' + config.kind, {snapped: isPortSnapped(id, false)}]", :title="id",
            :style="{top: `${(index + 1) * 16}px`, left: '2px'}",
            @mousedown.stop="startPort(id, false, $event)",
            @mouseup.stop="endPort(id, false, $event)")

      .component-content
        template(v-for="(config, port) in (comp.state || {})")
          signal-plot(v-if="config.kind == 'signal'", :config="config")
          spectrum-analyzer(v-if="config.kind == 'fft'", :config="config")
          waveform-plot(v-if="config.kind == 'waveform'", :config="config")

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
          .port(:class="['port-' + config.kind, {snapped: isPortSnapped(id, true)}]", :title="id"
            :style="{top: `${(index + 1) * 16}px`, right: '2px'}",
            @mousedown.stop="startPort(id, true, $event)",
            @mouseup.stop="endPort(id, true, $event)")
</template>


<style lang="stylus">
.grid-component
  position absolute
  display flex
  overflow hidden
  padding 2px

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
        padding 8px
        overflow hidden
        align-items center
        justify-content space-between
        gap 4px

  &.selected .component-wrapper
    border-color #4a9eff
    box-shadow 0 0 0 2px rgba(74, 158, 255, 0.5)
</style>
