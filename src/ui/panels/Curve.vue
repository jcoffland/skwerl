<script>
import panelHost from '../panelHost.js'
import PanelView from '../PanelView.vue'
import PanelCtrl from '../PanelCtrl.vue'
import elemLeaf  from '../elemLeaf.js'


// A Curve at panel size: its shape, and the timing that reads it.
//
// The shape itself is the element's, drawn by the same view the face draws with
// (see ui/Curve.vue) -- this only says what goes around it.  Which is the whole
// shape of a panel: a row of the component's controls and the view under it,
// laid out in plain flex, so it follows the panel's width instead of being a
// face stretched to fit.
//
// A Map has no time base, no rate and no play mode, and so has no file here at
// all: it falls through to the element's view alone, which is exactly the
// editor with nothing around it (see panels/index.js).
export default {
  name:       'CurvePanel',
  components: {PanelView, PanelCtrl},
  mixins:     [panelHost, elemLeaf],
  panelIcon:  'fa-line-chart',


  computed: {
    // A panel is the component's, so the element it writes through is the one
    // it draws -- and on a compound's face that is the only handle it has on
    // the leaf's ports (see elemLeaf).
    compID() {return this.id},
    port()   {return this.ui && (this.ui.state ?? this.ui.input)},

    timed()  {return !!this.leaf.inputs?.timebase},
    modes()  {return this.leaf.inputs?.play?.choices ?? []},
    bases()  {return this.leaf.inputs?.timebase?.choices ?? []},
    play()     {return this.leaf.inputs?.play?.value ?? this.modes[0]},
    timebase() {return this.leaf.inputs?.timebase?.value ?? this.bases[0]},
    bipolar()  {return 0.5 < (this.leaf.inputs?.bipolar?.value ?? 0)},
  },


  methods: {
    toggle(port) {this.setSib(port, this.leaf.inputs[port]?.value ? 0 : 1)},
  },
}
</script>


<template lang="pug">
.curve-panel
  .cp-bar
    select.cp-sel(v-if="timed", :value="timebase",
      @change="setSib('timebase', $event.target.value)")
      option(v-for="m in bases", :value="m") {{m}}

    PanelCtrl.cp-knob(v-if="timed", port="rate",
      :ui="{label: 'Rate', format: 'float'}")
    PanelCtrl.cp-knob(v-if="leaf.inputs.mix", port="mix", :ui="{label: 'Mix'}")

    button(v-if="leaf.inputs.bipolar", :class="{on: bipolar}",
      @click="toggle('bipolar')", title="Bipolar / unipolar") +/-

    select.cp-sel(v-if="timed", :value="play",
      title="What a gate edge starts",
      @change="setSib('play', $event.target.value)")
      option(v-for="m in modes", :value="m") {{m}}

  //- The element that was clicked, or -- for a press on the component's body,
  //- which names none -- the one curve it has
  PanelView(:el="ui", kind="curve")
</template>


<style lang="stylus">
.curve-panel
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  overflow-y auto

  // The editor has a bar of its own under the panel's, so it needs a floor of
  // its own (see PanelStack for the same sum)
  > .panel-view
    flex 1 0 200px
    min-height 200px

  .cp-bar
    display flex
    align-items center
    gap 10px
    padding 6px 10px
    background #111
    border-bottom 1px solid #333

    .cp-sel
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 3px 6px
      font-size 12px

    .cp-knob
      flex none
      width 44px
      height 44px

    button
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 3px 10px
      font-size 12px
      cursor pointer

      &:hover
        background #3a3a3a

      &.on
        background #00ccff
        color #000
        border-color #00ccff
</style>
