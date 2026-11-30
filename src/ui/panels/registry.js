// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {markRaw} from 'vue'
import uiKinds    from '../uiKinds.js'
import {pubState} from '../../engine/CompoundMap.js'


// Every component panel there is, by the class it is for: one `.vue` per class
// in this directory, named after the class -- nothing declares one anywhere
// else, because the FILE is the declaration and a class without one has no
// panel of its own.
//
// A panel is not a face.  A face is a fixed-aspect canvas because it has to be
// editable and composable into a compound; a panel has neither requirement and
// one the face lacks -- it resizes.  So a panel is written in plain HTML and
// CSS, and lays itself out the way anything else on a page does.
//
// What keeps a panel small is that it does not restate the component: it
// composes the elements the class already declares -- `<PanelView>` for a view,
// `<PanelCtrl>` for a control -- so all it says is the arrangement (see
// PanelView.vue).
//
// Apart from index.js, which is what ANSWERS with one, because the default
// panel resolves a panel per tab: index.js imports that panel and it imports
// this, and putting the two halves in one file makes that a cycle (see
// PanelStack.vue).
const mods   = import.meta.glob('./*.vue', {eager: true})
const panels = {}

for (const [path, mod] of Object.entries(mods))
  panels[path.slice(2, -4)] = markRaw(mod.default)

export default panels


// The element's own view, if that view has a panel form at all.  A knob has
// none, which is what keeps an ordinary component from opening a panel of its
// knobs when it is clicked.
export const viewFor = ui =>
  ui?.ui && uiKinds[ui.ui]?.panel ? uiKinds[ui.ui] : null


// The panel of the LEAF a compound's face element stands for.  A compound never
// has a file of its own -- it has no class to name one after -- but the element
// stands for a leaf that may, and the hoist publishes that leaf's class under
// the element's name (see CompoundMap.hoistFace).  So this is what puts the
// wavetable editor on the library Wavetable Osc, and the curve editor on each of
// a drum's three curves: the panel reads and edits the element's published bag
// through its port, exactly as the face's own views do (see panelHost).
export const leafPanel = (comp, ui) => panels[pubState(comp, ui?.state)?.type]


// Whether an element is worth a panel at all, either way round.  Both halves,
// because they are reached by different components and neither implies the
// other: a compound's element may bring a view with no panel form and stand for
// a leaf that has a file.
export const hasPanel = (comp, ui) => !!(viewFor(ui) || leafPanel(comp, ui))
