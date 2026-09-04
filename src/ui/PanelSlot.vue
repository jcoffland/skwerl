<script>
import panelHost   from './panelHost.js'
import {panelFor}  from './panels/index.js'
import {elPort}    from '../components/uiElement.js'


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

  // A panel that is not about the component itself says which it is: a
  // control's configuration is one (see panels/index.panelFor).
  props: {kind: {type: String, default: ''}},


  computed: {
    view() {return panelFor(this.comp, this.ui, this.kind)},

    // What the panel is OF, by the same rule the claim is keyed on: the port
    // where the element names one, and the kind of view otherwise.  Two knobs
    // on one component are both `knob`, so without the port a config panel
    // opened over another was the same instance holding the first port's
    // mirrors (see panels/index.openPanel).
    subject() {return (this.ui && elPort(this.ui)) ?? this.ui?.ui},
  },
}
</script>


<template lang="pug">
//- KEYED by what claimed the panel, which is per component and per element (see
//- panels/index.openPanel).  Without it Vue reuses one instance across two
//- components of the same class -- the same `:is`, so it patches the props and
//- nothing mounts or unmounts -- and a panel that keeps session state then
//- carries the first component's into the second: the frame editor's `opened`
//- shapes, which are what leaving it commits an inverse from (see
//- ui/FrameEditor.beforeUnmount).
.panel-slot
  component(v-if="view", :is="view", :key="id + ':' + subject",
    :id="id", :comp="comp", :ui="ui")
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
