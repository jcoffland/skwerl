<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Select        from '../components/Select.vue'
import Icon          from './Icon.vue'
import {toolState}   from './panelTools.js'


// Whatever the views inside have put on the toolbar (see ui/panelTools.js).
//
// One renderer, so a tool looks the same wherever it came from and a host adds
// nothing but the tag.  A host's OWN tools stay in its template beside this --
// they are written once and belong to it.
//
// TWO places on the bar, because the leading run is reserved: Open and Save
// first, then Undo and Redo, then the editor (see ui/PanelFile.vue).  A view
// that brings its own library pair -- a curve's, a spline frame's -- has to land
// in that run rather than at the end, and the host cannot put it there because
// the host does not know what it is.  So `lead` renders the groups keyed below
// `10:` and the plain tag renders the rest, and where a group goes stays a
// property of the group's own key.
const LEAD = '10'

export default {
  name:       'PanelTools',
  components: {Select, Icon},
  inject:     {panelTools: {default: null}},


  props: {
    lead: {type: Boolean, default: false},
  },


  computed: {
    list() {
      return (this.panelTools?.listing ?? [])
        .filter(([key]) => (key < LEAD) == this.lead)
        .flatMap(([, items]) => items)
    },
  },


  methods: {
    state: toolState,

    onTool(t) {
      if (toolState(t, 'off')) return
      t.act?.()
    },
  },
}
</script>


<template lang="pug">
//- A `sep` is a rule BEFORE the tool, where there is one: drawn instead of it,
//- the tool was lost -- a spline frame's 2x never showed (Joseph, 2026-10-01)
template(v-for="(t, i) in list", :key="i")
  span.pb-rule(v-if="t.sep")

  //- Where the tool's help lives, worked out from its key by whoever published
  //- it (see ui/panelTools.js).  `?? null` and not a bare miss: an unkeyed tool
  //- must fall through to the bar rather than claim a section of this file.
  Select.pt-sel(v-if="t.choices", v-help="t.help ?? null",
    :modelValue="state(t, 'value')", :class="{'pt-icons': t.iconOnly}",
    :choices="t.choices", :labels="t.labels", :title="t.title",
    :icons="t.icons", :hints="t.hints", :iconOnly="!!t.iconOnly",
    @update:modelValue="t.act")

  button(v-else-if="t.act", v-help="t.help ?? null", :title="t.title",
    :class="{on: state(t, 'on'), off: state(t, 'off')}", @click="onTool(t)")
    //- A lucide name, else a Font Awesome one (see ui/Icon.vue)
    Icon(v-if="t.icon", :ui="t", :size="14")
    template(v-if="t.label") {{t.label}}
</template>


<style lang="stylus">
// The button look is the BAR's, and it is one look for every panel toolbar in
// the app (see `.panel-bar` in src/base.styl).  It used to be stated here, and
// separately in four editors' own stylesheets, which is how the same Open button
// came to look like three different controls.
//
// So is the rule between groups (`.pb-rule`) and the `.off` a dead tool carries
// -- dead rather than disabled, because a descriptor's `off` may be a function
// read at render time and `onTool` is what refuses it (see toolState).
//
// The select is all that is left: it is a control rather than a button, and a
// bar cannot size one for it.
.pt-sel
  flex none
  width 74px
  height 24px

  // ...unless it is down to a glyph, which sizes itself (see Select.vue)
  &.pt-icons
    width auto
</style>
