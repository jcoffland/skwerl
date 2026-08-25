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

// The key a component's own face claims the panel under.  The grid is what
// claims it -- a click on a component lands there -- and the face is what draws
// under it, so both name it from here (see PanelFace.vue).
export const faceKey = id => `face:${id}`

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

  // The component view holding the panel: {key, label, icon}.  One at a time --
  // a second component clicked takes it over -- and the view itself teleports
  // into `slot`, so opening one never rebuilds its canvas.
  view: null,
  slot: null,


  setTab(tab) {
    this.tab = tab
    localStorage.setItem('panelTab', tab)
  },


  showMedia(sel) {
    this.media.sel = sel
    this.setTab('media')
  },


  playMedia() {this.media.play++},


  // A component's own view of itself, claimed by clicking its face
  claim(key, label, icon) {
    this.view = {key, label, icon}
    this.setTab('view')
  },


  // Only its own claim: a view that has already been taken over must not close
  // the one that took it (unmount order is not the order they were claimed in)
  release(key) {
    if (this.view?.key != key) return
    this.view = null
    if (this.tab == 'view') this.setTab('inspector')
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
