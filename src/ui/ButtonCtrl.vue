<script>
export default {
  name: 'ButtonCtrl',
  emits: ['change'],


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
    toggle() {
      const start = this.value
      this.value  = this.value ? 0 : 1
      const end   = this.value
      const data  = {id: this.compID, port: this.port, start, end}
      this.$root.command('set-value', data)
    }
  }
}
</script>


<template lang="pug">
button.button-ctrl(@click.stop="toggle()", :class="{active: value}")
  span(v-if="ui.label || !ui.icon") {{ui.label || port}}
  .fa(v-if="ui.icon", :class="`fa-${ui.icon}`")
</template>


<style lang="stylus" scoped>
.button-ctrl
  cursor pointer
  min-width  30px
  min-height 30px
  height 30px
  border 3px outset #eee

  &.active
    border 3px inset #cf0f76
    background #cf0f76

  &:hover
    opacity 0.8
</style>