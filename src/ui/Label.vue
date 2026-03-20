<script>
export default {
  name: 'Label',
  props: {ui: {type: Object,  default: {}}}
}
</script>


<template lang="pug">
.ui-label(:style="{textAlign: ui.align ?? 'right'}") {{ui.text}}
</template>


<style lang="stylus" scoped>
.ui-label
  display block
  font-size 11pt
</style>