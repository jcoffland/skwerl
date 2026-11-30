<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost from '../panelHost.js'
import PanelView from '../PanelView.vue'


// A Stereo Scope at panel size: the Lissajous plot with the correlation bar
// under it.
//
// A file rather than the plain fallback because the face has TWO elements, and
// which of them was clicked is not what should decide what opens.  What it says
// is the only thing a face could not: the plot takes the room, and the bar
// keeps its own height whatever the panel does.
export default {
  name:       'StereoScopePanel',
  components: {PanelView},

  // A goniometer with a correlation meter under it: the common 80px between
  // them leaves the picture 58, and a goniometer is square -- it is the one
  // view here that reads as nothing when it is short (see PanelSlot.floor)
  panelMin:   110,
  mixins:     [panelHost],
  panelIcon:  'fa-circle-o',
}
</script>


<template lang="pug">
.stereo-panel
  PanelView.sp-plot(name="audio")
  PanelView.sp-corr(name="corr")
</template>


<style lang="stylus">
.stereo-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0

  .sp-plot
    flex 1
    min-height 80px

  .sp-corr
    flex 0 0 22px
</style>
