// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {elPort, elData} from '../components/uiElement.js'

// What every component panel is handed, and what the helpers inside one read
// back: the component the panel is FOR, and the id the UI addresses it by.
//
// Provided as well as declared, so a panel composed of `<PanelView>` and
// `<PanelCtrl>` says only which element it wants and where it goes -- neither
// has to be threaded the component, and adding a control to a panel is one
// tag.  `this` is the reactive proxy, so what they read stays live.
//
// A panel written without either helper still gets both props, which is what an
// editor that is its own thing needs (see panels/Console.vue).
export default {
  props: {
    id:   {type: String, default: ''},
    comp: {type: Object, required: true},
    // Which of its elements was clicked, for a panel where that is a choice
    // and not decoration: a Lanes opens on the lane that was picked.
    ui:   {type: Object, default: null},

    // Drawn INSIDE another component's panel: the leaf panel a compound's
    // element stands for (see PanelStack, panels/registry.leafPanel).
    //
    // What it changes is who owns the CONTROLS.  A panel of its own arranges
    // them; nested, the host has already put the component's own along the
    // bottom -- and on a compound those are the face's, which is the interface
    // that component has.  Drawing both showed every knob twice, the panel's
    // fixed list above the face's fuller one.
    nested: {type: Boolean, default: false},
  },


  computed: {
    // The clicked element's data bag, and the port an edit names to reach it.
    // On a class component the bag is `config.data` and the port is decoration
    // -- a class takes an edit on its own data whatever port it arrived by.  On
    // a COMPOUND's face the bag is what the hoist published under the element's
    // name, the port is what resolves it, and this is what lets a class's panel
    // open on a compound that wraps one (see panels/index.panelFor).
    port() {return this.ui ? elPort(this.ui) : undefined},
    bag()  {return this.ui ? elData(this.comp, this.ui) : this.comp?.data},
  },


  provide() {return {panelHost: this}},


  // A panel is one visit in the history, whichever of its editors is showing:
  // the Lanes panel swaps its lane editor for a clip's, and the clip's visit
  // is then inside the panel's rather than beside it (see History.enter).
  // Created, not mounted, so it is open before the editors inside it are.
  created()       {this.enterVisit()},
  beforeUnmount() {this.$root.leaveVisit(this.visit)},


  watch: {
    id() {
      this.$root.leaveVisit(this.visit)
      this.enterVisit()
    },
  },


  methods: {
    enterVisit() {
      if (this.id) this.visit = this.$root.enterVisit(
        this.$root.scopeOf(this.id, this.port), this.comp?.name || this.comp?.type)
    },
  },
}
