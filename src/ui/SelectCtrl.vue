<script>
import Select   from '../components/Select.vue'
import {elSpec} from '../components/uiElement.js'


export default {
  name: 'SelectCtrl',
  ctrl:      true,
  components: {Select},


  props: {
    compID: {type: String},
    port:   {type: String},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {value: ''}},


  watch: {
    'config.value'(value) {this.value = value}
  },


  computed: {
    // A face element may offer a subset of the port's choices (see elSpec).  It
    // still sends a real choice, so the port is none the wiser.
    choices()       {return elSpec(this.config, this.ui).choices ?? []},
    defaultChoice() {return this.choices[0]},


    // An element may own the color of its control (see Select.vue)
    style() {return this.ui.color ? {'--sel-color': this.ui.color} : {}},
  },


  mounted() {
    this.value = this.config.value || this.defaultChoice
  },


  methods: {
    onChange(value) {
      const start = this.value
      const end   = value

      if (start != end) {
        const data = {id: this.compID, port: this.port, start, end}
        this.$root.command('set-value', data)
      }
    }
  }
}
</script>

<template lang="pug">
Select(:modelValue="value", :choices="choices", :labels="ui.labels",
  :style="style", @change="onChange")
</template>

<style lang="stylus" scoped>
</style>
