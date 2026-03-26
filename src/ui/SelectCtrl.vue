<script>
import Select from '../components/Select.vue'


export default {
  name: 'SelectCtrl',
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
    choices()       {return this.config.choices ?? []},
    defaultChoice() {return this.choices[0]}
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
  @change="onChange")
</template>

<style lang="stylus" scoped>
</style>
