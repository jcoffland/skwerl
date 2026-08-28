<script>
import panelHost  from './panelHost.js'
import PanelView  from './PanelView.vue'
import PanelCtrls from './PanelCtrls.vue'


// The panel a class gets when it has no file of its own: the view that was
// clicked, filling the panel, over a bar of the component's own controls.
//
// That is the shape most classes want, and the reason most of them need no
// file -- an ADSR is its envelope over four times, a Compressor its curve over
// its knobs, a Filter its response over freq and res.  Writing each of those
// out would be the same eight lines four times.
//
// A class whose panel is genuinely different says so with a file, and that
// wins: two views to arrange (StereoScope), controls that want a column rather
// than a bar (Oscilloscope), a bar that is not just every control (Curve), a
// layout that is not a view at all (Console, Automation).
//
// A COMPOUND always gets this -- it can never have a file, having no class to
// name one after -- and it is right for one: the view its element brings, over
// the controls its own face publishes.
export default {
  name:       'PanelStack',
  components: {PanelView, PanelCtrls},
  mixins:     [panelHost],
}
</script>


<template lang="pug">
.panel-stack
  PanelView.ps-view(:el="ui")
  PanelCtrls.ps-bar
</template>


<style lang="stylus">
.panel-stack
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  overflow-y auto

  // A floor under the view, because the bar below it wraps: a component with a
  // dozen controls comes to two or three rows, and `flex 1` against that took
  // the view down to nothing and then spilled the bar out of the panel.  The
  // panel scrolls instead, which is what a page does.
  .ps-view
    flex 1 0 200px
    min-height 200px

  .ps-bar
    flex none
    flex-wrap wrap
    align-items center
    gap 6px 12px
    padding 6px 10px
    background #141414
    border-top 1px solid #333

    // A class with nothing to drive -- an analyzer is its spectrum -- gets no
    // bar rather than an empty strip along the bottom
    &:empty
      display none
</style>
