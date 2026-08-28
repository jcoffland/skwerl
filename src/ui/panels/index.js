import {markRaw}    from 'vue'
import uiKinds      from '../uiKinds.js'
import PanelStack   from '../PanelStack.vue'
import panel        from '../../components/panelState.js'
import {elPort}     from '../../components/uiElement.js'


// A component's panel view: the whole component in the bottom panel, at a size
// a grid cell cannot give it.  One `.vue` per class in this directory, named
// after the class -- nothing declares one anywhere else, because the FILE is
// the declaration and a class without one has no panel.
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
const mods   = import.meta.glob('./*.vue', {eager: true})
const panels = {}

for (const [path, mod] of Object.entries(mods))
  panels[path.slice(2, -4)] = markRaw(mod.default)

export default panels


// The clicked element's own view, if that view has a panel form at all.  A knob
// has none, which is what keeps an ordinary component from opening a panel of
// its knobs when it is clicked.
const viewFor = ui => ui?.ui && uiKinds[ui.ui]?.panel ? uiKinds[ui.ui] : null


// Which element a click meant.  The one it landed on, or -- for a press on the
// header, or on the gap between elements -- the component's first view that has
// a panel form, since that is what the panel would be about anyway.
//
// Without this a component whose class has a file opened from anywhere on it
// while one that relies on the fallback had to be hit exactly on its plot, and
// the two behaved differently for no reason a user could see.
export const panelEl = (comp, ui) =>
  viewFor(ui) ? ui : (comp?.ui || []).find(e => viewFor(e))


// What opens when something is clicked: the component's own panel, where its
// class has a file, and otherwise the clicked view over a bar of the
// component's controls (see PanelStack.vue).
//
// A file wins even when an element is what was clicked: the panel is the whole
// component, and the element is on it (Joseph's rule).
//
// A COMPOUND is not a special case, which is the point.  It can never have a
// file -- it has no class to name one after -- so it always takes the generic
// shape, and the generic shape is right for it: the view the element brings,
// over the controls its own FACE publishes.  That is how a compound holding a
// curve editor opens the curve editor with its knobs beside it.
//
// Both return the same thing, so whatever draws it hands over the same three
// props (see panelHost.js).
export const panelFor = (comp, ui) =>
  panels[comp?.type] ?? (viewFor(ui) ? PanelStack : null)


// Claim the panel for it.  False where there is nothing to open, which is what
// leaves the press to whatever else wants it (see Grid.openPanel).
//
// Keyed by the component where the class owns the panel, so clicking two of its
// elements is the same panel and not two of them; by the element otherwise,
// since on a compound's face they are genuinely different views.
export function openPanel({id, comp, ui}) {
  ui = panelEl(comp, ui)

  const view = panelFor(comp, ui)
  if (!view) return false

  const own = !!panels[comp?.type]
  const key = own ? `face:${id}` : `${id}:${elPort(ui) ?? ui.ui}`

  // The element goes with it either way: a class panel that cares which of its
  // elements was clicked reads it (an Automation opens on the lane you picked),
  // and one that does not simply ignores it.
  //
  // The icon names what is being shown, so it comes from the element's view
  // where that is what the panel is built round -- PanelStack has no subject of
  // its own to name.
  panel.claim({key, id, comp, ui,
    label: comp.name ?? comp.type,
    icon:  (own ? view.panelIcon : viewFor(ui)?.panelIcon) ??
      'fa-window-maximize'})

  return true
}
