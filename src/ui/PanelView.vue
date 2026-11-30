<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import uiKinds, {Missing} from './uiKinds.js'
import mediaTarget from '../components/mediaTarget.js'
import {elPort, elConfig, elHelp, elLabel} from '../components/uiElement.js'


// One of the host component's own face elements, drawn in its panel.  Named --
// `<PanelView name="trace"/>` -- so the panel says which element it wants and
// nothing about what that element is: the class already declared the kind, the
// media it takes and everything else, and a panel restating any of it would be
// a second copy to keep in step.
//
// Its geometry comes from the CSS around it and not from the face: a face is a
// fixed-aspect canvas, a panel is a page (see panels/index.js).  So the entry's
// own l/r/t/b/w/h are dropped here -- an element positioned by two mechanisms
// at once is positioned by neither.
//
// Fills whatever box it is put in, so a panel lays it out with flex or grid the
// way it would lay out anything.
export default {
  name:   'PanelView',
  mixins: [mediaTarget],
  inject: {panelHost: {default: null}},


  props: {
    name: {type: String, default: null},   // its name on the component...
    kind: {type: String, default: null},   // ...or the one view of this kind,
    el:   {type: Object, default: null},   // for a class element with no name,
    ui:   {type: Object, default: null},   // ...or the entry itself (PanelSlot)
  },                                       // `ui` overrides whichever it found


  computed: {
    comp() {return this.panelHost?.comp},
    id()   {return this.panelHost?.id ?? ''},


    // The face entry: named, or -- for a class element that has no name of its
    // own, which a decoration is entitled to be -- the one of its kind.  A name
    // is what the UI addresses an element by, so it is what a panel says where
    // there is one (see uiElement.elPort).
    src() {
      if (this.el) return this.el

      const ui = this.comp?.ui || []
      return this.name != null ? ui.find(e => elPort(e) == this.name)
        : ui.find(e => e.ui == this.kind)
    },


    // The same candidates the element has on the face -- this IS that element,
    // drawn somewhere else (see UIView.helpOf)
    helpOf() {
      const chain = this.comp && this.entry ? elHelp(this.comp, this.entry) : []
      if (!chain.length) return null

      return {chain, label: elLabel(this.entry)}
    },


    // Geometry off, overrides on.  `units` goes too: with no l/r/t/b/w/h left
    // there is nothing for it to be the units OF.
    entry() {
      if (!this.src) return null
      const {l, r, t, b, w, h, units, ...rest} = this.src
      return {...rest, ...this.ui}
    },


    view()   {return uiKinds[this.entry?.ui] ?? Missing},


    // What this is a view OF, as a key -- and it IS the key, because every one
    // of these views subscribes to its leaf on mount (see SignalPlot).  Patched
    // in place instead of remounted, a view keeps the old subscription and goes
    // on drawing the component you just navigated away from, under the new one's
    // name.  The grid keys for the same reason (see UIView.subject).
    //
    // The message index is part of it: an element re-pointed at another leaf, or
    // indexes reallocated by a load, has to resubscribe too.
    subject() {
      return `${this.id}.${elPort(this.entry) ?? this.entry?.ui}` +
        `:${this.config?._index}`
    },
    port()   {return elPort(this.entry)},
    config() {return elConfig(this.comp, this.entry)},


    // What takes a media drop here (see components/mediaTarget.js).  The same
    // entry the grid cell uses, so an element that takes a kind takes it
    // wherever it is drawn -- an EQ setting goes onto the curve on the face or
    // in the panel, and the class said `media` once.
    dropEntry() {return this.entry},
    dropView()  {return this.$refs.view},
  },
}
</script>


<template lang="pug">
.panel-view
  //- The element's own box.  Absolutely placed rather than measured: `inset: 0`
  //- IS the box, resolved from `.panel-view`'s used size, so the element is the
  //- right size on the very first render.  Measuring it needed a second render
  //- to apply the answer, and that render is a frame you can see -- an empty
  //- panel, then a small view, then the right one.
  //-
  //- Out of flow, so it can never feed back into the size it came from: a canvas
  //- whose bitmap comes from its box, inside a box that came from its contents,
  //- walks off the screen (see ui/kinds/curve/CurveFace.vue, which did).
  //- `ref` so a panel with a toolbar of its own can drive the view it is a
  //- toolbar FOR, rather than growing a second copy of what the view already
  //- does (see panels/ConvolutionReverb.vue, whose open button is the plot's)
  //- Not hidden for a tick any more: a view used to answer "editor or picture?"
  //- from a MEASUREMENT of this box, so its first render was the wrong one and
  //- the swap was visible.  It answers from where it is drawn now, which is
  //- known before the first render (see ui/elBox.js).
  .pv-el.el-box(v-if="entry", v-help="helpOf", :class="{dropping}",
    @dragenter="onMediaOver", @dragover="onMediaOver",
    @dragleave="onMediaLeave", @drop="onMediaDrop")
    component(:is="view", ref="view", :key="subject", :compID="id",
      :comp="comp", :ui="entry", :port="port", :config="config",
      :title="entry.title ?? port")
</template>


<style lang="stylus">
.panel-view
  display flex
  flex 1 1 auto
  min-width 0
  min-height 0
  position relative
  overflow hidden

  .pv-el
    position absolute
    inset 0
    display flex

    // The view fills the box, and so does its canvas.  The same discipline a
    // face element's box imposes (see base.styl, `.el-box > *`), which the
    // panel side never had.
    //
    // The canvas rule is the one that matters.  A canvas with no CSS height
    // is a replaced element at its BITMAP size, and the bitmap is set from
    // the box it is measured in (see ui/Canvas.js) -- so it latches at
    // whatever size it was first drawn, grows when the panel grows, and never
    // shrinks: a distortion curve dragged small was CROPPED rather than
    // redrawn (Joseph, 2026-09-10).
    //
    // A direct child only, exactly as the face rule is: a canvas further in
    // sits under a toolbar or beside a divider, and that view is placing it.
    //
    // The canvas alone.  The face path also sizes the view root here, but every
    // view drawn in a panel already declares its own fill, and a second global
    // rule over their layout is a wide blast radius for no gain.
    > * > canvas
      min-height 0
      width 100%
      height 100%
      display block

    // As the grid cell marks one (see UIView)
    &.dropping
      outline 2px solid #00ccff
      outline-offset -1px
</style>
