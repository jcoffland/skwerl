<script>
import Select from '../components/Select.vue'
import {elSpec, specChoices} from '../components/uiElement.js'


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
    spec() {return elSpec(this.config, this.ui)},


    // A face element may offer a subset of the port's choices (see elSpec).  It
    // still sends a real choice, so the port is none the wiser.  A stepped
    // range enumerates its own, which is what a root note picker is.
    choices()       {return specChoices(this.spec)},
    defaultChoice() {return this.choices[0]},


    // What the values are called: the port's own names for them, which a set
    // brings with it (see engine/enums.js), under this element's remap of them
    labels() {
      const {labels} = this.spec
      return labels || this.ui.labels ? {...labels, ...this.ui.labels} : null
    },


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
Select(:modelValue="value", :choices="choices", :labels="labels",
  :style="style", @change="onChange")
</template>

<style lang="stylus" scoped>
</style>
