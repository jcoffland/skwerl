<script>
export default {
  name: 'StatusBar',


  props: {
    message: {type: String, default: 'Ready'}
  }
}
</script>


<template lang="pug">
.status-bar
  .status-message {{ message }}
</template>


<style lang="stylus">
.status-bar
  height 24px
  background #2a2a2a
  border-top 1px solid #3a3a3a
  display flex
  align-items center
  padding 0 12px
  font-size 12px
  color #aaa
  user-select none

  .status-message
    flex 1
</style>
