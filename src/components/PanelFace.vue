<script>
import UIView       from './UIView.vue'
import GridPortMap  from './GridPortMap.js'
import panelView    from '../ui/panelView.js'
import {faceKey}    from './panelState.js'
import {isPortEl}   from './uiElement.js'
import {pxGeometry} from './faceLayout.js'
import {uiCell, GRID_SIZE} from '../engine/Compound.js'
import PopupMenu from './PopupMenu.vue'
import {growShown, growDim, growEl, growCount, growHit} from '../engine/grow.js'

// Shortest a stretching band is squeezed to.  A panel dragged down to nothing
// would otherwise leave a fader with no travel at all.
const MIN_BAND = 40

// What `panel` replaces
const GEOMETRY = ['l', 'r', 't', 'b', 'w', 'h']


// An element's layout here, where it may want another one: a stack a 3-cell
// face has no choice but to build downwards is one row in a panel a screen
// wide.  `panel` states the geometry WHOLE rather than merging into it -- an
// `r` the grid layout set would otherwise survive into a placement stated as
// `l` and `w`, and stretch the element across the panel between them.  Any
// other key it carries just overrides that key.
function panelEl(el) {
  if (!el.panel) return el

  const out = {...el}
  for (const key of GEOMETRY) delete out[key]

  return Object.assign(out, el.panel)
}


