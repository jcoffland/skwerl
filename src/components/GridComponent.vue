<script>
import KnobCtrl         from '../ui/KnobCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'


export default {
  name: 'GridComponent',
  components: {
    KnobCtrl, ButtonCtrl, SignalPlot, SpectrumAnalyzer, WaveformPlot},


  props: {
    id:           {type: String,   default:  ''},
    comp:         {type: Object,   required: true},
    gridSize:     {type: Number,   default:  80},
    isSelected:   {type: Boolean,  default:  false},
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
      return Object.entries(ports || {}).map(([id, config], index) => {
        return [id, config, index]
      })
    },


    endChange(port, change) {
      if (change.start != change.end)
        this.command('set-value', {id: this.id, port, ...change})
    },


    endModChange(port, change) {
      if (change.start != change.end)
        this.command('set-value', {id: this.id, port, key: 'mod', ...change})
    },


    enumChange(port, value) {
      const start = this.comp.inputs[port].value
      this.command('set-value', {id: this.id, port, start, end: value})
    },


    isPortActive(port, out) {
      const fn = this.$parent.isPortActive
      if (fn) return fn({id: this.id, port, out})
    },


    getPortClass(port, config, out) {
      const active = this.isPortActive(port, out)
      return ['port-' + config.type, {active: active}]
    },


    getPortStyle(config, index, out) {
      return {
        top: `${(index + 1) * 16}px`,
        [out ? 'right' : 'left']: '4px',
        borderColor: config.color
      }
    },


    canResize()     {return this.comp.resize != undefined},
    startResize(e)  {this.$emit('start-resize', this.id, e)},


    getMarkers(comp) {
      const markers = []
      const pretrig = comp.inputs.pretrig?.value
      const level   = comp.inputs.level?.value

      if (pretrig) markers.push({vertical: true,  value: pretrig})
      if (level) {
        const value = level * 0.5 + 0.5
        markers.push({vertical: false, value})
      }

      return markers
    },


    buttonChange(config, port, value) {
      const start = value ? 0 : 1
      const end   = value
      this.command('set-value', {id: this.id, port, start, end})
    }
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
            :style="getPortStyle(config, index, false)")

      .component-content
        .component-views
          template(v-for="(config, port) in (comp.state || {})")
            signal-plot(v-if="config.ui == 'sigplot'", :config="config")
            spectrum-analyzer(v-if="config.ui == 'fft'", :config="config")
            waveform-plot(v-if="config.ui == 'waveform'", :config="config",
              :markers="getMarkers(comp)")

        .component-ctrls
          template(v-for="(config, port) in (comp.inputs || {})")
            knob-ctrl(v-if="config.ui == 'knob'", :config="config",
              :title="port", :showMod="isPortActive(port, false)",
              @change="send(config._index, $event)",
              @end-change="endChange(port, $event)",
              @mod-change="send(config._modIndex, $event)",
              @end-mod-change="endModChange(port, $event)")

            button-ctrl(v-if="config.ui == 'button'", :config="config",
              @change="buttonChange(config, port, $event)")

            div(v-if="config.ui == 'select'")
              select(@change="enumChange(port, $event.target.value)",
                @mousedown.stop="")
                option(v-for="(choice, index) in config.choices", :value="choice",
                  :selected="choice == config.value") {{choice}}

      .ports-container.outputs
        template(v-for="[id, config, index] in getPorts(comp.outputs)")
          .port(:class="getPortClass(id, config, true)", :title="id",
            :style="getPortStyle(config, index, true)")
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
      font-size 12px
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

          &.active
            opacity 1
            background #ffd700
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
    box-shadow 0 0 0 2px rgba(#4a9Eff, 0.6)
</style>
