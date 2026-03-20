<script>
import NumberCtrl from './NumberCtrl.vue'


export default {
  name: 'Ratio',
  components: {NumberCtrl},


  props: {
    compID: {type: String},
    comp:   {type: Object},
    ui:     {type: Object, default: {}}
  },


  computed: {
    nPort()   {return this.ui.numer},
    dPort()   {return this.ui.denom},
    nConfig() {return this.comp.inputs[this.nPort]},
    dConfig() {return this.comp.inputs[this.dPort]},
    nUI()     {return Object.assign({align: 'right'}, this.ui)},
    dUI()     {return Object.assign({align: 'left'}, this.ui)},
  }
}
</script>


<template lang="pug">
.ui-ratio(:style="{fontSize: ui.fontSize ?? '10pt'}")
  NumberCtrl(:compID="compID", :ui="nUI", :port="nPort", :config="nConfig")
  | :
  NumberCtrl(:compID="compID", :ui="dUI", :port="dPort", :config="dConfig")
</template>


<style lang="stylus" scoped>
.ui-ratio
  flex 1
  display flex
  flex-direction row
  gap 2px

  .number-ctrl
    flex 1
</style>