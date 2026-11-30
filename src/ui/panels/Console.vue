<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost   from '../panelHost.js'
import PanelView   from '../PanelView.vue'
import PanelCtrl   from '../PanelCtrl.vue'
import {growCount} from '../../engine/grow.js'


// A Console at panel size: a row of channel strips with the master at the end.
//
// The face has to lay these out in grid CELLS, because a face is a fixed-aspect
// canvas that a compound can be built out of.  A mixer wants neither: a strip
// is a strip wide however wide the window is, and every pixel of height past
// the labels belongs to the faders.  That is a flex row of flex columns, and
// this says it in six lines of CSS instead of `fit` and `stretch` -- two keys
// that existed for this component alone.
//
// Every control is the component's own element, so the widgets, ranges, labels
// and MIDI mappings are the face's and are not restated here (see PanelCtrl).
export default {
  name:       'ConsolePanel',
  components: {PanelView, PanelCtrl},
  mixins:     [panelHost],
  panelIcon:  'fa-sliders',


  computed: {
    // A strip is named by its index -- `gain0`, `level0` -- which is what lets
    // this build the columns without reading any geometry (see engine/strips.js)
    strips() {
      const out = []

      for (let i = 0; i < growCount(this.comp); i++)
        out.push({key: i, level: `level${i}`, gain: `gain${i}`,
          pan: `pan${i}`, enable: `enable${i}`, solo: `solo${i}`,
          label: this.labelEl(i)})

      // The master is not a strip: it is there whatever the count is
      out.push({key: 'main', level: 'level', gain: 'gain', main: true})

      return out
    },
  },


  methods: {
    // The name field is bound to one entry of a list rather than to a port, so
    // it is addressed as the element it is (see uiElement.elPath)
    labelEl(i) {
      return (this.comp.ui || []).find(e => e.ui == 'text' && e.index == i)
    },
  },
}
</script>


<template lang="pug">
.console-panel
  .cn-strip(v-for="s in strips", :key="s.key", :class="{main: s.main}")
    //- The fader rides its own meter, so it reads against what it is doing
    .cn-band
      PanelView.cn-meter(:name="s.level")
      PanelCtrl.cn-fader(:port="s.gain", :ui="{orient: 'v', label: ' '}")

    //- The master has no pan and no switches, but it keeps their rows: without
    //- them its fader would be longer than every channel's, and a mixer whose
    //- master does not line up cannot be read against them
    PanelCtrl.cn-pan(v-if="s.pan", :port="s.pan", :ui="{label: ' '}")
    .cn-pan(v-else)

    .cn-buttons
      template(v-if="s.enable")
        PanelCtrl(:port="s.enable")
        PanelCtrl(:port="s.solo")
      template(v-else)
        .cn-blank
        .cn-blank

    //- The face only shows the name; here is where it is typed
    PanelView.cn-name(v-if="s.label", :el="s.label", :ui="{readonly: false}")
    .cn-name.cn-main(v-else) MAIN
</template>


<style lang="stylus">
.console-panel
  display flex
  flex 1
  min-height 0
  min-width 0
  gap 6px
  padding 8px
  overflow-x auto
  // Centred rather than packed left: a mixer with three channels in a panel a
  // screen wide reads as a mixer, not as something that came loose.  `safe`
  // because centring alone puts the overflow of a wide one out of reach of the
  // scrollbar on both sides.
  justify-content center
  justify-content safe center

  // A strip gives up width before the panel scrolls, down to about a third of
  // what it would like
  .cn-strip
    flex 0 1 64px
    min-width 22px
    display flex
    flex-direction column
    gap 4px
    min-height 0

    // Directly past the last channel, as it is on the face -- not shoved to the
    // far side of a wide panel, where it reads as belonging to nothing.  Its
    // tint is drawn behind it rather than around it: a border and a padding
    // would make the master's fader a different length from the channels',
    // and a mixer whose master does not line up is unreadable.
    &.main
      background rgba(120, 150, 210, 0.13)
      border-radius 3px

    // All the height there is, which is the point of a mixer in a panel
    .cn-band
      position relative
      flex 1
      min-height 60px
      overflow hidden

      .cn-meter, .cn-fader
        position absolute
        inset 0

    .cn-pan
      flex 0 0 24px

    // Side by side where the strip has room for both, one above the other where
    // it has not.  Every strip is as wide as every other, so they all wrap
    // together, and the master's blanks keep its fader the channels' length.
    .cn-buttons
      flex 0 0 auto
      display flex
      flex-wrap wrap
      gap 2px

      > *
        flex 1 1 14px
        height 14px

      // A button keeps itself 30px square anywhere else (see ButtonCtrl)
      .button-ctrl
        width 100%
        height 100%
        min-width 0
        min-height 0
        font-size 9px

        .ui-icon
          width 10px
          height 10px

    .cn-name
      flex 0 0 20px
      min-height 0

    .cn-main
      display flex
      align-items center
      justify-content center
      font-size 8pt
      color #9ab
</style>
