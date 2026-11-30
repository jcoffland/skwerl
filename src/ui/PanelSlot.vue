<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost   from './panelHost.js'
import {panelFor}  from './panels/index.js'
import {slotKey}   from '../components/panelState.js'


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


    // How short this panel may be dragged.  80px is the common floor -- what an
    // EQ4 shrinks to and what every picture in a panel shrinks to (see
    // PanelStack) -- and a panel that needs more says so with `panelMin`: a
    // Stereo Scope is a goniometer with a correlation meter under it, so 80
    // between them leaves the picture 58.
    //
    // Here and not inside the panel, because inside is an absolutely placed
    // box: a minimum in there can only overflow it, never make it taller.
    floor() {return {minHeight: (this.view?.panelMin ?? 80) + 'px'}},

    // What the panel is OF, by the same rule the claim is keyed on: the port
    // where the element names one, and the kind of view otherwise.  Two knobs
    // on one component are both `knob`, so without the port a config panel
    // opened over another was the same instance holding the first port's
    // mirrors (see panels/index.openPanel).  The store asks by the same key
    // whether a claim replaces what is here (see panelState.claim).
    drawn() {return slotKey({id: this.id, ui: this.ui, kind: this.kind})},
  },
}
</script>


<template lang="pug">
//- KEYED by what claimed the panel, which is per component and per element (see
//- panels/index.openPanel).  Without it Vue reuses one instance across two
//- components of the same class -- the same `:is`, so it patches the props and
//- nothing mounts or unmounts -- and a panel that keeps session state then
//- carries the first component's into the second: an editor's history visit,
//- which is entered on mount over one component's scope (see ui/docEditor.js).
.panel-slot
  //- The floor is on the BOX, and the scroll is on what holds it: a minimum on
    the scroll container itself cannot scroll -- it just grows past whatever is
    above it, and the bottom panel clips (Joseph, 2026-09-10).  Same shape the
    generic panel has, where `.panel-stack` scrolls and `.ps-body` floors.
  .ps-fit(:style="floor")
    component(v-if="view", :is="view", :key="drawn",
      :id="id", :comp="comp", :ui="ui")
</template>


<style lang="stylus">
.panel-slot
  display flex
  flex 1 1 auto
  flex-direction column
  min-width 0
  min-height 0
  // Vertically only.  `overflow-y: auto` against an `overflow-x: visible`
  // computes the other axis to `auto` as well, so every one of these scroll
  // containers grew a horizontal bar the moment anything inside was a pixel
  // too wide -- two of them stacked on a Wavetable Osc (Joseph, 2026-09-10).
  // Nothing in a panel scrolls sideways: a toolbar wraps and a picture fits.
  overflow-y auto
  overflow-x hidden

  // A definite box for whatever goes in it.  Every canvas view in the app sizes
  // itself from clientWidth/clientHeight, and `height: 100%` inside an
  // auto-height flex item is not a height -- the canvas then collapses to its
  // attribute size, or to nothing.  A positioned wrapper with absolute children
  // is a real box, and that is what the old PanelFace gave them by laying
  // everything out in px.

  .ps-fit
    flex 1 0 auto
    display flex
    position relative
    min-width 0

    > *
      position absolute
      inset 0
</style>
