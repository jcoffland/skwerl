<script>
import Label from './Label.vue'


export default {
  name: 'ValueDisplay',
  components: {Label},


  props: {
    compID: {type: String},
    comp:   {type: Object},
    config: {type: Object},
    ui:     {type: Object, default: {}}
  },


  watch: {
    'comp.inputs.format.value'(value) {this._format = value},
  },


  computed: {
    format() {
      switch (this._format) {
      case 'Hz': return 'freq'
      case '%':  return 'percent'
      case '♫':  return 'note'
      case 'st': return 'semitones'
      case '⏰︎': return 'duration'
      default:   return 'float'
      }
    },


    formatter() {return this.$fmts[this.format]},
    text()      {return this.formatter.format(this.value)},
    vUI()       {return Object.assign({text: this.text}, this.ui)},
  },


  data() {
    return {
      _format: '',
      value: 0
    }
  },


  mounted() {
    this._format = this.comp.inputs.format.value
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
  },


  unmounted() {
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
  },


  methods: {
    onMessage(msg) {this.value = msg.data[0]}
  }
}
</script>


<template lang="pug">
.value-display(:style="{fontSize: ui.fontSize ?? '10pt'}")
  component(is="Label", :ui="vUI")
</template>


<style lang="stylus" scoped>
.value-display
  flex 1
  display flex
  flex-direction column
  gap 2px

  .ui-label
    flex 1
</style>