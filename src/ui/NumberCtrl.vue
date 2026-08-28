<script>
import BaseCtrl from './BaseCtrl.vue'


export default {
  name:    'NumberCtrl',
  ctrl:      true,
  extends: BaseCtrl,


  data() {
    return {
      klass:  'number-ctrl',
      canMod: false,   // nowhere to draw a modulation range, so it sets none
    }
  },


  computed: {
    style() {
      return {
        textAlign: this.ui.align ?? 'right',
        fontSize:  this.ui.fontSize ?? '11pt',
      }
    }
  }
}
</script>


<template lang="pug">
span(:style="style") {{display}}
</template>


<style lang="stylus" scoped>
.number-ctrl
  flex 1
  display flex

  span
    flex 1
    cursor pointer

  .base-ctrl-label
    display none
</style>