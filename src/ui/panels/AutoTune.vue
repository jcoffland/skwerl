<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost  from '../panelHost.js'
import PanelView  from '../PanelView.vue'
import PanelCtrl  from '../PanelCtrl.vue'
import PanelCtrls from '../PanelCtrls.vue'


// An Auto Tune at panel size: the trace over everything, and the controls in
// the order a part is set up, along a bar that wraps.
//
// The face has to build the same controls DOWNWARDS -- three cells is all the
// width there is, so the stack costs the trace two thirds of the box.  Here
// there is room, so the same elements go along instead and the trace gets
// almost all of it.  That is the whole difference between the two, and it is a
// difference of CSS: the face restates none of it, and this restates none of
// the face (no ranges, no labels, no widgets -- see PanelCtrl).
//
// The bar wraps at whatever width the panel has, which is what a face could
// never do: a face is a fixed-aspect canvas, and this is a page.
export default {
  name:       'AutoTunePanel',
  components: {PanelView, PanelCtrl, PanelCtrls},
  mixins:     [panelHost],

  // A toolbar over a picture: 47px of bar and the 80px every panel picture
  // floors at.  The HOST scrolls below that -- a panel that scrolls inside
  // a panel that scrolls is two scrollbars for one panel (see
  // PanelStack.floor, PanelSlot.floor).
  panelMin:   130,
  panelIcon:  'fa-music',


  // In the order a part is set up: the range the detector is given, then where
  // the correction aims, then how it gets there, then what it sounds like.
  computed: {
    groups() {
      return [
        ['min', 'max'],
        ['scale', 'root', 'mode'],
        ['transpose', 'ref', 'track'],
        ['lock', 'hold', 'flex', 'center', 'vibrato'],
        ['amount', 'retune', 'mix'],
      ]
    },
  },
}
</script>


<template lang="pug">
.at-panel
  PanelView.at-trace(name="trace")

  .at-bar
    PanelView.at-keys(kind="notemask")

    PanelCtrls.at-group(v-if="!nested", v-for="(g, i) in groups",
      :key="i", :only="g")
</template>


<style lang="stylus">
.at-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // NOT a scroll container: the host is (see PanelSlot, PanelStack)
  overflow hidden

  // A floor under it, because the bar below wraps: five groups of knobs and a
  // keyboard come to two or three rows in a narrow panel, and `flex 1` against
  // that took the trace to nothing.  The panel scrolls instead.
  .at-trace
    flex 1 0 160px
    min-height 80px

  .at-bar
    flex none
    display flex
    flex-wrap wrap
    align-items flex-end
    gap 6px 14px
    padding 6px 10px
    background #141414
    border-top 1px solid #333

  // The keys are square at one size wherever they are shown -- a keyboard given
  // a whole row to stretch across is not a keyboard
  .at-keys
    flex 0 0 auto
    width 186px
    height 58px

  // A group stays one block: the point of the grouping is that these belong
  // together, so the wrap goes between groups and never through one
  .at-group
    flex none
    align-items flex-end

    .pcs-one.tall
      height 58px
</style>
