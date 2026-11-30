<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import uiKinds, {Missing} from './uiKinds.js'
import KnobCtrl           from './KnobCtrl.vue'
import {elPort, elConfig, elHelp, elLabel} from '../components/uiElement.js'


// One of the host component's controls, in its panel.  `<PanelCtrl port="rate"/>`
// draws whatever the FACE draws for `rate` -- the same widget, the same label,
// the same range and format -- because the class declared all of that once and
// a panel repeating it would be a second copy to keep in step.
//
// A port the face has no element for still gets a control: a knob, over the
// port's own spec.  That is what lets a panel show something the face had no
// room for, which is half the reason a component has a panel at all.
export default {
  name:       'PanelCtrl',
  components: {KnobCtrl},
  inject:     {panelHost: {default: null}},


  props: {
    port: {type: String, required: true},
    ui:   {type: Object, default: null},   // overrides: a label, another widget
  },


  computed: {
    comp() {return this.panelHost?.comp},
    id()   {return this.panelHost?.id ?? ''},


    el() {
      return (this.comp?.ui || []).find(e => elPort(e) == this.port &&
        e.ui != 'port')
    },


    // As PanelView: the face's geometry is the face's, and the panel's own CSS
    // is what puts this where it goes.
    //
    // Except where the geometry MEANT something: a fader is vertical or
    // horizontal by the shape of its element (see FaderCtrl.vertical), so
    // dropping the shape silently turned every fader in every panel on its
    // side.  What that shape came to is passed on instead, which the element
    // could always have said outright.
    entry() {
      const {l, r, t, b, w, h, units, ...rest} = this.el ?? {}
      return {ui: this.fallback, input: this.port, orient: this.orient, ...rest,
        ...this.ui}
    },


    // What a port with no element on the face gets drawn as.  A knob, except
    // for one that takes a CHOICE, which a knob cannot say: an enum's value is
    // a word, so a knob showed a Distortion's `mode` and `os` as a number with
    // no way to read it (Joseph, 2026-09-02).
    //
    // Reached more often than it looks: a face FILE replaces the class's own
    // entries, and the one shipped for the Distortion has no `mode` or `os` in
    // it at all -- so the panel was drawing the fallback for both (see
    // src/faces/Distortion.json).
    fallback() {
      const spec = elConfig(this.comp, {input: this.port})
      return spec?.choices || spec?.type == 'enum' ? 'select' : 'knob'
    },


    // Which way round the face element was, as `orient` -- the same test
    // FaderCtrl makes, and undefined where nothing was stated to go on
    orient() {
      const el = this.el
      if (!el || el.orient) return el?.orient

      const across = el.l != undefined && el.r != undefined ? Infinity : el.w ?? 1
      const along  = el.t != undefined && el.b != undefined ? Infinity : el.h ?? 1

      return across < along ? 'v' : 'h'
    },


    widget() {return uiKinds[this.entry.ui] ?? Missing},
    config() {return elConfig(this.comp, this.entry) ?? {}},


    // The same candidates the face element has -- this IS that element, drawn
    // somewhere else, so it answers with the same text (see UIView.helpOf)
    helpOf() {
      const chain = this.comp ? elHelp(this.comp, this.entry) : []
      if (!chain.length) return null

      return {chain, label: elLabel(this.entry)}
    },


    // As PanelView: a control that subscribes -- a meter -- must remount when it
    // is a different component's, not be patched into pointing at one leaf while
    // still listening to another (see PanelView.subject)
    subject() {return `${this.id}.${this.port}:${this.config?._index}`},
  },
}
</script>


<template lang="pug">
.panel-ctrl(v-help="helpOf")
  //- ...the same box, absolutely placed (see PanelView): a meter is a canvas too
  .pc-el.el-box
    component(:is="widget", :key="subject", :compID="id", :comp="comp",
      :ui="entry", :port="port", :config="config",
      :title="entry.title ?? port")
</template>


<style lang="stylus">
.panel-ctrl
  display flex
  min-width 0
  min-height 0
  position relative

  // A definite box for whatever goes in it.  Every canvas view in the app sizes
  // itself from clientWidth/clientHeight, and `height: 100%` inside an
  // auto-height flex item is not a height -- the canvas then collapses to its
  // attribute size, or to nothing.  A positioned wrapper with absolute children
  // is a real box, and that is what the old PanelFace gave them by laying
  // everything out in px.

  > *
    position absolute
    inset 0
</style>
