<script>
import {resolveDynamicComponent} from 'vue'


export default {
  name: 'Icon',
  props: {ui: {type: Object, default: {}}},


  computed: {
    name() {return this.ui.icon ?? this.ui.name},
    comp() {return `${this.name}Icon`},
  },


  data() {
    return {
      isFA: true
    }
  },


  mounted() {
    const resolved = resolveDynamicComponent(this.comp)
    this.isFA = typeof resolved == 'string'
  }
}
</script>


<template lang="pug">
.ui-icon.fa(v-if="isFA", :class="`fa-${name}`")
component.ui-icon(v-else, :is="comp")
</template>


<style lang="stylus" scoped>
</style>