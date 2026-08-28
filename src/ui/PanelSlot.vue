<script>
import panelHost   from './panelHost.js'
import {panelFor}  from './panels/index.js'


// What the bottom panel draws for whatever claimed it.
//
// Which panel that is comes from `panelFor` and nowhere else: this used to
// answer the question a second time, with its own copy of the rule, and the two
// drifted -- the generic fallback was resolved by one and never rendered by the
// other, so every class without a file of its own lost its controls.
//
// The host either way, so a panel's helpers read the component from one place
// (see panelHost.js).
export default {
  name:   'PanelSlot',
  mixins: [panelHost],


  computed: {view() {return panelFor(this.comp, this.ui)}},
}
</script>


<template lang="pug">
.panel-slot
  component(v-if="view", :is="view", :id="id", :comp="comp", :ui="ui")
</template>


<style lang="stylus">
.panel-slot
  display flex
  flex 1 1 auto
  min-width 0
  min-height 0
  position relative

  // A definite box for whatever goes in it.  Every canvas view in the app sizes
  // itself from clientWidth/clientHeight, and `height: 100%` inside an
  // auto-height flex item is not a height -- the canvas then collapses to its
  // attribute size, or to nothing.  A positioned wrapper with absolute children
  // is a real box, and that is what the old PanelFace gave them by laying
  // everything out in px.

  > *
    position absolute
    inset 0
</style>