// A component's face alone, filling the bottom panel: no box, no header, no
// ports -- just what it draws and what drives it, at whatever size the panel
// has.  For the components a grid cell is too small for: a spectrum, a
// Lissajous, a mixer.
//
// Nothing is scaled.  This is the component at panel size, which is the size it
// would be resized to on the grid: the cell stays what it is there, so the box
// covers MORE cells rather than bigger ones.  An element pinned to the edges
// fills the panel; one a quarter of a cell tall is still a quarter of a cell
// tall, its text the size it always is rather than stretched with the plot.
//
// `expand` says which of two layouts the class wants:
//
//   true       the panel is the box, as above
//   {fit: n}   the face keeps its own width instead, its cell at most n grid
//              cells, centred: for a face of controls, which a wide panel
//              would otherwise strand at either edge.  The height left over
//              goes to the elements marked `stretch`; the rest keep their size.
//
// An element with more room than it was laid out for can also ask for a layout
// of its own here -- see panelEl.
//
// Live, like any other face: the elements are the real controls and the real
// views, subscribed the same way, so this is the component and not a picture of
// it.  A second copy of a face is fine -- engine subscriptions are refcounted.
export default {
  name:       'PanelFace',
  components: {UIView, PopupMenu},
  mixins:     [panelView],
  emits:      ['del-strip'],

  // A port map of its own, and not the grid's.  A teleport keeps its logical
  // parent, so the grid's would be injected here -- and every element bound to
  // an input registers where a wire meets it (see UIView), so these copies at
  // panel size would move the grid's wires and then delete their anchors on the
  // way out.  Nothing reads this one; it is here to be written to.
  provide() {return {portMap: new GridPortMap}},


  props: {
    id:    {type: String, default: ''},
    comp:  {type: Object, required: true},
    wired: {type: Object, default: null},   // its wired ports, by side
  },


  // `menuStrip` is the strip the context menu was opened over, or -1
  data() {return {w: 0, h: 0, menuStrip: -1}},


  computed: {
    viewLabel() {return this.comp.name ?? this.comp.type},
    viewIcon()  {return 'fa-window-maximize'},


    // Deleting the strip the pointer landed on, and nothing else: everything a
    // component's own menu carries belongs on the grid, where the component is
    // (see GridComponent)
    menu() {
      return 0 <= this.menuStrip && 1 < growCount(this.comp)
        ? [{name: 'del-strip', label: `Delete ${this.comp.grow.noun ?? 'strip'}` +
          ` ${this.menuStrip + 1}`}] : []
    },


    // Claimed by the grid, which is where the click that opens this lands (see
    // Grid.onComponentPointerDown), so the key is the component and not this
    // instance of the view.
    viewKey() {return faceKey(this.id)},


    mode() {
      return this.comp.expand === true ? {} : this.comp.expand || {}
    },


    // Px per grid cell.  The grid's own, so what the panel changes is how many
    // cells there is room for and not how big one is -- which is what makes an
    // element keep the size it has on the grid.
    //
    // A fitted face is the exception: it keeps its own width, so its cell is
    // whatever fits that width, capped.  With a band to take the slack the cell
    // follows the width alone, the rows outside the band being the ones meant
    // to keep their size whatever room there is (see slack).
    cell() {
      if (!this.w || !this.h) return uiCell(this.comp)

      const fit = this.mode.fit
      if (!fit) return {w: GRID_SIZE, h: GRID_SIZE}

      const w   = this.w / this.comp.width
      const cap = fit === true ? Infinity : fit * GRID_SIZE
      const c   = this.band
        ? Math.min(cap, w) : Math.min(cap, w, this.h / this.comp.height)

      return {w: c, h: c}
    },


    // The rows that take up the slack, in cells: where they end, and how much
    // of the face they are.  They overlap -- a fader sits on its own meter --
    // so it is the span and not the sum.
    band() {
      let top = Infinity, bottom = 0

      for (const {el} of this.shownUI) {
        if (!el.stretch) continue
        const t = el.t ?? 0
        top     = Math.min(top, t)
        bottom  = Math.max(bottom, t + (el.h ?? 1))
      }

      return bottom ? {top, bottom, h: bottom - top} : null
    },


    // Everything the face draws except its ports: a wire has nowhere to land
    // here, and the strips they hang in are not part of the box (see
    // faceLayout.inFace).  Growing components hide and grey the same as on the
    // grid (see engine/grow.js).
    shownUI() {
      return (this.comp.ui || [])
        .map((el, i) => ({el: panelEl(growEl(this.comp, el)), i,
          dim: growDim(this.comp, el, this.wired)}))
        .filter(({el}) => growShown(this.comp, el, this.wired) && !isPortEl(el))
    },


    // What the band gets on top of its own height: the panel, less the rows
    // that keep theirs.  Negative in a panel shorter than the face, which comes
    // out of the band -- down to a floor, so it cannot be squeezed away.
    //
    // Zero with no band at all: a fitted face is then its own size, centred in
    // the panel rather than stretched down it.
    slack() {
      const band = this.band
      if (!band || !this.mode.fit) return 0

      const bandH = band.h * this.cell.h
      const rest  = this.comp.height * this.cell.h - bandH

      return Math.max(MIN_BAND - bandH, Math.round(this.h - rest - bandH))
    },


    // The elements in px, the slack handed to the rows that stretch and the
    // ones below them moved down by it.  A row anchored to the bottom edge is
    // left alone: the box grew with the slack, so it already follows.
    laidOut() {
      const els = this.shownUI.map(e =>
        ({...e, el: {...e.el, ...pxGeometry(e.el, this.cell)}}))
      const slack = this.slack
      if (!slack) return els

      // Where the stretching rows end, so what is under them can be told from
      // what is beside them
      let end = 0
      for (const {el} of els)
        if (el.stretch) end = Math.max(end, (el.t ?? 0) + el.h)

      for (const {el} of els)
        if (el.stretch) el.h += slack
        else if (el.t != null && end <= el.t) el.t += slack

      return els
    },


    // Whether the panel has been measured.  Nothing is laid out until it has:
    // the observer reports after the first render, and an element built into a
    // box that is not the one it will be shown in draws itself at the wrong
    // size -- once, if it re-measures, and for good if it does not.
    measured() {return !!(this.w && this.h)},


    // The box the elements are laid out in, centred in the panel.  The panel
    // itself, so the component covers it; a fitted face is as big as its own
    // cells make it, plus whatever the band took.
    box() {
      if (!this.mode.fit) return {w: this.w, h: this.h}

      return {w: this.comp.width * this.cell.w,
        h: this.comp.height * this.cell.h + this.slack}
    },


    // compW and compH come from this, so it is what the edge anchors measure
    // against (see UIView.dims).  The elements are px, so it does not scale
    // them: it is the box, in the units the box is stated in.
    block() {
      return {w: this.box.w / this.comp.width,
        h: this.box.h / this.comp.height}
    },


    boxStyle() {return {width: `${this.box.w}px`, height: `${this.box.h}px`}},
  },


  methods: {
    // Where the menu was opened, as the strip it landed on.  The face here is
    // the component at panel size, so the box still spans its own cells and the
    // hit is the same fraction of it that it is on the grid (see growHit).
    onContextMenu(e) {
      const r = this.$refs.face?.getBoundingClientRect()
      if (!r) return

      this.menuStrip = growHit(this.comp, {x: (e.clientX - r.left) / r.width,
        y: (e.clientY - r.top) / r.height})

      if (this.menu.length) this.$refs.menu.open(e)
    },


    onMenu(item) {
      if (item.name == 'del-strip')
        this.$emit('del-strip', {id: this.id, at: this.menuStrip})
    },


    onResize([e]) {
      this.w = e.contentRect.width
      this.h = e.contentRect.height
    },


    // The observer follows the teleported body, which only exists while the
    // panel is showing this view
    watchBox(el) {
      this.ro?.disconnect()
      if (!el) return this.ro = null

      this.ro = new ResizeObserver(this.onResize)
      this.ro.observe(el)
    },
  },


  watch: {
    // Measured afresh every time it opens: the panel may have been dragged to
    // another size while this was away, and a stale one is as wrong as none
    expanded(on) {
      if (!on) this.w = this.h = 0
      this.$nextTick(() => this.watchBox(this.$refs.body))
    },
  },


  unmounted() {this.ro?.disconnect()},
}
</script>


<template lang="pug">
//- The body is what is measured, so it is outside the wait for a measurement
teleport(v-if="expanded", :to="viewSlot")
  .pf-body(ref="body")
    //- The face here is the one worth working on -- a console's channels at a
    //- size the grid cannot give them -- so a strip is deleted from it too.
    //- Teleported, so the grid component's own menu is nowhere near it.
    PopupMenu(ref="menu", :label="comp.name ?? comp.type", :menu="menu",
      @select="onMenu")
    .pf-face(v-if="measured", ref="face", :style="boxStyle",
      @contextmenu.prevent="onContextMenu")
      UIView(v-for="e of laidOut", :key="e.i", :id="id", :comp="comp",
        :ui="e.el", :uiIndex="e.i", :block="block", :dim="e.dim")
</template>


<style lang="stylus">
.pf-body
  display flex
  flex 1
  min-width 0
  min-height 0
  align-items center
  justify-content center
  overflow hidden

  .pf-face
    position relative
    flex none
</style>
