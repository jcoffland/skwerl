<script>
import {computed}     from 'vue'
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import Input         from './Input.vue'
import PopupMenu     from './PopupMenu.vue'
import Select        from './Select.vue'
import UIView        from './UIView.vue'
import {faceElement, faceTarget, faceTargetSet, faceTargetDel, faceDecoration,
  faceReorder, elRefs, elDir, srcDir, refKey, uiCell, GRID_SIZE, DECORATIONS,
  FACE_TINTS, tintStyle, tintOf} from '../engine/Compound.js'
import {elConfig, elHelp} from './uiElement.js'
import {helpText}    from '../help/index.js'
import {alignBoxes, distributeBoxes, inFace, pxGeometry} from './faceLayout.js'


const NUDGE = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}


// A face element's geometry: the two anchors per axis plus its size
const GEOM = ['l', 'r', 't', 'b', 'w', 'h']

// Kinds a control element can be swapped between.  Every one of them is a view
// of a port's value, so any stands in for any other; a select wants choices,
// from the port or from the element.
const KINDS = ['knob', 'fader', 'number', 'select', 'button']

// Decorations bind nothing, so they are added rather than dragged in
const DECOR = Object.keys(DECORATIONS)

// A tint writes a panel's fill and border together; blank clears both
const TINTS  = ['', ...Object.keys(FACE_TINTS)]
const TINT_LABELS = {'': 'none'}

const ALIGNS = ['left', 'center', 'right']
const SIZES  = ['8pt', '9pt', '10pt', '11pt', '12pt', '14pt', '18pt']

// A fader takes its orientation from the element's shape unless told
const ORIENTS = ['', 'h', 'v']
const ORIENT_LABELS = {'': 'from shape', h: 'horizontal', v: 'vertical'}

// The scale modes portScale.js knows, plus the blank that inherits the port's.
// Linear needs a name of its own, so a log port can be overridden to linear.
const SCALES = ['', 'lin', 'log', 'ratio']
const SCALE_LABELS = {'': 'inherit', lin: 'linear'}
// Blank takes the port's own format, which is where it belongs (see SPEC_KEYS)
const FORMAT_LABELS = {'': 'inherit'}

// The element's own spec overrides -- what it narrows about the port it drives
const SPEC_ROWS = [
  {key: 'min',     label: 'Min'},
  {key: 'max',     label: 'Max'},
  {key: 'step',    label: 'Step'},
  {key: 'default', label: 'Default'},
]


// Elements that are only what they look like, so never a source for anything
const NOT_SRC = ['panel', 'label', 'icon', 'comment']


// The face toolbar, in order.  `need` is what makes a button live, on top of
// Edit UI itself: everything here makes or moves something, which is what that
// mode gates.  `sel` a selection, `one` a single element, `dist` enough of them
// to spread out, `multi` more than one.
const TOOLS = [
  {icon: 'RectangleHorizontalIcon', title: 'Add a panel',
    fn: 'addDecoration', arg: 'panel'},
  {icon: 'TypeIcon', title: 'Add a label', fn: 'addDecoration', arg: 'label'},
  {sep: true},
  {icon: 'AlignFaceIcon', title: 'Align and distribute within the face',
    toggle: true, need: 'multi'},
  {sep: true},
  {icon: 'AlignLeftIcon',   title: 'Align left',   fn: 'align', arg: 'left',   need: 'sel'},
  {icon: 'AlignCenterIcon', title: 'Align center', fn: 'align', arg: 'center', need: 'sel'},
  {icon: 'AlignRightIcon',  title: 'Align right',  fn: 'align', arg: 'right',  need: 'sel'},
  {sep: true},
  {icon: 'AlignTopIcon',    title: 'Align top',    fn: 'align', arg: 'top',    need: 'sel'},
  {icon: 'AlignMiddleIcon', title: 'Align middle', fn: 'align', arg: 'middle', need: 'sel'},
  {icon: 'AlignBottomIcon', title: 'Align bottom', fn: 'align', arg: 'bottom', need: 'sel'},
  {sep: true},
  {icon: 'DistributeHIcon', title: 'Distribute horizontally',
    fn: 'distribute', arg: 'h', need: 'dist'},
  {icon: 'DistributeVIcon', title: 'Distribute vertically',
    fn: 'distribute', arg: 'v', need: 'dist'},
  {sep: true},
  // A face draws in order, so where an element sits IS whether it is behind its
  // group or over it.  The depth readout is what makes "behind" checkable: a
  // panel at 1/12 is a backdrop, the same panel at 12/12 covers the group.
  {icon: 'SendToBackIcon', title: 'Send to back (drawn first)',
    fn: 'reorder', arg: 0, need: 'one'},
  {icon: 'BringToFrontIcon', title: 'Bring to front (drawn last)',
    fn: 'reorder', arg: -1, need: 'one'},
  {depth: true},
  {sep: true},
  {icon: 'Trash2Icon', title: 'Remove the selected elements',
    fn: 'removeSelected', need: 'sel', danger: true},
]


