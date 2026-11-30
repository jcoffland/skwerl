<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost  from '../panelHost.js'
import PanelView  from '../PanelView.vue'
import PanelCtrls from '../PanelCtrls.vue'
import PanelFile  from '../PanelFile.vue'
import BankTools  from '../BankTools.vue'
import editHost   from '../editHost.js'
import sampleBanks from '../kinds/sample/sampleBanks.js'
import BanksDialog from '../../components/BanksDialog.vue'


// A Convolution Reverb at panel size: the impulse across the whole panel with
// the region that trims it, the controls in a bar under it as every other panel
// has them, and a strip above for loading one.
//
// The trim is why this file exists.  `start` and `end` have no knobs -- marking
// the region out IS setting them -- and a region needs room to place an edge,
// so the face declares no range and this adds one through PanelView's override.
// That leaves the face plot a plain display, whose click reaches the grid and
// opens this, instead of being swallowed by a drag it has no room for (see
// audio/ConvolutionReverb.js).
//
// The impulses are BANKS, and what is shown and opened into is the bank on
// show.
export default {
  name:       'ConvolutionReverbPanel',
  components: {PanelView, PanelCtrls, PanelFile, BankTools, BanksDialog},
  mixins:     [panelHost, editHost, sampleBanks],

  // A toolbar over a picture: 47px of bar and the 80px every panel picture
  // floors at.  The HOST scrolls below that -- a panel that scrolls inside
  // a panel that scrolls is two scrollbars for one panel (see
  // PanelStack.floor, PanelSlot.floor).
  panelMin:   130,
  panelIcon:  'fa-file-audio-o',


  computed: {
    // What is loaded into the bank on show.  The element's bag is the
    // component's own here -- this panel is a class's, so there is no leaf
    // between them (see elValue).
    loaded() {return this.bank.name || 'No impulse response'},

    at() {return ['data']},
    mediaPlace() {return 'impulse'},        // the face's `browse`

    // Added here and not on the face; see above
    trim() {return {range: ['start', 'end']}},
  },


  methods: {
    // The plot's own gallery.  A loader here would be a second copy of
    // browsing, auditioning and committing a sample, so the toolbar drives the
    // view it is a toolbar FOR (see SampleFace.browse).
    browse() {this.$refs.plot?.$refs?.view?.browse()},
  },
}
</script>


<template lang="pug">
.cr-panel
  //- Open first, as on every panel toolbar (see ui/PanelFile.vue).  Open ALONE:
  //- an impulse response is loaded into this component, never written out of it.
  .cr-tools.panel-bar
    PanelFile(:save="false", openTitle="Load an impulse response",
      @open="browse")
    span.pb-rule
    BankTools(:count="banks.length", :shown="onShow",
      :help="'ui/ConvolutionReverbPanel:part.banks'", @bank="setBank",
      @add="addBank", @del="delBank", @clear="clearBanks", @manage="managing = true")

    .cr-name(:title="loaded") {{loaded}}

  PanelView.cr-view(ref="plot", name="waveform", :ui="trim")

  PanelCtrls.cr-bar(v-if="!nested")
  BanksDialog(v-if="managing", :host="this", @close="managing = false")
</template>


<style lang="stylus">
.cr-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // NOT a scroll container: the host is (see PanelSlot, PanelStack)
  overflow hidden

  // A floor under the plot: the bar below wraps on a narrow panel, and `flex 1`
  // against two rows of it took the wave to nothing (see PanelStack, same sum)
  .cr-view
    flex 1 0 160px
    min-height 80px

  // What loading is reached from, above the wave it loads into.  Its own layout;
  // the button on it is the bar's (see `.panel-bar`).
  .cr-tools
    gap 10px
    padding 6px 10px
    border-bottom 1px solid #333

  // Off to the right, and the first thing to give way: it takes the slack the
  // button does not want, so a long name ellipsizes instead of pushing anything
  .cr-name
    flex 1 1 auto
    min-width 0
    text-align right
    overflow hidden
    text-overflow ellipsis
    white-space nowrap
    color #ccc
    font-size 12px

  // Under the wave, where every other panel puts them
  .cr-bar
    flex none
    flex-wrap wrap
    align-items center
    gap 6px 12px
    padding 6px 10px
    background #141414
    border-top 1px solid #333
</style>
