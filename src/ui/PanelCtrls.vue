<script>
import PanelCtrl          from './PanelCtrl.vue'
import {elPort, elConfig} from '../components/uiElement.js'


// The host component's controls, all of them, as it declares them.  A panel
// that wants the lot -- down a side, along a bar -- says so in one tag; a panel
// that wants them arranged names each with `<PanelCtrl>` and leaves this alone.
//
// What counts as a control is what the FACE draws as one: a port with an
// element of a kind you turn, type in or press.  A port with no element of its
// own is not one -- a class puts what it wants driven on its face, and a panel
// showing every port would show its wires as knobs.
//
// NOT "and a value already set": a port that has only its default has never
// been touched, which is the normal state of most of them.  Testing for one
// emptied the bar of every class whose knobs were where the class left them
// (an ADSR's four times, to name the one that showed it).
const WIDGETS = ['knob', 'fader', 'number', 'select', 'button', 'text']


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
        : ui.filter(e => e.input && WIDGETS.includes(e.ui) &&
          !!elConfig(comp, e))

      return els.map(e => ({port: elPort(e), class: `${e.ui}-widget`}))
    },
  },
}
</script>


<template lang="pug">
.panel-ctrls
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

    // A name is not a knob: 44px of a scale name or a play mode is unreadable
    &.select-widget, &.text-widget
      width 70px
      height 24px
</style>
