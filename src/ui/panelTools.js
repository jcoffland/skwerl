// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {reactive, toRaw}   from 'vue'
import {helpArea, uiRef}   from '../help/uiRef.js'

// A toolbar a VIEW can put its own tools on.
//
// A view is drawn in more than one place -- a grid cell, a panel of its own, the
// panel of a component that merely contains it, a stack of lanes -- and the
// tools that belong to the view go with it: snap, the grid size, the zoom and
// the library pair belong to the curve editor wherever it appears, and the host
// that frames it should not have to know what they are.  Wired per host they
// were three copies drifting apart, and a view added to a fourth place arrived
// with none of them.
//
// So the HOST provides a registry and draws what is in it; the VIEW fills it and
// takes its own entries away when it goes.  Nothing about either end names the
// other.
//
// A tool is a plain descriptor, as the face editor's and the bar row's are (see
// components/FaceEditor.vue, ui/barTools.js):
//
//   {icon}      a Font Awesome class, drawn as a button
//   {label}     ...or a word, for something a glyph cannot say
//   {title}     the tooltip, always
//   {act}       what pressing it does
//   {on}        drawn pressed
//   {off}       drawn dead, and `act` not called
//   {sep}       a rule before it, or alone a rule between groups
//   {choices}   a select instead of a button, with `value` and `act(v)`
//   {labels}    ...and what to show each choice as
//   {icons}     ...a glyph per choice, by the same names `icon` uses
//   {hints}     ...and what picks each one, shown in the open menu only
//   {iconOnly}  ...showing its glyph alone until it is opened
//   {key}       a short name of its own, which is where its help lives
//
// `on`/`off` are read at render time, so a view may pass either a value or a
// function of one.
export const toolState = (t, key) =>
  typeof t[key] == 'function' ? t[key]() : t[key]


// ...and `key` turned into the ref the renderer declares (see help/vHelp.js).
// Here rather than in the descriptor: the file is the VIEW's, and the view is
// what publishes these -- a tool of the curve editor's is documented with the
// curve editor wherever the bar it lands on happens to be.  A tool with no key
// of its own declares nothing, so what CONTAINS the bar answers for it.
//
// One that has a ref already keeps it: a host handing a view a tool of its own
// documents it with the host (see CurveCanvas `shapeTools`).
export const withHelp = (inst, items) => (items ?? []).map(t =>
  t?.key && !t.help ? {...t, help: uiRef(helpArea(inst), `tool.${t.key}`)} : t)


// The HOST half: `provide` one of these and render `tools.list`.
export function makeTools() {
  const groups = reactive(new Map())

  return {
    // Ordered by the key, so a group's place on the bar does not depend on
    // which view mounted first: `10:curve` sits left of `20:media` whatever
    // order they arrive in.
    //
    // The key also decides WHICH of the bar's two slots a group lands in: the
    // leading Open/Save/Undo/Redo run is reserved, so a view bringing its own
    // library pair keys it below `10:` to sit in it (see ui/PanelTools.vue).
    set(key, items) {groups.set(key, items ?? [])},

    // ...and withdrawn -- only if still the `items` given, where given: a view
    // remounted under a new key-in-the-template sets its group before the old
    // one's unmount runs, and the old one took the new one's tools with it
    // (Joseph, 2026-10-01)
    drop(key, items) {
      if (!items || toRaw(groups.get(key)) === toRaw(items)) groups.delete(key)
    },

    // The groups in key order, still keyed -- which is what lets the renderer
    // split them between the two slots
    get listing() {
      return [...groups.keys()].sort()
        .map(k => [k, (groups.get(k) ?? []).filter(Boolean)])
    },

    get list() {return this.listing.flatMap(([, items]) => items)},
  }
}


// The VIEW half: declare `toolKey` and a `tools` computed, and they appear on
// whatever toolbar is above -- or nowhere, which is what a view on the grid
// wants.  Withdrawn on unmount, so a panel that switched components is not left
// showing the last one's.
export default {
  inject: {panelTools: {default: null}},


  computed: {
    // A component option, as `mediaKind` is (see ui/mediaHolder.js): what a view
    // publishes under is a property of the view and not of an instance
    toolKey() {return this.$options.toolKey ?? this.$options.name},
  },


  watch: {
    tools: {immediate: true, handler(items) {
      this.published = withHelp(this, items)
      this.panelTools?.set(this.toolKey, this.published)
    }},
  },


  unmounted() {this.panelTools?.drop(this.toolKey, this.published)},
}