// The face panel: a compound's external face, at the bottom of the screen under
// the graph editor, with the element inspector beside it.  Owns editing of the
// face the way Grid.vue owns the graph -- it renders the face, handles
// select/move/resize at the container level (the elements are dumb renderers
// marked with data-face-index), and emits one `edit` (patch/inverse) per change.
// The parent dispatches it to the compound.
//
// The face and the inspector sit SIDE BY SIDE, not stacked.  Stacked, selecting
// an element grew the inspector and pushed the face down out of view -- so the
// one thing you were looking at moved every time you touched it.
//
// Two modes, on the `Edit UI` toggle in the panel's own corner:
//
//  - off: the face is the live component face.  Its controls work, so the sound
//    can be heard while its own knobs are turned.  Nothing can be moved.
//  - on: the face is editable -- select, drag, resize, nudge, delete, add a
//    decoration, and drop elements dragged in from the subgraph.
//
// What the mode really gates is UIView's transparent overlay -- with it gone the
// controls beneath are live and there is nothing carrying a data-face-index to
// select.  Leaving the mode drops the selection with it: out there every tool
// that acts on one is dead, and there is no overlay left to click beside it on
// to let it go -- so it would sit in the inspector with nothing able to move it.
export default {
  name:       'FaceEditor',
  components: {GridComponent, Input, PopupMenu, Select, UIView},
  emits:      ['edit', 'rename-port', 'msg', 'toggle-ui-edit'],


  // Face elements render inert while editing; this panel owns their pointer
  // interaction.  `faceEdit` is what says whether that is in force -- UIView
  // reads it to decide whether to cover the control at all.
  provide() {
    return {portMap: new GridPortMap, onFace: true, faceState: this.faceState,
      faceEdit: computed(() => this.editing)}
  },


  inject: {
    faceView: {default: () => ({zoom: 1})},
    faceDrag: {default: null},    // {el}: what the grid is dragging in
    uiEdit:   {default: false},   // the mode; the toggle lives on this panel
  },


  props: {compound: {type: Object, default: null}},


  data() {
    return {
      faceState:  {selected: new Set()},   // reactive; injected so elements draw
      band:       null,          // rubber-band rect {left, top, width, height} (px)
      FACE_GRID:  GRID_SIZE,     // face px are grid px; see GRID_SIZE
      resetKey:   0,             // bumped to re-sync the name field after a reject
      tools:      TOOLS,
      kinds:      KINDS,
      tints:      TINTS,
      tintLabels: TINT_LABELS,
      aligns:     ALIGNS,
      sizes:      SIZES,
      scales:     SCALES,
      scaleLabels: SCALE_LABELS,
      formatLabels: FORMAT_LABELS,
      orients:     ORIENTS,
      orientLabels: ORIENT_LABELS,
      specRows:   SPEC_ROWS,
      withinFace: false,         // align/distribute against the face, not the
                                 // selection (always on for a single element)
      dragPos:    null,          // pointer while dragging an element in
      overTarget: null,          // index an inner endpoint is being dropped on
      targetAt:   null,          // target the menu will replace, else it adds
    }
  },


  computed: {
    zoom() {return this.faceView.zoom},


    // Whether the face can be edited.  Everything that MOVES something goes
    // through this; the inspector deliberately does not, so a selection made
    // while editing can still be worked on while listening.
    editing() {return !!this.uiEdit},


    // The library entry the main pane is editing, if it is editing one rather
    // than the project (see App.editLibComponent).  Finishing that edit belongs
    // here: the face IS what a library component is to everything that uses it.
    libEdit() {return this.$root.libEdit},


    // The inspector edits the whole selection; facts that are inherently
    // per-element (type, source, port name) show only for a single one.
    selIndexes() {return [...this.faceState.selected].sort((a, b) => a - b)},


    selEls() {
      const ui = this.compound?.ui || []
      return this.selIndexes.map(i => ui[i]).filter(Boolean)
    },


    sel()   {return this.selIndexes.length == 1 ? this.selIndexes[0] : null},
    multi() {return 1 < this.selEls.length},


    // One element has nothing but the face to align to
    toFace()  {return this.withinFace || this.selEls.length == 1},
    canDist() {return this.selEls.length >= (this.toFace ? 2 : 3)},
    selEl() {return this.sel != null && this.compound ? this.compound.ui[this.sel] : null},
    baseW() {return (this.compound?.width  || 2) * this.FACE_GRID},
    baseH() {return (this.compound?.height || 2) * this.FACE_GRID},

    isPort()   {return this.selEl?.ui == 'port'},

    // A decoration binds nothing, so it has no source, no port and no spec --
    // what it does have is its own looks, which is all the inspector shows.
    isDecor()  {return DECOR.includes(this.selEl?.ui)},
    isPanel()  {return this.selEl?.ui == 'panel'},
    isLabel()  {return this.selEl?.ui == 'label'},
    panelTint(){return tintOf(this.selEl)},

    // Where the selected element sits in the draw order, which is the whole of
    // whether a panel is behind its group or over it
    depth()    {return this.sel == null ? 0 : this.sel + 1},
    faceDepth(){return this.compound?.ui?.length ?? 0},

    // The port the selected element drives, and whether it drives a value at
    // all: anything resolving to one is a control, the rule the inspector uses.
    // Only a control can be swapped for another kind or narrowed.
    selCfg() {return this.selEl ? elConfig(this.compound, this.selEl) : null},


    // What the Help row shows through when it is empty: what this element would
    // say with no override, which is the nearest thing said about it between
    // here and the leaf (see CompoundMap.helpChain).  Asked for without the
    // override, since that is the one candidate this row is offering to
    // replace.  Trimmed to a placeholder -- it is there to say there IS help,
    // not to be read here.
    inheritedHelp() {
      if (!this.selEl) return '—'
      const help = helpText(elHelp(this.compound, {...this.selEl, help: null}))
      return help ? help.trim().replace(/\s+/g, ' ').slice(0, 120) : '—'
    },
    isCtrl() {return !this.isPort && this.selCfg?.value != undefined},
    isEnum() {return this.selCfg?.type == 'enum'},

    // A list of choices, not a range: an enum port, or any port shown as a
    // select -- which then needs choices of its own to list
    isChoice() {return this.isEnum || this.selEl?.ui == 'select'},

    // Formatters, by the name a face element names one with
    formats() {return ['', ...Object.keys(this.$fmts).sort()]},

    // The inner endpoints the selected element stands for, and which of the
    // compound's three maps it is named in -- which is also the inner map its
    // sources come from.
    targets() {return elRefs(this.selEl)},
    dir()     {return this.selEl ? elDir(this.selEl) : null},

    // Only an external input fans out (see elRefs).  An output has one source
    // and a view one subject; those are re-pointed, never added to.
    canFanOut() {return this.dir == 'input' && !this.selEl.state},
    canRemap()  {return !!this.dir && !this.isDecor && !this.canFanOut &&
      this.targets.length == 1},

    // What this element's sources are called, for the menu and the messages
    srcNoun() {
      return {input: 'input', output: 'output', state: 'view'}[this.dir]
    },
    menuLabel() {
      if (this.dir == 'state') return 'Show instead…'
      return this.targetAt == null ? 'Also drive…' : 'Drive instead…'
    },


    // Every inner endpoint of this element's kind not already on the face:
    // components at the top, their endpoints in a flyout.  When re-pointing a
    // target, that target's own endpoint stays on offer -- it is only "taken"
    // by the row being edited.
    targetMenu() {
      const dir = this.dir
      if (!dir) return []
      const comps = this.compound?.data?.graph?.components || {}
      const taken = this.faceSources()
      const keep  = this.targetAt == null ? null : this.targets[this.targetAt]
      const free  = (id, port) => !taken.has(`${dir}:${refKey({id, port})}`) ||
        (keep?.id == id && keep?.port === port)

      return Object.entries(comps).map(([id, comp]) => {
        const items = this.srcItems(comp, dir)
          .filter(it => free(id, it.port))
          .map(it => ({...it, id}))

        return items.length ? {label: id, items} : null
      }).filter(Boolean)
    },

    // An override shows as itself, the port's own spec as the placeholder, so
    // it's clear which one is in force
    choices()     {return (this.selEl?.choices ?? []).join(', ')},
    portChoices() {return (this.selCfg?.choices ?? []).join(', ')},

    // Read output first, matching `out` below, so a port's direction and
    // displayed name never disagree.
    portName() {const e = this.selEl; return e ? (e.output ?? e.input ?? '') : ''},
    compoundName() {return this.compound?.name ?? ''},
    compoundCat()  {return this.compound?.cat  ?? ''},


    bandStyle() {
      const b = this.band
      return b && {position: 'fixed', left: `${b.left}px`, top: `${b.top}px`,
        width: `${b.width}px`, height: `${b.height}px`}
    },


    // Preview of the element being dragged in, drawn at the size and place it
    // will land.  The browser's own drag image can't be transparent, so it is
    // hidden and the face draws this instead (see dragImage.js).
    ghost() {
      const el   = this.faceDrag?.el
      const comp = this.compound?.data?.graph?.components?.[el?.id]
      if (!el || !comp || !this.dragPos) return null

      const ui = {...el.ui, units: 'px', l: 0, t: 0,
        w: Math.round(el.w || 60), h: Math.round(el.h || 40)}
      delete ui.r     // a single anchor per axis: the pointer places it
      delete ui.b

      const z = this.zoom
      return {
        ui, comp,
        id:    el.id,
        block: uiCell(this.compound, this.FACE_GRID),  // as GridComponent gives
        style: {
          left:   `${this.dragPos.left}px`,
          top:    `${this.dragPos.top}px`,
          width:  `${ui.w}px`,
          height: `${ui.h}px`,
          transform: `scale(${z})`, transformOrigin: 'top left',
        },
      }
    },


    srcLabel() {
      const el = this.selEl
      if (!el) return ''
      const refs = elRefs(el)
      if (refs.length) return refs.map(refKey).join(', ')
      return el.input ?? el.output ?? el.state ?? ''
    },
  },


  // The drag begins over the grid, so the ghost has to follow the pointer
  // everywhere, not only once it reaches the face
  watch: {
    // Nothing outside the mode can act on a selection, so it goes with it --
    // and a nudge that hasn't settled is committed rather than lost
    editing(on) {
      if (on) return
      this.commitNudge()
      this.faceState.selected = new Set()
    },


    'faceDrag.el'(el) {
      if (el) document.addEventListener('dragover', this.onDocDrag)
      else {
        document.removeEventListener('dragover', this.onDocDrag)
        this.dragPos = null
      }
    },
  },


  mounted() {
    document.addEventListener('pointerdown', this.onDocDown, true)
    document.addEventListener('keydown', this.onKeyDown, true)
  },
  beforeUnmount() {
    this.commitNudge()   // don't lose a nudge that hasn't settled yet
    document.removeEventListener('pointerdown', this.onDocDown, true)
    document.removeEventListener('keydown', this.onKeyDown, true)
    document.removeEventListener('dragover', this.onDocDrag)
  },


  methods: {
    refKey,      // how a ref reads, for the template (see Compound.js)


    // Deselect when pressing outside the face editor entirely (its own presses
    // are handled by onDown).  A press inside a popup belongs to whatever opened
    // it: `Popup` teleports its menu to the body, so an inspector dropdown is
    // never inside this element -- deselecting would unmount the very control
    // being used.
    // Only while editing: out of edit mode the selection is what the inspector
    // is working on, and a press on the grid to hear something must not throw
    // it away.
    onDocDown(e) {
      if (!this.editing || !this.faceState.selected.size) return
      if (this.$el.contains(e.target) || e.target?.closest?.('.popup')) return
      this.faceState.selected = new Set()
    },


    // Delete removes the selected face elements, arrows nudge them.  Capture
    // phase + stopPropagation so the grid's own handlers don't also fire when
    // the face has a selection.
    onKeyDown(e) {
      if (!this.editing) return
      const dir = NUDGE[e.key]
      if (!dir && e.key != 'Delete' && e.key != 'Backspace') return
      if (document.activeElement?.tagName == 'INPUT') return
      if (!this.faceState.selected.size) return   // let the grid handle its own

      e.preventDefault()
      e.stopPropagation()

      if (!dir) return this.removeSelected()
      const step = e.shiftKey ? 10 : 1
      this.nudge(dir[0] * step, dir[1] * step)
    },


    // Face-space box for a [data-face-index] element (px, unscaled)
    faceBox(el) {
      const cr = el.closest('.component-ui').getBoundingClientRect()
      const r  = el.getBoundingClientRect()
      const z  = this.zoom
      return {l: (r.left - cr.left) / z, t: (r.top - cr.top) / z,
        w: r.width / z, h: r.height / z}
    },


    // --- select / move / resize / rubber-band (container-driven, like Grid) ---
    onDown(e) {
      // Out of edit mode the presses belong to the controls themselves, and
      // there is no overlay carrying a data-face-index to hit anyway
      if (!this.editing || e.button != 0) return
      const div = e.target.closest?.('[data-face-index]')

      if (!div) {                          // empty: start a rubber-band select
        if (!e.shiftKey) this.faceState.selected = new Set()
        this._band = {x0: e.clientX, y0: e.clientY, base: new Set(this.faceState.selected)}
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      const index = +div.dataset.faceIndex

      if (e.shiftKey) {                     // toggle membership, no move
        const s = new Set(this.faceState.selected)
        s.has(index) ? s.delete(index) : s.add(index)
        this.faceState.selected = s
        return
      }

      if (!this.faceState.selected.has(index))   // plain press on an unselected
        this.faceState.selected = new Set([index])

      // Prepare a move (or resize) of every selected element from its start box
      const resize = !!e.target.closest('.resize-grip')
      const items  = [...this.faceState.selected].map(i => ({index: i,
        orig: {...this.compound.ui[i]},
        start: this.faceBox(this.$el.querySelector(`[data-face-index="${i}"]`))}))
      this._drag = {x0: e.clientX, y0: e.clientY, moved: false, resize, items}
      e.currentTarget.setPointerCapture(e.pointerId)
    },


    onMove(e) {
      const z = this.zoom

      if (this._band) {                    // update the rubber-band selection
        const b = this._band
        const box = {left: Math.min(b.x0, e.clientX), top: Math.min(b.y0, e.clientY),
          right: Math.max(b.x0, e.clientX), bottom: Math.max(b.y0, e.clientY)}
        this.band = {left: box.left, top: box.top,
          width: box.right - box.left, height: box.bottom - box.top}
        const sel = new Set(b.base)
        for (const el of this.$el.querySelectorAll('[data-face-index]')) {
          const r = el.getBoundingClientRect()
          if (!(r.right < box.left || box.right < r.left ||
                r.bottom < box.top || box.bottom < r.top))
            sel.add(+el.dataset.faceIndex)
        }
        this.faceState.selected = sel
        return
      }

      const d = this._drag
      if (!d) return
      if (3 < Math.abs(e.clientX - d.x0) || 3 < Math.abs(e.clientY - d.y0))
        d.moved = true
      if (!d.moved) return          // below the threshold it's a click, not a move
      const dx = (e.clientX - d.x0) / z
      const dy = (e.clientY - d.y0) / z

      // Write canonical px {l, t, w, h} (clear r/b so anchors can't derive size)
      for (const it of d.items) {
        const ui = this.compound.ui[it.index], s = it.start
        if (d.resize)
          Object.assign(ui, {units: 'px', l: Math.round(s.l), t: Math.round(s.t),
            w: Math.max(6, Math.round(s.w + dx)), h: Math.max(6, Math.round(s.h + dy)),
            r: undefined, b: undefined})
        else
          Object.assign(ui, {units: 'px', w: Math.round(s.w), h: Math.round(s.h),
            l: Math.round(s.l + dx), t: Math.round(s.t + dy),
            r: undefined, b: undefined})
      }
    },


    onUp(e) {
      try {e.currentTarget.releasePointerCapture(e.pointerId)} catch (_) {}
      if (this._band) {this._band = null; this.band = null; return}
      const d = this._drag
      if (!d) return
      this._drag = null
      if (d.moved) this.emitGeom(d.items)
    },


    // An element's full canonical geometry: px l/t/w/h, both other anchors
    // cleared so they can't derive a conflicting size.
    geomOps(index, next, prev, patch, inverse) {
      for (const k of ['units', ...GEOM]) {
        patch.push(['set', ['ui', index, k], next[k]])
        inverse.push(['set', ['ui', index, k], prev[k]])
      }
    },


    // px is the unit the face is edited in: the first geometry edit converts
    // the whole face out of grid units, so the drags, the align tools and the
    // inspector can't disagree about what a number means.  The conversion is
    // value-preserving -- nothing moves -- and rides along in the edit that
    // triggered it, as one undo step.  `dims` is the face size to convert
    // against; a resize passes the size it started from, so the elements keep
    // the layout they had instead of scaling with the face.
    pxOps(patch, inverse, dims = this.compound) {
      const cell = uiCell(dims, this.FACE_GRID)

      for (const [i, el] of (this.compound?.ui || []).entries()) {
        if (el.units == 'px') continue
        const px = pxGeometry(el, cell)
        this.geomOps(i, {...el, ...px}, el, patch, inverse)
        Object.assign(el, px)
      }
    },


    // Emit a geometry edit with that conversion in front of it.  Callers build
    // their ops first, off the unconverted values, and the conversion's inverse
    // goes last, so undo lands back on the original units.
    emitGeomEdit({patch, inverse, desc}, dims) {
      const pre = [], preInv = []
      this.pxOps(pre, preInv, dims)
      this.$emit('edit',
        {patch: [...pre, ...patch], inverse: [...inverse, ...preInv], desc})
    },


    // One edit for every moved element's full canonical geometry (one undo step)
    emitGeom(items) {
      const patch = [], inverse = []

      for (const it of items)
        this.geomOps(it.index, this.compound.ui[it.index], it.orig, patch, inverse)

      this.emitGeomEdit({patch, inverse,
        desc: items.length > 1 ? 'move elements' : 'move element'})
    },


    // Measured face-space boxes of the selected elements, by ui index.  Read
    // from the DOM like the drag code does, so anchors and units resolve first.
    selBoxes() {
      return this.selIndexes.map(index => {
        const el = this.$el.querySelector(`[data-face-index="${index}"]`)
        return el && {index, box: this.faceBox(el)}
      }).filter(Boolean)
    },


    // Write the given boxes back as one edit
    applyGeom(items, desc) {
      const patch = [], inverse = []

      for (const {index, box} of items) {
        const next = {units: 'px', l: Math.round(box.l), t: Math.round(box.t),
          w: Math.round(box.w), h: Math.round(box.h)}
        this.geomOps(index, next, this.compound.ui[index], patch, inverse)
      }

      this.emitGeomEdit({patch, inverse, desc})
    },


    // Move the selection by (dx, dy) px.  Applied live and committed once the
    // keys stop, so holding an arrow is one undo step rather than thirty.
    nudge(dx, dy) {
      if (!this._nudge) {
        const items = this.selBoxes()
        if (!items.length) return
        this._nudge = items.map(it =>
          ({...it, orig: {...this.compound.ui[it.index]}}))
      }

      for (const it of this._nudge) {
        it.box.l += dx
        it.box.t += dy
        Object.assign(this.compound.ui[it.index], {units: 'px',
          l: Math.round(it.box.l), t: Math.round(it.box.t),
          w: Math.round(it.box.w), h: Math.round(it.box.h),
          r: undefined, b: undefined})
      }

      clearTimeout(this._nudgeTimer)
      this._nudgeTimer = setTimeout(this.commitNudge, 300)
    },


    commitNudge() {
      clearTimeout(this._nudgeTimer)
      const items = this._nudge
      this._nudge = null
      if (items) this.emitGeom(items)
    },


    // The face's content box, in the same space faceBox() measures in
    faceSize() {
      const el = this.$el.querySelector('.component-ui')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {w: r.width / this.zoom, h: r.height / this.zoom}
    },


    // Reference the tools work against: the face, or the selection itself
    ref() {return this.toFace ? this.faceSize() : null},


    // Against the face, elements parked in the gutters (edge ports) keep their
    // place -- they belong to the border, not to the face's layout.
    layoutItems(face) {
      const items = this.selBoxes()
      return face ? items.filter(i => inFace(i.box, face)) : items
    },


    align(edge) {
      const face  = this.ref()
      const items = this.layoutItems(face)
      if (alignBoxes(items.map(i => i.box), edge, face))
        this.applyGeom(items, `align ${edge}${face ? ' in face' : ''}`)
    },


    distribute(axis) {
      const face  = this.ref()
      const items = this.layoutItems(face)
      const dir   = axis == 'h' ? 'horizontally' : 'vertically'
      if (distributeBoxes(items.map(i => i.box), axis, face))
        this.applyGeom(items, `distribute ${dir}${face ? ' in face' : ''}`)
    },


    // Only meaningful with a selection to choose for; a single element is
    // always against the face.
    toggleFace() {if (this.multi) this.withinFace = !this.withinFace},


    // Whether a toolbar button has anything to act on.  Greyed rather than
    // hidden: where a tool sits must not change with what is selected.
    toolOn(t) {
      if (!this.editing) return false

      switch (t.need) {
      case 'sel':   return !!this.selEls.length
      case 'one':   return this.sel != null
      case 'dist':  return this.canDist
      case 'multi': return this.multi
      default:      return true
      }
    },


    onTool(t) {
      if (!this.toolOn(t)) return
      if (t.toggle) return this.toggleFace()
      this[t.fn](t.arg)
    },


    // The value shared by every selected element, or undefined if they differ
    // -- the field then shows blank, so typing always commits to all of them.
    common(key) {
      const els = this.selEls
      const v   = els[0]?.[key]
      return els.every(e => e[key] === v) ? v : undefined
    },


    // Inspector: set one or more props on every selected element, as one edit
    setProp(props) {
      const patch = [], inverse = []

      for (const index of this.selIndexes) {
        const el = this.compound.ui[index]
        if (!el) continue

        for (const [k, v] of Object.entries(props)) {
          patch.push(['set', ['ui', index, k], v])
          inverse.push(['set', ['ui', index, k], el[k]])
        }
      }

      if (!patch.length) return
      const edit = {patch, inverse,
        desc: this.multi ? 'set element props' : 'set props'}

      // A geometry value typed into the inspector is px, like the rest of the
      // editor, so the face converts with it (see pxOps)
      if (GEOM.some(k => k in props)) this.emitGeomEdit(edit)
      else this.$emit('edit', edit)
    },


    // A tint sets a panel's fill and its border together: a border alone reads
    // as a frame around unrelated things, a fill alone as a shadow
    setTint(name) {this.setProp(tintStyle(name))},


    // --- decorations -------------------------------------------------------
    // Added, not dragged: a panel and a heading have no inner endpoint to drag
    // from, which is why the editor could not make one at all before.  Placed
    // at the top left rather than under the pointer -- a click on a toolbar
    // button has no position in the face -- and selected, so the next thing
    // that happens is dragging it where it goes.
    addDecoration(kind) {
      if (!this.editing || !this.compound) return
      const edit = faceDecoration(this.compound, kind, {x: 6, y: 6})
      if (!edit) return

      const {index, ...rest} = edit
      // A panel inserts at the FRONT, which shifts every other element's index
      // along one -- so the old selection would name the wrong elements
      this.faceState.selected = new Set([index])
      this.$emit('edit', rest)
    },


    // Send to back (0) or bring to front (-1).  What a panel needs to be behind
    // its group, and a heading to be over it.
    reorder(to) {
      if (this.sel == null) return
      const edit = faceReorder(this.compound, this.sel, to)
      if (!edit) return

      const {index, ...rest} = edit
      this.faceState.selected = new Set([index])
      this.$emit('edit', rest)
    },


    // --- mapping: what this element stands for inside ----------------------
    // What one inner component offers as a source.  A port comes from the map
    // that names it; a view is not a port at all but one of the component's own
    // elements, so that list comes from its face -- including an element bound
    // to nothing, which draws the whole data bag (see elData) and so is offered
    // under its kind.
    srcItems(comp, dir) {
      if (dir != 'state')
        return Object.entries(comp[`${dir}s`] || {})
          .filter(([, cfg]) => cfg.port !== false)          // never wired
          .map(([port, cfg]) => ({label: port, port, type: cfg.type}))

      const seen = new Set()
      const out  = []
      let   bag  = null       // the one entry for the component's own bag

      for (const ui of comp.ui || []) {
        if (ui.input || ui.output || NOT_SRC.includes(ui.ui)) continue

        // Every element bound to nothing draws the same bag, so they are one
        // source -- named after the one that matches what is being re-pointed,
        // since that is the element it would have been dragged from.
        if (ui.state == undefined) {
          if (!bag || ui.ui == this.selEl?.ui) bag = ui.ui
          continue
        }

        if (seen.has(ui.state)) continue
        seen.add(ui.state)
        out.push({label: ui.state, port: ui.state})
      }

      return bag ? [...out, {label: bag}] : out
    },


    // Pointing an element at another endpoint is the same thing the graph does
    // with a fan-out, so it is offered the two ways an element gets onto a face
    // in the first place: pick one from the menu, or drag it in from the
    // subgraph.  `at` re-points that target instead of adding one.
    async openTargets(e, at = null) {
      this.targetAt = at

      if (!this.targetMenu.length)
        return this.$emit('msg',
          `Every inner ${this.srcNoun} is already on the face`)

      await this.$refs.targets.open(e)
    },


    // `item` comes from the menu or a drop, so it carries the source's type as
    // well as the endpoint; only the endpoint is stored.
    setTarget(item) {
      const at = this.targetAt
      if (this.sel == null) return

      const ref = {id: item.id, port: item.port}
      const cur = at == null ? null : this.targets[at]
      if (cur?.id == ref.id && cur?.port === ref.port) return

      if (this.faceSources().has(`${this.dir}:${refKey(ref)}`))
        return this.$emit('msg', `${refKey(ref)} is already on the face`)

      this.$emit('edit', this.withPortType(at == null
        ? faceTarget(this.compound, this.sel, ref)
        : faceTargetSet(this.compound, this.sel, at, ref), item.type))
    },


    // A port with one source carries whatever that source carries, so its
    // declared type follows it -- left behind, the face lies about what it is.
    withPortType(edit, type) {
      const el = this.selEl
      if (!this.isPort || this.canFanOut || !type) return edit

      const dir  = el.output ? 'outputs' : 'inputs'
      const name = el.output ?? el.input
      const was  = this.compound[dir]?.[name]?.type
      if (was === type) return edit

      return {...edit,
        patch:   [...edit.patch,   ['set', [dir, name, 'type'], type]],
        inverse: [...edit.inverse, ['set', [dir, name, 'type'], was]]}
    },


    // The last one stays: an element with no target is a port wired to nothing
    delTarget(at) {
      if (this.sel == null || this.targets.length < 2) return
      this.$emit('edit', faceTargetDel(this.compound, this.sel, at))
    },


    // Dropped on a target it replaces that one, on the Add row it adds.  The
    // source has to be the same kind of thing the element stands for: an output
    // cannot drive an input, and neither of them is a view.
    onTargetDrop(e, at = null) {
      e.preventDefault()
      this.overTarget = null

      const raw = e.dataTransfer?.getData('application/x-face-el')
      if (!raw) return
      const el = JSON.parse(raw)

      if (srcDir(el.ui, el.out) != this.dir)
        return this.$emit('msg', `This element takes an inner ${this.srcNoun}`)

      this.targetAt = at
      this.setTarget({id: el.id, port: el.port, type: el.type})
    },


    onTargetOver(e, at = null) {
      this.acceptDrag(e)
      this.overTarget = at ?? -1      // -1 is the Add row
    },


    // A spec override is a plain number, and blanking the field clears it --
    // the element then inherits that part of the port's spec again
    setSpec(key, raw) {
      const s = String(raw ?? '').trim()
      this.setProp({[key]: s ? +s : undefined})
    },


    // Comma separated.  A port that isn't an enum takes numbers, so a select
    // over one is a list of named values rather than choice strings.
    setChoices(raw) {
      const parts = String(raw ?? '').split(',').map(s => s.trim()).filter(Boolean)
      const num   = !this.isEnum

      this.setProp({choices: parts.length
        ? parts.map(s => num && !isNaN(+s) ? +s : s) : undefined})
    },


    // Rename a port's external name (parent handles the config edit + checks)
    renamePort(newName) {
      if (!this.isPort) return
      this.resetKey++            // re-sync the field whether it's accepted or not
      this.$emit('rename-port', {index: this.sel, out: !!this.selEl.output,
        oldName: this.portName, newName})
    },


    // Name the compound itself (its display name)
    setCompoundName(name) {
      name = String(name ?? '').trim()
      if (!name || name == this.compound.name) return
      this.$emit('edit', {patch: [['set', ['name'], name]],
        inverse: [['set', ['name'], this.compound.name]], desc: 'name compound'})
    },


    // Which palette group it lands in, once it is in a library
    setCompoundCat(cat) {
      cat = String(cat ?? '').trim()
      if (!cat || cat == this.compound.cat) return
      this.$emit('edit', {patch: [['set', ['cat'], cat]],
        inverse: [['set', ['cat'], this.compound.cat]], desc: 'set category'})
    },


    // Remove all selected face elements, and the external port a port element
    // declared.  ui entries are deleted high-index-first so earlier indices stay
    // valid; inverse is built as the exact reverse so undo restores them.
    removeSelected() {
      const c = this.compound
      if (!c || !this.faceState.selected.size) return
      const clone = o => o == null ? undefined : JSON.parse(JSON.stringify(o))
      const patch = [], inverse = []
      const add = (op, inv) => {patch.push(op); inverse.unshift(inv)}

      for (const index of [...this.faceState.selected].sort((a, b) => b - a)) {
        const el = c.ui[index]
        if (!el) continue
        if (el.ui == 'port') {
          const name = el.output ?? el.input
          const dir  = el.output ? 'outputs' : 'inputs'
          if (c[dir]?.[name] != null)
            add(['del', [dir, name]], ['set', [dir, name], clone(c[dir][name])])
        }
        add(['del', ['ui', index]], ['ins', ['ui', index], clone(el)])
      }
      this.faceState.selected = new Set()
      this.$emit('edit', {patch, inverse, desc: 'remove elements'})
    },


    // Every inner endpoint already exposed on the face, so the same element
    // can't be added twice -- adding a duplicate would share its external port,
    // and deleting one would orphan both.  Keyed by the direction that uses it:
    // an inner component's input and its output routinely share a name (audio
    // in, audio out), and they are not the same endpoint.
    faceSources() {
      const set = new Set()

      for (const u of this.compound?.ui || []) {
        const dir = elDir(u)
        for (const r of elRefs(u)) set.add(`${dir}:${refKey(r)}`)
      }

      return set
    },


    faceRect() {return this.$el.querySelector('.component-ui')
      ?.getBoundingClientRect()},


    // Face-space px under the pointer, which is what a drop stores
    dropPos(e) {
      const cr = this.faceRect()
      if (!cr) return null
      const z = this.zoom
      return {x: Math.max(0, Math.round((e.clientX - cr.left) / z)),
        y: Math.max(0, Math.round((e.clientY - cr.top) / z))}
    },


    // A drop target must cancel dragenter as well as dragover, and name the
    // effect -- the face is full of child elements to cross (see Grid)
    acceptDrag(e) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },


    // Where to draw the ghost: over the face, exactly where the drop will put
    // the element (so it snaps to what it will become); anywhere else, on the
    // pointer, so it's visible from the moment the drag leaves the grid element.
    onDocDrag(e) {
      const cr = this.faceRect()
      const on = cr && cr.left <= e.clientX && e.clientX <= cr.right &&
        cr.top <= e.clientY && e.clientY <= cr.bottom

      if (!on) return this.dragPos = {left: e.clientX, top: e.clientY}

      const p = this.dropPos(e)
      this.dragPos =
        {left: cr.left + p.x * this.zoom, top: cr.top + p.y * this.zoom}
    },


    // Add: a subgraph element dragged onto the face (HTML5 DnD across panes)
    onDrop(e) {
      e.preventDefault()
      this.dragPos = null
      if (!this.editing) return
      const raw = e.dataTransfer?.getData('application/x-face-el')
      const compUI = this.$el.querySelector('.component-ui')
      if (!raw || !this.compound || !compUI) return
      const el = JSON.parse(raw)

      if (this.faceSources().has(`${srcDir(el.ui, el.out)}:${refKey(el)}`))
        return this.$emit('msg', 'That element is already on the face')

      const pos = this.dropPos(e)
      // The payload's dims are unscaled grid px, which is exactly what the face
      // stores -- the element keeps the size it has in the subgraph.
      el.w = Math.round(el.w || 60)
      el.h = Math.round(el.h || 40)
      this.$emit('edit', faceElement(this.compound, el, pos))
    },


    // Ctrl-wheel zooms the face
    onWheel(e) {
      if (!e.ctrlKey) return
      this.faceView.zoom =
        Math.max(0.3, Math.min(4, this.zoom * (e.deltaY < 0 ? 1.1 : 0.9)))
    },


    // Resize the compound's own face (its grid width/height) via its grip.  The
    // face converts to px up front, against the size it starts from, so the
    // elements hold their place through the drag instead of scaling with it.
    onFaceResize() {
      const el = this.$el.querySelector('.fe-stage .grid-component')
      if (!el || !this.compound || !this.editing) return
      this._fr = {rect: el.getBoundingClientRect(), pre: [], preInv: [],
        w0: this.compound.width, h0: this.compound.height}
      this.pxOps(this._fr.pre, this._fr.preInv)
      document.addEventListener('pointermove', this.onFaceResizeMove)
      document.addEventListener('pointerup',   this.onFaceResizeUp)
    },
    onFaceResizeMove(e) {
      if (!this._fr) return
      const gs = this.FACE_GRID * this.zoom
      this.compound.width  = Math.max(1, Math.round((e.clientX - this._fr.rect.left) / gs))
      this.compound.height = Math.max(1, Math.round((e.clientY - this._fr.rect.top)  / gs))
    },
    onFaceResizeUp() {
      const fr = this._fr
      this._fr = null
      document.removeEventListener('pointermove', this.onFaceResizeMove)
      document.removeEventListener('pointerup',   this.onFaceResizeUp)
      if (!fr) return

      const {width, height} = this.compound
      // The conversion has already been applied locally, so it must be sent
      // even when the grip was only clicked
      if (!fr.pre.length && width == fr.w0 && height == fr.h0) return

      this.$emit('edit', {
        patch:   [...fr.pre, ['set', ['width'], width],
          ['set', ['height'], height]],
        inverse: [['set', ['width'], fr.w0], ['set', ['height'], fr.h0],
          ...fr.preInv],
        desc: 'resize face'})
    },
  },
}
</script>


