<script>
export default {
  name: 'Icon',
  props: {ui: {type: Object,  default: {}}}
}
</script>


<template lang="pug">
component.ui-icon(:is="`${ui.name}Icon`", :size="ui.size ?? 36")
</template>


<style lang="stylus" scoped>
</style>