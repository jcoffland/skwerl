<script>
// The message on the left, the breadcrumb on the right (see App.vue).  The
// breadcrumb is where you are, which belongs with the status rather than in a
// bar of its own between the toolbar and the graph.
export default {
  name: 'StatusBar',


  props: {
    message: {type: String, default: 'Ready'}
  }
}
</script>


<template lang="pug">
.status-bar(v-help)
  .status-message(v-help="'part.message'") {{ message }}
  slot
</template>


<style lang="stylus">
.status-bar
  height 24px
  background #2e2e2e
  border-top 1px solid #3a3a3a
  display flex
  align-items center
  padding 0 12px
  font-size 12px
  color #aaa

  .status-message
    flex 1
    overflow hidden
    white-space nowrap
    text-overflow ellipsis
</style>