<template lang="pug">
.face-editor(:class="{editing}", @wheel="onWheel")
  .fe-head
    //- Everything that makes, orders or moves an element, on one bar over the
    //- face it acts on -- rather than in the inspector beside it, where half of
    //- it appeared and disappeared with the selection.  Decorations belong here
    //- too: they are the one kind with no endpoint to drag in from.
    .fe-tools
      template(v-for="(t, i) in tools", :key="i")
        .fe-sep(v-if="t.sep")
        span.fe-depth(v-else-if="t.depth") {{depth}}/{{faceDepth}}
        .fe-tool(v-else, :title="t.title", @click="onTool(t)",
          :class="{off: !toolOn(t), active: t.toggle && toFace, danger: t.danger}")
          component(:is="t.icon", :size="16")
    .fe-spacer
    //- Text, not icons like the tools: these two decide what becomes of the
    //- work, and that is not guessable from a glyph
    template(v-if="libEdit")
      .fe-lib.save(title="Save the library component and close the editor",
        @click="$root.saveLibEdit()") Save
      .fe-lib(title="Close the editor without saving",
        @click="$root.closeLibEdit()") Discard
    span.fe-hint(v-if="!editing") controls are live
    .fe-mode(:class="{active: editing}",
      title="Edit the face: move elements, and drag them in from the graph",
      @click="$emit('toggle-ui-edit')") Edit UI

  .fe-body
    //- The inspector, BESIDE the face rather than above it, so selecting an
    //- element cannot move the thing being selected.  Live in both modes, and
    //- on the left, under the side panel it used to be part of -- the details
    //- for what is selected stay on the same edge wherever they are shown.
    .fe-inspect
      //- The compound's own identity, only while nothing on it is selected: the
      //- inspector answers for one thing at a time, and once an element is
      //- picked that is the thing being asked about.
      template(v-if="!selEls.length")
        .fe-row
          span.fe-label Name
          Input.fe-name(:modelValue="compoundName", @change="setCompoundName")
        .fe-row
          span.fe-label Category
          Input.fe-name(:modelValue="compoundCat", @change="setCompoundCat")
        .fe-none
          | {{editing ? 'Select an element' :
          |   'Turn on Edit UI to select an element'}}
      template(v-else)
        .fe-row(v-if="multi")
          span.fe-label Selected
          span.fe-value {{selEls.length}} elements
        //- First, because it is what the element says on the face and the most
        //- changed thing about one
        .fe-row(v-if="!isDecor")
          span.fe-label Label
          Input.fe-name(:modelValue="common('label')", placeholder="—",
            @change="setProp({label: $event})")
        //- What is inherently per-element -- type, source, port name, its spec --
        //- needs a single one; the geometry below takes the whole selection.
        template(v-if="selEl")
          .fe-row
            span.fe-label Type
            Select.fe-sel(v-if="isCtrl", :modelValue="selEl.ui", :choices="kinds",
              @change="setProp({ui: $event})")
            span.fe-value(v-else) {{selEl.ui}}
          .fe-row(v-if="isPort")
            span.fe-label Name
            Input.fe-name(:key="`pn:${resetKey}`", :modelValue="portName",
              @change="renamePort")
          //- What this element stands for inside.  An external input drives every
          //- inner input listed; an output and a view have one subject, which can
          //- still be re-pointed.  Click one to send it somewhere else, or drop
          //- one on it; the last of a fan-out can't be given up.
          .fe-row.fe-src.wide(v-if="canFanOut || canRemap")
            span.fe-label Source
            .fe-targets
              .fe-target(v-for="(t, i) in targets", :key="refKey(t)",
                  :class="{over: overTarget == i}",
                  @dragenter="onTargetOver($event, i)",
                  @dragover="onTargetOver($event, i)",
                  @dragleave="overTarget = null", @drop="onTargetDrop($event, i)")
                span.fe-tname(:title="refKey(t)",
                  @click="openTargets($event, i)") {{refKey(t)}}
                .fe-tdel(v-if="canFanOut && 1 < targets.length",
                  title="Remove target", @click="delTarget(i)") ×
              .fe-tadd(v-if="canFanOut", :class="{over: overTarget == -1}",
                @click="openTargets", @dragenter="onTargetOver",
                @dragover="onTargetOver", @dragleave="overTarget = null",
                @drop="onTargetDrop") + Add target
              PopupMenu(ref="targets", :label="menuLabel", :menu="targetMenu",
                @select="setTarget")
          //- A decoration has no source at all -- that is what it is for
          .fe-row.wide(v-else-if="!isDecor")
            span.fe-label Source
            span.fe-value(:title="srcLabel") {{srcLabel}}
        .fe-row
          span.fe-label Left
          Input.fe-num(:modelValue="common('l')", format="int", placeholder="—",
            @change="setProp({l: $event})")
        .fe-row
          span.fe-label Top
          Input.fe-num(:modelValue="common('t')", format="int", placeholder="—",
            @change="setProp({t: $event})")
        .fe-row
          span.fe-label Width
          Input.fe-num(:modelValue="common('w')", format="int", placeholder="—",
            @change="setProp({w: $event})")
        .fe-row
          span.fe-label Height
          Input.fe-num(:modelValue="common('h')", format="int", placeholder="—",
            @change="setProp({h: $event})")

        //- What the inspector's help box says about this element (Markdown).
        //- Blank inherits what it drives -- the port's or the view's own help,
        //- live, so a fix in the source reaches every face that shows it.  Set
        //- here it is an override, and this face keeps saying this.
        .fe-row.wide.fe-helprow
          span.fe-label Help
          textarea.fe-help(:value="common('help') ?? ''",
            :placeholder="inheritedHelp", spellcheck="false",
            @change="setProp({help: $event.target.value.trim() || undefined})")

        //- A decoration's only content is how it looks.  A heading reads its own
        //- `text` (not `label`, which belongs to a control's port), and a panel
        //- takes a tint rather than raw CSS -- one hue, fill and border together.
        template(v-if="isLabel")
          .fe-row
            span.fe-label Text
            Input.fe-name(:modelValue="common('text')", placeholder="—",
              @change="setProp({text: $event})")
          .fe-row
            span.fe-label Align
            Select.fe-sel(:modelValue="selEl.align ?? 'right'", :choices="aligns",
              @change="setProp({align: $event})")
          .fe-row
            span.fe-label Size
            Select.fe-sel(:modelValue="selEl.fontSize ?? '11pt'", :choices="sizes",
              @change="setProp({fontSize: $event})")

        template(v-if="isPanel")
          .fe-row
            span.fe-label Tint
            Select.fe-sel(:modelValue="panelTint", :choices="tints",
              :labels="tintLabels", @change="setTint")
          .fe-row
            span.fe-label Radius
            Input.fe-num(:modelValue="selEl.radius ?? null", format="int",
              placeholder="3", @change="setProp({radius: $event})")

        //- What this element narrows about the port it drives: its own throw, not
        //- the port's contract, so the inner control and any wire keep the full one
        template(v-if="isCtrl")
          .fe-row
            span.fe-label Format
            Select.fe-sel(:modelValue="selEl.format ?? ''", :choices="formats",
              :labels="formatLabels",
              @change="setProp({format: $event || undefined})")
          .fe-row(v-if="selEl.ui == 'fader'")
            span.fe-label Orient
            Select.fe-sel(:modelValue="selEl.orient ?? ''", :choices="orients",
              :labels="orientLabels",
              @change="setProp({orient: $event || undefined})")
          .fe-row(v-if="isChoice")
            span.fe-label Choices
            Input.fe-name(:modelValue="choices", :placeholder="portChoices || '—'",
              @change="setChoices")
          template(v-else)
            .fe-row(v-for="r in specRows", :key="r.key")
              span.fe-label {{r.label}}
              Input.fe-num(:modelValue="selEl[r.key] ?? null",
                :placeholder="String(selCfg[r.key] ?? '—')",
                @change="setSpec(r.key, $event)")
            .fe-row
              span.fe-label Scale
              Select.fe-sel(:modelValue="selEl.scale ?? ''",
                :choices="scales", :labels="scaleLabels",
                @change="setProp({scale: $event || undefined})")

    .fe-stage(@pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
      @pointercancel="onUp", @dragstart.prevent="",
      @dragenter="acceptDrag", @dragover="acceptDrag", @drop="onDrop")
      .fe-sizer(:style="{width: `${baseW * zoom}px`, height: `${baseH * zoom}px`}")
        GridComponent(:comp="compound", :gridSize="FACE_GRID", :noMenu="true",
          :style="{transform: `scale(${zoom})`, transformOrigin: 'top left'}",
          @start-resize="onFaceResize")

  .fe-band(v-if="band", :style="bandStyle")

  //- Drag preview: the native drag image is hidden (see dragImage.js)
  .fe-ghost(v-if="ghost", :style="ghost.style")
    UIView(:id="ghost.id", :comp="ghost.comp", :ui="ghost.ui",
      :block="ghost.block")
