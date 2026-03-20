<script>
import LevelMeter from '../components/LevelMeter.vue'


export default {
  name: 'Meter',
  components: {LevelMeter},


  props: {
    config: {type: Object,  default: {}},
    ui:     {type: Object,  default: {}},
    comp:   {type: Object},
  },


  computed: {
    segs() {return 16 * this.comp.height}
  },


  data() {
    return {left: 0, right: 0}
  },


  mounted() {
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
  },


  unmounted() {
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
  },


  methods: {
    update(current, target) {
      target = Math.max(0, Math.min(1, target))
      const r = 0.05
      if (current < target + r) return target
      return current - r
    },


    onMessage(msg) {
      this.left  = this.update(this.left,  msg.data[0])
      this.right = this.update(this.right, msg.data[1])
    }
  }
}
</script>


<template lang="pug">
.meter-ui
  LevelMeter(:value="left",  :log="ui.log", :gap="ui.gap", :segs="segs")
  LevelMeter(:value="right", :log="ui.log", :gap="ui.gap", :segs="segs")
</template>


<style lang="stylus">
.meter-ui
  flex 1
  display flex
  height 100%
  min-height 0
  gap 1px
  background #000

  .level-meter
    flex 1
    min-height 0
    width 100%

    .percent
      display none
</style>