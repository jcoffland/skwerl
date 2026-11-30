<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PanelCtrl          from './PanelCtrl.vue'
import uiKinds            from './uiKinds.js'
import {elPort, elConfig} from '../components/uiElement.js'


// The host component's controls, all of them, as it declares them.  A panel
// that wants the lot -- down a side, along a bar -- says so in one tag; a panel
// that wants them arranged names each with `<PanelCtrl>` and leaves this alone.
//
// What counts as a control is what the WIDGET says it is -- `ctrl: true` in its
// own options, the same way a view says `panel: true` (see uiKinds.js).  It used
// to be a list of kind names here, which is a second place to remember: add a
// widget and the bar silently left it out.
//
// Each one carries its kind as a class, so how a knob and a name field want to
// be sized in a bar is said once, in the CSS below, and not in a second list up
// here either.
//
// A port with no element of its own is still not one -- a class puts what it
// wants driven on its face, and a panel showing every port would show its wires
// as knobs.
//
// NOT "and a value already set": a port that has only its default has never been
// touched, which is the normal state of most of them.  Testing for one emptied
// the bar of every class whose knobs were where the class left them (an ADSR's
// four times, to name the one that showed it).
export default {
  name:       'PanelCtrls',
  components: {PanelCtrl},
  inject:     {panelHost: {default: null}},


  props: {
    only: {type: Array, default: null},   // these, in this order, instead
  },


  computed: {
    ctrls() {
      const comp = this.panelHost?.comp
      const ui   = comp?.ui || []
      const els  = this.only
        ? this.only.map(p => ui.find(e => elPort(e) == p)).filter(Boolean)
        : ui.filter(e => e.input && uiKinds[e.ui]?.ctrl &&
          !!elConfig(comp, e))

      return els.map(e => ({port: elPort(e), class: `${e.ui}-widget`}))
    },
  },
}
</script>


<template lang="pug">
//- Nothing at all where the component drives nothing -- an analyzer is its
//- spectrum.  Stated here rather than left to `:empty` on the box around it: an
//- empty `v-for` still leaves Vue's fragment anchors behind, and whether those
//- count as children is the browser's business, not ours.
.panel-ctrls(v-if="ctrls.length")
  PanelCtrl.pcs-one(v-for="c in ctrls", :key="c.port", :port="c.port",
    :class="c.class")
</template>


<style lang="stylus">
.panel-ctrls
  display flex
  gap 6px
  min-width 0
  min-height 0
  justify-content center

  .pcs-one
    flex 0 0 auto
    width 44px
    height 30px

    &.knob-widget, &.fader-widget
      height 50px

    // A name is not a knob: 44px of a scale name or a play mode is unreadable,
    // and 70px still clipped most of them -- a filter type reads `Low-pass
    // 12dB`, which is the longest of them and what this is measured against.
    // The bar wraps, so a wide one costs a row and not a truncation.
    &.select-widget, &.text-widget
      width 120px
      height 24px
</style>
