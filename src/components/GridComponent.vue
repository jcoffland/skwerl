<script>
import KnobCtrl    from '../ui/KnobCtrl.vue'
import SignalPlot  from '../ui/SignalPlot.vue'


export default {
  name: 'GridComponent',
  components: {KnobCtrl, SignalPlot},


  props: {
    id:         {type: String,  required: true},
    comp:       {type: Object,  required: true},
    gridSize:   {type: Number,  default:  80},
    isSelected: {type: Boolean, default:  false}
  },


  computed: {
    componentStyle() {
      return {
        left:   `${this.comp.x      * this.gridSize}px`,
        top:    `${this.comp.y      * this.gridSize}px`,
        width:  `${this.comp.width  * this.gridSize}px`,
        height: `${this.comp.height * this.gridSize}px`
      }
    }
  },


  methods: {
    startMove(e) {this.$emit('start-move', this.id, e)},


    startPortDrag(port, e) {
      const portRect   = e.target.getBoundingClientRect()
      const canvasRect =
        this.$el.closest('.grid-canvas').getBoundingClientRect()
      const container  = this.$el.closest('.grid-container')

      const x = portRect.left - canvasRect.left + portRect.width / 2 +
        container.scrollLeft
      const y = portRect.top - canvasRect.top + portRect.height / 2 +
        container.scrollTop

      this.$emit('port-drag-start', {...port, componentId: this.id}, {x, y})
    },


    endPortDrag(port, e) {
      const portRect   = e.target.getBoundingClientRect()
      const canvasRect =
        this.$el.closest('.grid-canvas').getBoundingClientRect()
      const container  = this.$el.closest('.grid-container')

      const x = portRect.left - canvasRect.left + portRect.width / 2 +
        container.scrollLeft
      const y = portRect.top - canvasRect.top + portRect.height / 2 +
        container.scrollTop

      this.$emit('port-drag-end', {...port, componentId: this.id}, {x, y})
    },


    send(index, value) {this.$root.engine.sendValue(index, value)},
  }
}
</script>


<template lang="pug">
.grid-component(:style="componentStyle", :class="{selected: isSelected}")
  .component-header(@mousedown="startMove")
    .component-title {{comp.type}}

  .component-body
    .ports-container.inputs
      template(v-for="(port, id) in (comp.inputs || {})")
        .port(v-if="port.kind != 'control'",
          :class="`port-${port.kind}`", :title="port.label || id",
          @mousedown.stop="startPortDrag(port, $event)",
          @mouseup.stop="endPortDrag(port, $event)")

    .component-content
      template(v-for="(config, port) in (comp.inputs || {})")
        knob-ctrl(v-if="config.kind == 'control'", :config="config",
          @change="send(config.index, $event)")

        div(v-if="config.kind == 'enum'")
          select(@change="send(config.index, $event.target.value)")
            option(v-for="(choice, index) in config.choices", :value="index",
              :selected="choice == config.value") {{choice}}

    .ports-container.outputs
      template(v-for="(port, id) in (comp.outputs || {})")
        .port(v-if="port.kind != 'control'",
          :class="`port-${port.kind}`", :title="port.label || id"
          @mousedown.stop="startPortDrag(port, $event)",
          @mouseup.stop="endPortDrag(port, $event)")
</template>


<style lang="stylus">
.grid-component
  position absolute
  background #2a2a2a
  border 2px solid #3a3a3a
  border-radius 6px
  display flex
  flex-direction column
  cursor move
  transition border-color 0.2s
  overflow hidden

  &:hover
    border-color #4a9eff

  &.selected
    border-color #4a9eff
    border-width 3px
    box-shadow 0 0 0 2px rgba(74, 158, 255, 0.5)

  .component-header
    background #333
    padding 8px 10px
    display flex
    justify-content space-between
    align-items center
    border-bottom 1px solid #3a3a3a
    cursor move

    .component-title
      font-size 13px
      font-weight 600
      color #e0e0e0
      text-transform uppercase

  .component-body
    flex 1
    display flex
    position relative

    .ports-container
      display flex
      flex-direction column
      justify-content space-around
      padding 8px 0
      gap 8px

      &.inputs
        padding-left 0

      &.outputs
        padding-right 0

      .port
        width 16px
        height 16px
        border-radius 50%
        background #555
        border 2px solid #2a2a2a
        cursor pointer
        transition all 0.2s
        position relative
        z-index 10

        &:hover
          background #4a9eff
          transform scale(1.3)

        &.port-audio
          background #4ade80

        &.port-cv
          background #fbbf24

        &.port-midi
          background #f87171

        &.port-trigger
          background #a78bfa

    .inputs .port
      margin-left -9px

    .outputs .port
      margin-right -9px

    .component-content
      flex 1
      display flex
      padding 8px
      overflow hidden
      align-items center
</style>