</template>


<style lang="stylus">
.fe-band
  position fixed
  z-index 200
  pointer-events none
  border 1px solid #4a9eff
  background rgba(#4a9eff, 0.15)

.fe-ghost
  position fixed
  z-index 200
  pointer-events none
  opacity 0.8

// A tab of the bottom panel: a header, then the face and the inspector side by
// side.  Side by side is the point -- stacked, selecting an element grew the
// inspector and pushed the face out of view.  The height is the panel's (see
// panelState.js).
.face-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  background #101010

  .fe-head
    display flex
    align-items center
    gap 6px
    flex-shrink 0
    padding 3px 8px
    background #0e0e0e
    border-bottom 1px solid #2a2a2a

    .fe-spacer
      flex 1

    .fe-hint
      font-size 8pt
      color #666

    // Make / align / order / remove.  Greyed out rather than dropped when there
    // is nothing for one to act on, so no button moves under the pointer.
    .fe-tools
      display flex
      align-items center
      gap 1px

      .fe-tool
        display flex
        padding 3px
        color #bbb
        cursor pointer
        border-radius 3px

        &:hover
          color #fff
          background #333

        &.active
          background #2b4a6b
          color #fff

        &.danger:hover
          color #f88
          background #411

        &.off
          opacity 0.25
          cursor default

          &:hover
            color #bbb
            background none

      .fe-sep
        width 1px
        align-self stretch
        margin 2px 5px
        background #3a3a3a

      // Where the selected element sits in the draw order (see TOOLS)
      .fe-depth
        margin 0 3px
        font-size 8pt
        color #777

    // Finish a library edit.  Same shape as the mode toggle beside it, since
    // the two are the same kind of thing: what this panel is doing right now.
    .fe-lib
      cursor pointer
      padding 2px 8px
      border-radius 3px
      border 1px solid #3a3a3a
      color #ccc
      font-size 9pt

      &:hover
        color #fff
        border-color #666

      &.save
        background #2b6b3a
        border-color #3a8a4c
        color #fff

        &:hover
          background #37804a

    // The mode toggle, in the panel's own corner -- it belongs to the face, not
    // to the breadcrumb, where it used to sit a long way from what it affects
    .fe-mode
      cursor pointer
      padding 2px 8px
      border-radius 3px
      border 1px solid #3a3a3a
      color #aaa
      font-size 9pt

      &:hover
        color #fff

      &.active
        background #4a9eff
        border-color #4a9eff
        color #fff

  .fe-body
    flex 1
    display flex
    min-height 0

  .fe-stage
    flex 1
    min-width 0
    overflow auto
    padding 10px
    background #0d0d0d
    // Which mode is in force has to be readable from the face itself, not only
    // from the state of a button in the corner: in one of them a click turns a
    // knob and in the other it picks the knob up.
    box-shadow inset 0 0 0 1px rgba(#000, 0)

    .fe-sizer
      position relative

  &.editing .fe-stage
    box-shadow inset 0 0 0 1px rgba(#4a9eff, 0.45)

  // Two columns: every field here is short -- a number, a name, a dropdown --
  // and one per line ran the ones that matter off the bottom of the panel.
  // What wants the room says so (`wide`): a source list, a label, a text.
  .fe-inspect
    flex-shrink 0
    width 330px
    overflow-y auto
    padding 8px 10px
    border-right 1px solid #2a2a2a
    display grid
    grid-template-columns 1fr 1fr
    align-content start
    gap 4px 10px

    .fe-none
      grid-column 1 / -1
      padding 6px 0
      font-size 8.5pt
      color #666

    .fe-row
      display flex
      align-items center
      gap 6px
      min-width 0

      &.wide
        grid-column 1 / -1

        // A source is a name, not a field: it takes the room the row gives it
        .fe-value
          max-width none

      // Markdown, so it is written on more than one line -- the label goes to
      // the top of it rather than the middle of a box three rows tall
      &.fe-helprow
        align-items flex-start

      .fe-help
        flex 1
        min-width 0
        height 54px
        padding 2px 4px
        resize vertical
        color #ddd
        background #000
        border 1px solid #3a3a3a
        border-radius 3px
        font-family inherit
        font-size 9pt
        line-height 1.3

        &::placeholder
          color #666
          font-style italic

      .fe-label
        flex 0 0 54px      // never squeezed, so every field starts on one line
        font-size 8pt
        color #888
        text-transform uppercase
        white-space nowrap
        overflow hidden

      // A field is a number, a short name or a dropdown, and one column wide.
      // `min-width 0` is what lets it be: an <input> is a flex item whose
      // automatic minimum is the browser's intrinsic width for it, which is
      // wider than the column -- so every row overflowed into the next one.
      .fe-name, .fe-num, .fe-sel, .fe-value
        flex 1
        min-width 0
        max-width 104px

      .fe-value
        font-size 10pt
        color #ddd
        white-space nowrap
        overflow hidden
        text-overflow ellipsis

      .fe-name, .fe-num
        text-align left
        color #ddd
        background #000
        border 1px solid #3a3a3a
        border-radius 3px

      .fe-sel
        height 22px

      // One row per inner endpoint the element drives, plus the way to add one
      &.fe-src
        align-items flex-start

      .fe-targets
        flex 1
        display flex
        flex-direction column
        gap 2px
        min-width 0

        .fe-target
          display flex
          align-items center
          gap 4px
          padding 1px 2px 1px 5px
          background #1a1a1a
          border 1px solid #333
          border-radius 3px

          &.over
            border-color #4a9eff
            background rgba(#4a9eff, 0.15)

          .fe-tname
            flex 1
            font-size 9pt
            color #ddd
            white-space nowrap
            overflow hidden
            text-overflow ellipsis
            cursor pointer

            &:hover
              color #fff
              text-decoration underline

          .fe-tdel
            padding 0 3px
            color #888
            cursor pointer

            &:hover
              color #f66

        .fe-tadd
          padding 2px 5px
          font-size 8.5pt
          color #888
          text-align center
          border 1px dashed #3a3a3a
          border-radius 3px
          cursor pointer

          &:hover
            color #ddd
            border-color #555

          &.over
            color #fff
            border-color #4a9eff
            border-style solid
            background rgba(#4a9eff, 0.15)

</style>
