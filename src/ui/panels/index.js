// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PanelStack from '../PanelStack.vue'
import CtrlPanel  from '../CtrlPanel.vue'
import panel      from '../../components/panelState.js'
import panels, {viewFor, leafPanel, hasPanel} from './registry.js'


// Which panel a click opens, and the claim that opens it.  The one place that
// answers the question -- everything that draws a panel comes here for it (see
// PanelSlot.vue), and the panels themselves are next door (see registry.js).


// Which element a click meant.  The one it landed on, or -- for a press on the
// header, or on the gap between elements -- the component's first element worth
// a panel, since that is what the panel would be about anyway.
//
// Without this a component whose class has a file opened from anywhere on it
// while one that relies on the fallback had to be hit exactly on its plot, and
// the two behaved differently for no reason a user could see.
const panelEl = (comp, ui) =>
  hasPanel(comp, ui) ? ui : (comp?.ui || []).find(e => hasPanel(comp, e))


// What opens when something is clicked: the component's own panel, where its
// class has a file, and the DEFAULT panel otherwise -- every view the component
// has as a tab, over a bar of its controls (see PanelStack.vue).
//
// A file wins even when an element is what was clicked: the panel is the whole
// component, and the element is on it (Joseph's rule).
//
// A COMPOUND can never have one, so it always takes the default -- and that is
// why the default has to be usable on its own: a drum's three curves and four
// knobs are reachable there or nowhere (Joseph, 2026-09-07).  The LEAF's panel
// still draws each tab, resolved per element by the stack rather than here,
// where there is only ever one of them to resolve.
//
// A `kind` is a panel that is not about a component at all -- one control's
// configuration is the only one so far.
export const panelFor = (comp, ui, kind) =>
  kind == 'ctrl' ? CtrlPanel
    : panels[comp?.type] ?? (hasPanel(comp, ui) ? PanelStack : null)


// Claim the panel for it.  False where there is nothing to open, which is what
// leaves the press to whatever else wants it (see Grid.openPanel).
//
// Keyed by the COMPONENT and never by the element: a panel is the whole
// component, so two of its elements are two tabs of one panel and not two
// panels of the same name.  Keyed per element, clicking a drum's second curve
// replaced the first one's panel with an identical-looking one.
export function openPanel({id, comp, ui}) {
  ui = panelEl(comp, ui)

  const view = panelFor(comp, ui)
  if (!view) return false

  // The element goes with it: it is the tab the panel opens on, and a class
  // panel that cares which of its elements was clicked reads it too -- a
  // Lanes opens on the lane you picked.
  //
  // The icon names what is being shown, so it comes from the resolved panel
  // where there is one -- the leaf's own file on a compound face included --
  // and from the element's view otherwise: PanelStack has no subject of its
  // own to name.
  panel.claim({key: `face:${id}`, id, comp, ui,
    label: comp.name ?? comp.type,
    icon:  view.panelIcon ?? leafPanel(comp, ui)?.panelIcon ??
      viewFor(ui)?.panelIcon ?? 'fa-window-maximize'})

  return true
}
