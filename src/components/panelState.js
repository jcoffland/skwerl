// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {reactive} from 'vue'
import {elPort}   from './uiElement.js'


// The bottom panel's own state.  Shared rather than threaded through props: the
// divider and the panel both drive its size, and a UI element deep inside the
// grid claims a view of its own on it (see BottomPanel.vue).
//
// `frac` is how much of the graph column the panel takes.  `mid` is the middle
// stop the arrows step through -- wherever the grip was last left, so they walk
// collapsed -> there -> the whole column and back, rather than only ever
// snapping to a default.
export const DEFAULT = 0.34      // the divider at 66% from the top

// The kinds the media tab edits: a sample document is a `sample` too
const EDITS = new Set(['sample', 'recording', 'wavetable'])

const num = (key, dflt) => {
  const v = parseFloat(localStorage.getItem(key))
  return isFinite(v) ? v : dflt
}


// What the slot draws a view AS: the component, and the element by the port it
// names or the kind of view it is.  A claim that keeps this keeps what is on
// show, and one that changes it replaces it -- which is when unsaved work in it
// is asked about (see ui/PanelSlot.vue, which is keyed by the same).
export const slotKey = v => v &&
  `${v.kind ?? ''}|${v.id}|${(v.ui && elPort(v.ui)) ?? v.ui?.ui}`


export default reactive({
  tab:  localStorage.getItem('panelTab') || 'palette',
  frac: num('panelFrac', DEFAULT),
  mid:  num('panelMid',  DEFAULT),

  // The library item open for editing in the media tab, if any.  `want` is a
  // request to open another -- or to close, with `item` null -- which the tab
  // settles once the editor has been asked about unsaved work (see MediaPanel).
  media: {open: null, want: null},

  // What is open in the panel's own tab: {key, label, icon, id, comp, ui}.  One
  // at a time -- a second component clicked takes it over.  `id` and `comp` are
  // what it is a panel FOR, and `ui` the element that brought it where the
  // class has no panel of its own (see ui/panels/index.js).
  //
  // Which .vue that comes to is resolved where it is drawn, not here: this is a
  // store, and everything that touches the panel imports it.
  view: null,

  // What has to be asked before the view is let go of: set by whatever in it
  // holds unsaved work -- a wavetable session (see WaveDocEditor) -- as an async
  // answer, false to stay.  Asked only where there is one, so a claim with
  // nothing to lose still lands in the tick that made it (see BottomPanel.applyTab).
  guard: null,



  setTab(tab) {
    this.tab = tab
    localStorage.setItem('panelTab', tab)
  },


  // False for a kind there is no editor for
  openMedia(item) {
    if (!EDITS.has(item?.kind)) return false
    this.media.want = {item}
    return true
  },


  closeMedia() {this.media.want = {item: null}},


  // A component's own view of itself, claimed by clicking it.  What is on show
  // stays, and is not asked about, where the claim draws the same thing.
  claim(view) {
    if (slotKey(this.view) == slotKey(view)) return this.show(view)
    this.leave(() => this.show(view))
  },


  show(view) {
    this.view = view
    this.setTab('view')
  },


  // ...once whatever holds unsaved work in the view has been asked
  leave(then) {
    if (!this.guard) return then()
    this.guard().then(ok => ok && then())
  },


  // One control's configuration, claimed from the control's own menu (see
  // ui/BaseCtrl.startEdit).  Here rather than beside the other opener because a
  // control cannot import that one: ui/panels/index.js reaches every panel
  // there is, and several of them are built out of controls.
  //
  // A claim like any other -- `kind` is all that says it is not about the
  // component, and what it comes to is resolved where it is drawn (see
  // ui/panels/index.panelFor).  `input` is put on the element so the port is
  // reachable from it whatever brought the control: the inspector's list makes
  // its own elements, and one of those names no port.
  claimCtrl({id, comp, ui, port, label}) {
    this.claim({key: `ctrl:${id}:${port}`, kind: 'ctrl', id, comp,
      ui: {...ui, input: port}, label, icon: 'fa-sliders'})
  },


  // Only its own claim: a view that has already been taken over must not close
  // the one that took it.  `force` does not ask: what it showed is gone.
  release(key, force = false) {
    if (this.view?.key != key) return

    const close = () => {
      this.view = null
      if (this.tab == 'view') this.setTab('inspector')
    }

    force ? close() : this.leave(close)
  },


  // Whether the view is OF this component, or of something inside it -- any
  // component at all for none
  showing(id) {
    const at = this.view?.id
    return at != undefined && (id == undefined || at == id ||
      at.startsWith(id + '/'))
  },


  // Whatever a component took with it.  A panel outlives the face that opened
  // it -- that is the point of it -- so nothing unmounts to let go of the claim
  // when the component is deleted, or a project is loaded over it.
  releaseID(id) {if (this.showing(id)) this.release(this.view.key, true)},


  // Before any of `ids` goes -- deleted, grouped away, renamed -- or, with none
  // named, before the view goes whatever it shows: a project replaced, an
  // editor entered.  Unsaved work in it is asked about as a claim asks; false
  // leaves everything be.
  async spare(ids) {
    if (!this.guard) return true
    if (ids && ![...ids].some(id => this.showing(id))) return true

    return await this.guard()
  },


  // Dragging the grip moves the middle stop with it: the arrows are then between
  // where it was left and the two ends, which is what makes them predictable.
  setFrac(frac, drag = false) {
    this.frac = Math.max(0, Math.min(1, frac))
    localStorage.setItem('panelFrac', this.frac)
    if (drag) this.setMid(this.frac)
  },


  setMid(mid) {
    this.mid = Math.max(0.05, Math.min(0.95, mid))
    localStorage.setItem('panelMid', this.mid)
  },


  // One stop per click, in either direction
  up()   {this.setFrac(this.frac < this.mid ? this.mid : 1)},
  down() {this.setFrac(this.mid < this.frac ? this.mid : 0)},


  reset() {
    this.setMid(DEFAULT)
    this.setFrac(DEFAULT)
  },
})
