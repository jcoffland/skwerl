<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import panelHost  from './panelHost.js'
import PanelView  from './PanelView.vue'
import PanelCtrls from './PanelCtrls.vue'
import PanelTools from './PanelTools.vue'
import {makeTools}           from './panelTools.js'
import {leafPanel, hasPanel, viewFor} from './panels/registry.js'
import {elPort, elLabel}     from '../components/uiElement.js'
import panel                 from '../components/panelState.js'


// The panel a component gets when its class has no file of its own: its views
// as tabs, the one on show filling the panel, over a bar of the component's own
// controls.
//
// That is the shape most classes want, and the reason most of them need no
// file -- an ADSR is its envelope over four times, a Compressor its curve over
// its knobs, a Filter its response over freq and res.  Writing each of those
// out would be the same eight lines four times.
//
// A class whose panel is genuinely different says so with a file, and that
// wins: two views to arrange (StereoScope), controls that want a column rather
// than a bar (Oscilloscope), a bar that is not just every control (Curve), a
// layout that is not a view at all (Console, Lanes).
//
// A COMPOUND always gets this -- it can never have a file, having no class to
// name one after -- and everything it has to offer is here or nowhere.  So the
// tabs: a drum's three curves are three elements of one face, and opening the
// clicked one alone said nothing about the other two and nothing about which of
// them you were looking at (Joseph, 2026-09-07).  Each tab draws the LEAF's own
// panel where the leaf has one, so a curve tab is the whole curve editor and
// not a picture of it (see panels/registry.leafPanel), and the bar below stays
// the COMPOUND's -- the knobs on its face belong to it and not to whichever
// tab is up.
//
// It is also a TOOLBAR host, and that is what makes a view's own tools reach a
// panel nobody wrote (see ui/panelTools.js): a Map has no file, so its curve
// editor's snap and grid and its load and save arrive here, on a bar this did
// not have to know the contents of.  Empty, the bar is not drawn at all -- a
// tab drawing a leaf's panel brings a toolbar of its own instead.
export default {
  name:       'PanelStack',
  components: {PanelView, PanelCtrls, PanelTools},
  mixins:     [panelHost],


  // Which tab was PRESSED, by its element's place on the face, and nothing until
  // one is: what the panel opens on is the element that was clicked, which is a
  // prop and may change under us.  Its PLACE, because a name is not unique --
  // two elements of one kind that name nothing are two tabs.
  data() {return {sel: null}},


  computed: {
    // A computed, because `provide` reads it and that runs before `created` (see
    // ui/kinds/curve/CurveCanvas.vue)
    bar() {return makeTools()},


    // One tab per element worth a panel, in face order
    tabs() {
      return (this.comp?.ui || [])
        .map((el, at) => ({el, at, name: elPort(el), label: elLabel(el)}))
        .filter(t => hasPanel(this.comp, t.el))
    },


    // The one on show: the press, else the element the panel was opened on --
    // matched by NAME, since the config is echoed back from the worker and the
    // element in it is not the object the click carried.  A miss falls back to
    // the first tab rather than to nothing: a face edit can take an element
    // away while its panel is open.
    tab() {
      const name = this.ui && elPort(this.ui)
      return this.tabs.find(t => t.at === this.sel) ??
        (name && this.tabs.find(t => t.name == name)) ?? this.tabs[0] ?? null
    },


    // The leaf's own panel for that element, where it has one.  Given the same
    // three props a top-level panel gets, because that is all a panel reads: it
    // is drawn INSIDE this one, but it is a panel of this component and this
    // element either way (see panelHost.js).
    leaf() {return this.tab ? leafPanel(this.comp, this.tab.el) : null},


    // How short the body may be dragged: the common 80px, or what the panel
    // in it asks for -- a leaf's own panel file, or the WIDGET where the tab
    // is a view rather than a file (see PanelSlot.floor, the same rule for a
    // panel drawn at the top level).
    //
    // It has to be declared, because it cannot be measured: the body's child
    // is absolutely placed, so a minimum inside it can only be clipped -- a
    // Piano Roll's editor has two toolbars and a roll under them and never
    // produced a scrollbar at any height (Joseph, 2026-09-10).
    floor() {
      const min = this.leaf?.panelMin ??
        viewFor(this.tab?.el)?.panelMin ?? 80

      return {minHeight: min + 'px'}
    },
  },


  watch: {
    // A click on the face names an element, so it names the tab: the press is
    // only ever an override of what the panel was opened on
    ui() {this.sel = null},
  },


  methods: {
    // Another tab remounts what is in this one, so unsaved work in it is asked
    // about first (see panelState.guard)
    pick(at) {if (at !== this.tab?.at) panel.leave(() => this.sel = at)},
  },


  provide() {return {panelTools: this.bar}},
}
</script>


