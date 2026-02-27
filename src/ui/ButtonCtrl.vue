<script>
export default {
  name: 'ButtonKnob',
  emits: ['change'],


  props: {
    config: {type: Object,  default: {}},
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
      this.value = this.value ? 0 : 1
      this.$emit('change', this.value)
    }
  }
}
</script>


<template lang="pug">
button.button-ctrl(@click.stop="toggle()", :class="{active: value}")
  span(v-if="config.label") {{config.label}}
  .fa(v-if="config.icon", :class="`fa-${config.icon}`")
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