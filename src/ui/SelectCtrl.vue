<script>
export default {
  name: 'SelectCtrl',
  emits: ['change'],


  props: {
    compID: {type: String},
    port:   {type: String},
    config: {type: Object,  default: {}},
  },


  data() {
    return {value: this.defaultChoice}
  },


  watch: {
    'config.value'(value) {this.value = value}
  },


  computed: {
    defaultChoice() {return this.config?.choices?.[0]}
  },


  mounted() {
    this.value = this.config.value || this.defaultChoice
  },


  methods: {
    onChange(e) {
      const start = this.config.value
      const end   = e.target.value
      const data  = {id: this.compID, port: this.port, start, end}
      this.$root.command('set-value', data)
    }
  }
}
</script>


<template lang="pug">
.select-ctrl
  select(@change="onChange", @mousedown.stop="")
    option(v-for="(choice, index) in config.choices", :value="choice",
      :selected="choice == config.value") {{choice}}
</template>


<style lang="stylus" scoped>
.select-ctrl
  visibility visible
</style>