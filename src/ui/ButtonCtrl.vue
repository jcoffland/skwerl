<script>
import Icon    from './Icon.vue'
import MsgType from '../engine/MsgType.js'


export default {
  name: 'ButtonCtrl',
  emits: ['change'],
  components: {Icon},


  props: {
    compID: {type: String},
    port:   {type: String},
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
  },


  data() {
    return {value: 0}
  },


  watch: {
    'config.value'(value) {this.value = value}
  },


  mounted() {
    this.value = this.config.value || 0
  },


  methods: {
    onClick() {
      if (this.ui.momentary) {
        this.$root.engine.sendMsg(MsgType.PULSE, this.config._index, 1)
        this.value = 1
        setTimeout(() => {this.value = 0}, 250)

      } else {
        const start = this.value
        this.value  = this.value ? 0 : 1
        const end   = this.value
        const data  = {id: this.compID, port: this.port, start, end}
        this.$root.command('set-value', data)
      }
    }
  }
}
</script>


<template lang="pug">
.button-ctrl(@click.stop="onClick", @pointerdown.prevent.stop,
  :class="{active: value}")
  Icon(v-if="ui.icon", :ui="ui")
  span(v-if="!ui.icon || ui.label") {{ui.label || port}}
</template>


<style lang="stylus" scoped>
.button-ctrl
  display flex
  align-items center
  justify-content center
  gap 4px
  cursor pointer
  pointer-events auto
  min-width  30px
  min-height 30px
  height 30px
  color #888

  &:hover
    color #fff

  &.active
    color #cf0f76
</style>