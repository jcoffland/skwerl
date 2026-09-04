import {reactive} from 'vue'


// The bottom panel's own state.  Shared rather than threaded through props: the
// divider and the panel both drive its size, and a UI element deep inside the
// grid claims a view of its own on it (see BottomPanel.vue).
//
// `frac` is how much of the graph column the panel takes.  `mid` is the middle
// stop the arrows step through -- wherever the grip was last left, so they walk
// collapsed -> there -> the whole column and back, rather than only ever
// snapping to a default.
export const DEFAULT = 0.34      // the divider at 66% from the top

const num = (key, dflt) => {
  const v = parseFloat(localStorage.getItem(key))
  return isFinite(v) ? v : dflt
}


export default reactive({
  tab:  localStorage.getItem('panelTab') || 'palette',
  frac: num('panelFrac', DEFAULT),
  mid:  num('panelMid',  DEFAULT),

  // What the media tab shows: {item} from the library tree, or {comp} for one
  // of its component entries.  `play` is bumped to audition it -- the tree is
  // where a double-click lands but the transport is the panel's.
  media: {sel: null, play: 0},

  // What is open in the panel's own tab: {key, label, icon, id, comp, ui}.  One
  // at a time -- a second component clicked takes it over.  `id` and `comp` are
  // what it is a panel FOR, and `ui` the element that brought it where the
  // class has no panel of its own (see ui/panels/index.js).
  //
  // Which .vue that comes to is resolved where it is drawn, not here: this is a
  // store, and everything that touches the panel imports it.
  view: null,



  setTab(tab) {
    this.tab = tab
    localStorage.setItem('panelTab', tab)
  },


  showMedia(sel) {
    this.media.sel = sel
    this.setTab('media')
  },


  playMedia() {this.media.play++},


  // A component's own view of itself, claimed by clicking it
  claim(view) {
    this.view = view
    this.setTab('view')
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
  // the one that took it
  release(key) {
    if (this.view?.key != key) return
    this.view = null
    if (this.tab == 'view') this.setTab('inspector')
  },


  // Whatever a component took with it.  A panel outlives the face that opened
  // it -- that is the point of it -- so nothing unmounts to let go of the claim
  // when the component is deleted, or a project is loaded over it.
  releaseID(id) {
    const at = this.view?.id
    if (at != undefined && (id == undefined || at == id ||
      at.startsWith(id + '/'))) this.release(this.view.key)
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
