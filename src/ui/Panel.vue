<script>
// A filled area on a face, for setting one part of a component apart from the
// rest -- a console's master strip from its channels.  Draws nothing but a
// background, takes no pointer, and binds nothing, so it is only ever what it
// looks like.  Put it before what sits on it: a face draws in order.
export default {
  name: 'Panel',

  props: {
    ui: {type: Object, default: {}},
  },


  computed: {
    style() {
      return {
        background:   this.ui.color  ?? 'rgba(255, 255, 255, 0.06)',
        borderRadius: `${this.ui.radius ?? 3}px`,
        border:       this.ui.border ? `1px solid ${this.ui.border}` : undefined,
      }
    },
  }
}
</script>


<template lang="pug">
.ui-panel(:style="style")
</template>


<style lang="stylus" scoped>
.ui-panel
  width 100%
  height 100%
  pointer-events none
</style>