<template lang="pug">
//- Bare, so anywhere in here that claims nothing of its own says what a
//- component panel IS -- the tab above it deliberately says nothing (see
//- components/BottomPanel.vue)
.panel-stack(v-help)
  //- The container and not each tab: what a tab shows is the element's own
  //- business, and the element answers for it wherever it is drawn
  .ps-tabs(v-if="1 < tabs.length", v-help="'part.tabs'")
    button.ps-tab(v-for="t in tabs", :key="t.at",
      :class="{on: t.at === tab.at}", @click="pick(t.at)") {{t.label}}

  //- Whatever the view brought, in the two slots every panel toolbar has: its
  //- library pair leads, the rest follows (see ui/PanelTools.vue).  There is no
  //- Undo pair between them -- a component with no editor of its own has no
  //- second scope, so Ctrl-Z here is the project's.
  .ps-tools.panel-bar(v-if="bar.list.length")
    PanelTools(lead)
    PanelTools

  //- Keyed by the tab, so switching one remounts what is in it: every view in
  //- here subscribes to its leaf on mount, and patched in place instead it goes
  //- on drawing the element you just left (see PanelView.subject)
  .ps-body(:style="floor")
    component(v-if="leaf", :is="leaf", :key="tab.at", :id="id", :comp="comp",
      :ui="tab.el", nested)
    PanelView(v-else-if="tab", :key="tab.at", :el="tab.el")

  //- The component's own controls, along the bottom.  This is the ONE place
    they are drawn for a component with no panel file: a leaf panel drawn above
    hides its own arrangement of them rather than repeating this one, which is
    what showed every Wavetable Osc knob twice (see ui/panelHost.js, `nested`).
  PanelCtrls.ps-bar
</template>


<style lang="stylus">
.panel-stack
  display flex
  flex 1
  flex-direction column
  min-height 0
  min-width 0
  // Vertically only.  `overflow-y: auto` against an `overflow-x: visible`
  // computes the other axis to `auto` as well, so every one of these scroll
  // containers grew a horizontal bar the moment anything inside was a pixel
  // too wide -- two of them stacked on a Wavetable Osc (Joseph, 2026-09-10).
  // Nothing in a panel scrolls sideways: a toolbar wraps and a picture fits.
  overflow-y auto
  overflow-x hidden

  // Above the toolbar, because it decides what the toolbar is FOR
  .ps-tabs
    flex none
    display flex
    flex-wrap wrap
    align-items flex-end
    gap 2px
    padding 4px 8px 0
    background #141414
    border-bottom 1px solid #333

  .ps-tab
    flex none
    padding 4px 12px
    background #1c1c1c
    color #999
    border 1px solid #333
    border-bottom none
    border-radius 3px 3px 0 0
    font-size 12px
    cursor pointer

    &:hover
      color #ccc

    // Over the strip's own rule, so the one on show reads as attached to what
    // is under it and the rest as behind it
    &.on
      background #10242c
      border-color #00ccff
      color #9ef
      margin-bottom -1px
      padding-bottom 5px

  // Whatever the view inside is offering, above it -- as the frame editor's one
  // toolbar is (see ui/FrameEditor.vue)
  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .ps-tools
    gap 6px
    padding 6px 10px
    border-bottom 1px solid #333
    flex-wrap wrap

  // A floor under the view, because the bar below it wraps: a component with a
  // dozen controls comes to two or three rows, and `flex 1` against that took
  // the view down to nothing and then spilled the bar out of the panel.  The
  // panel scrolls instead, which is what a page does.
  //
  // A definite box for whatever goes in it, absolutely placed, exactly as
  // PanelSlot gives a top-level panel one: a leaf's panel is written to fill the
  // box it is given, and a canvas measured from `height: 100%` inside an
  // auto-height flex item collapses to nothing (see PanelSlot.vue).
  // 80px, which is what an EQ4 shrinks to and what every picture in a panel
  // shrinks to now (Joseph, 2026-09-10).  It was 200, which is a floor under
  // the whole panel: an ADSR could not be dragged shorter than that whatever
  // was in it.
  .ps-body
    flex 1 0 80px
    min-height 80px
    min-width 0
    position relative
    display flex

    > *
      position absolute
      inset 0

  .ps-bar
    flex none
    flex-wrap wrap
    align-items center
    gap 6px 12px
    padding 6px 10px
    background #141414
    border-top 1px solid #333
</style>
