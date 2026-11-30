<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {computed}     from 'vue'
import GridComponent from './GridComponent.vue'
import GridPortMap   from './GridPortMap.js'
import Input         from './Input.vue'
import PopupMenu     from './PopupMenu.vue'
import Select        from './Select.vue'
import UIView        from './UIView.vue'
import IconPicker    from './IconPicker.vue'
import Icon          from '../ui/Icon.vue'
import {faceElements, faceRemove, faceClassElement, faceTarget, faceTargetSet,
  faceTargetDel, faceDecoration, faceReorder, faceBind, faceBindName, faceTaken,
  elRefs, elRef, elDir, srcDir, refKey, uiCell, GRID_SIZE, DECORATIONS,
  FACE_TINTS, tintStyle, tintOf}
  from '../engine/Compound.js'
import {autoFace}  from '../engine/autoFace.js'
import {facePorts}        from '../engine/portConfig.js'
import {configFor}        from '../engine/faces.js'
import UI_KINDS, {MEDIA} from '../ui/uiKinds.js'
import ComponentRegistry from '../engine/ComponentRegistry.js'
import AudioComponent    from '../engine/AudioComponent.js'
import editorKeys  from '../ui/editorKeys.js'
import {elConfig, elHelp, elPort, elSpec, specChoices} from './uiElement.js'
import {helpText}    from '../help/index.js'
import {alignBoxes, distributeBoxes, packBoxes, inFace, pxGeometry,
  anchorsOf, anchorGeom, anchorSet, freeSpot, clampBox}
  from './faceLayout.js'
import {extend, ctrlKey, isPrimary} from '../ui/pointer.js'
import {layoutOf, sizeTo} from '../engine/layout.js'
import {pubState} from '../engine/CompoundMap.js'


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

// How far a face may be dragged from the size it was laid out at.  Blank on any
// of them is "no limit that way"; none of them at all is a face that cannot be
// resized, which is what most components are.
const RESIZE_ROWS = [
  {key: 'minX', label: 'Min W'},
  {key: 'maxX', label: 'Max W'},
  {key: 'minY', label: 'Min H'},
  {key: 'maxY', label: 'Max H'},
]

const ALIGNS = ['left', 'center', 'right']

// Elements that are nothing but text, so how big it is set in is theirs to say.
// Blank is the size the element draws at with nothing said, which is not one
// number: a heading and a readout do not start the same size.
const SIZES = ['', '8pt', '9pt', '10pt', '11pt', '12pt', '14pt', '18pt']
const SIZE_LABELS = {'': 'default'}
const TEXT_KINDS = ['label', 'number', 'value', 'text', 'comment']

// A fader takes its orientation from the element's shape unless told
const ORIENTS = ['', 'h', 'v']
const ORIENT_LABELS = {'': 'from shape', h: 'horizontal', v: 'vertical'}

// The scale modes portScale.js knows, plus the blank that inherits the port's.
// Linear needs a name of its own, so a log port can be overridden to linear.
const SCALES = ['', 'lin', 'log', 'ratio']
const SCALE_LABELS = {'': 'inherit', lin: 'linear'}
// Blank takes the port's own format, which is where it belongs (see SPEC_KEYS)
const FORMAT_LABELS = {'': 'inherit'}

// The RANGE this element narrows the port to.  Shown for a select over a
// numeric port as much as for a knob: a stepped range IS a choice list written
// the long way, so these three are what a picker over one lists when it has no
// `choices` of its own (see specChoices).  Default is asked separately, since
// how it is asked follows what the element offers rather than what it narrows.
const RANGE_ROWS = [
  {key: 'min',  label: 'Min'},
  {key: 'max',  label: 'Max'},
  {key: 'step', label: 'Step'},
]


// Elements that are only what they look like, so never a source for anything
const NOT_SRC = ['panel', 'label', 'icon', 'comment']

// What one added from the class menu arrives as, in face px.  Roughly the cell
// fractions the hand-laid faces use (see engine/autoFace.js) at the default
// grid size -- a starting size to drag from, not a decision.
const ADDED = {
  knob:   {w: 44, h: 46},
  select: {w: 72, h: 24},
  led:    {w: 12, h: 12},
  view:   {w: 120, h: 60},
}

// Where one lands: inside the box, clear of the ports down the left edge
const ADD_AT = {x: 12, y: 12}

// How a name reads with its direction on it -- `audio` is an input and an
// output on most components, so the name alone does not say which
const SRC_NOUN = {input: 'in', output: 'out', state: 'view'}

// Everything that can go over a PORT, which is what `sizeOf` reads.  What any
// ONE port can be is narrower than this -- see kindsFor.
const PORT_KINDS = [...KINDS, 'value', 'led']

// What needs nothing of the port at all: a lamp shows that something is
// happening, a readout shows whatever is there.  An audio or gate input has
// only these.
const BARE_KINDS = ['led', 'value']

// The controls that turn a NUMBER, and the one that picks from a list.  A knob
// over an enum has nothing to turn, and a select over a continuous range has
// nothing to list -- which is why this is asked per port rather than offering
// the lot and leaving the wrong ones to look broken.
const NUMBER_KINDS = ['knob', 'fader', 'number']

// A button sends one of two values, so a port it can drive is one whose whole
// range is 0..1 -- stepped or not.  Not every such port WANTS a button (a mix
// is 0..1 too), but every one of them works with one, which is the line: what
// cannot work is what is left off (see kindsFor).

// ...and over a STATE: every kind that is neither a control nor a decoration.
// The declared one leads (see engine/autoFace.js), but it does not limit the
// list: a class whose state says nothing has to be addable too, and which view
// draws a bag of bytes is a judgement rather than a fact.
const VIEW_KINDS = Object.keys(UI_KINDS).filter(
  k => k != 'port' && !PORT_KINDS.includes(k) && !DECOR.includes(k) &&
    !UI_KINDS[k].binds)

// ...and the ones that are a control over SEVERAL ports rather than a view of a
// payload: an XY pad is a way to show a port, not a way to draw a bag of bytes
const MULTI_KINDS = Object.keys(UI_KINDS).filter(k => 1 < UI_KINDS[k].binds)


const sizeOf = ui => ui == 'select' ? ADDED.select : ui == 'led' ? ADDED.led
  : PORT_KINDS.includes(ui) ? ADDED.knob : ADDED.view


// One value out of a list where every one of them agrees, else undefined.  That
// is what an inspector row over several elements shows: a setting they share,
// or blank -- so a mixed selection never reads as one of its values, and typing
// into it commits to all of them (see common).
const agree = vals =>
  vals.length && vals.every(v => v === vals[0]) ? vals[0] : undefined


// What an anchor edit is called on the undo stack
const EDGE_NAME = {l: 'the left', r: 'the right', t: 'the top', b: 'the bottom'}


// The face toolbar, in order.  `need` is what makes a button live, on top of
// Edit UI itself: everything here makes or moves something, which is what that
// mode gates.  `sel` a selection, `one` a single element, `dist` enough of them
// to spread out, `multi` more than one.
const TOOLS = [
  {key: 'add-panel', icon: 'RectangleHorizontalIcon', title: 'Add a panel',
    fn: 'addDecoration', arg: 'panel'},
  {key: 'add-label', icon: 'TypeIcon', title: 'Add a label',
    fn: 'addDecoration', arg: 'label'},
  // A picture beside them, picked in the inspector.  It arrives as a star
  // rather than as nothing: an icon with no name draws an empty box, which on
  // a face is an element that cannot be found again to give one to.
  {key: 'add-icon', icon: 'ShapesIcon', title: 'Add an icon',
    fn: 'addDecoration', arg: 'icon'},
  // Beside them because it is the same question -- what goes ON the face.  On a
  // compound it offers the face's OWN names rather than a class's ports, which
  // is how a second view of one endpoint is made: the new element shares the
  // name and the inner target of the one already there, so a grain can be a
  // plot and an XY pad at once (see faceClassElement, and Type below for
  // changing what one of them draws as).
  {key: 'add-el', icon: 'PlusIcon',
    title: 'Add an element for one of this component`s ports',
    fn: 'openClassAdd'},
  {key: 'arrange', icon: 'LayoutGridIcon',
    title: 'Lay the face out from scratch',
    fn: 'autoArrange', classOnly: true},
  {sep: true},
  {key: 'in-face', icon: 'AlignFaceIcon',
    title: 'Align and distribute within the face',
    toggle: true, need: 'multi'},
  {sep: true},
  {key: 'align', icon: 'AlignLeftIcon',   title: 'Align left',   fn: 'align', arg: 'left',   need: 'sel'},
  {key: 'align', icon: 'AlignCenterIcon', title: 'Align center', fn: 'align', arg: 'center', need: 'sel'},
  {key: 'align', icon: 'AlignRightIcon',  title: 'Align right',  fn: 'align', arg: 'right',  need: 'sel'},
  {sep: true},
  {key: 'align', icon: 'AlignTopIcon',    title: 'Align top',    fn: 'align', arg: 'top',    need: 'sel'},
  {key: 'align', icon: 'AlignMiddleIcon', title: 'Align middle', fn: 'align', arg: 'middle', need: 'sel'},
  {key: 'align', icon: 'AlignBottomIcon', title: 'Align bottom', fn: 'align', arg: 'bottom', need: 'sel'},
  {sep: true},
  {key: 'distribute', icon: 'DistributeHIcon',
    title: 'Distribute horizontally',
    fn: 'distribute', arg: 'h', need: 'dist'},
  {key: 'distribute', icon: 'DistributeVIcon', title: 'Distribute vertically',
    fn: 'distribute', arg: 'v', need: 'dist'},
  // Beside distribute, which is the same question the other way round: one
  // spreads a selection over the room it has, this takes the room out of it
  {key: 'pack', icon: 'FoldHorizontalIcon',
    title: 'Push together horizontally',
    fn: 'pack', arg: 'h', need: 'multi'},
  {key: 'pack', icon: 'FoldVerticalIcon', title: 'Push together vertically',
    fn: 'pack', arg: 'v', need: 'multi'},
  {sep: true},
  // Which face edges the selection is ATTACHED to, which is what decides where
  // it goes when the component is RESIZED -- one edge glues it there, both make
  // the span its size (see UIView.dims).  Toggles, and `lit` is what says their
  // state comes from the selection rather than from a mode: an element is
  // attached to one edge of an axis or to two, never to none, so pressing the
  // last one of an axis does nothing and the icon stays on to say why.
  {key: 'anchor', icon: 'ArrowLeftToLineIcon',
    title: 'Attach to the left edge',
    fn: 'anchor', arg: 'l', need: 'sel', lit: true},
  {key: 'anchor', icon: 'ArrowRightToLineIcon',
    title: 'Attach to the right edge',
    fn: 'anchor', arg: 'r', need: 'sel', lit: true},
  {key: 'anchor', icon: 'ArrowUpToLineIcon', title: 'Attach to the top edge',
    fn: 'anchor', arg: 't', need: 'sel', lit: true},
  {key: 'anchor', icon: 'ArrowDownToLineIcon',
    title: 'Attach to the bottom edge',
    fn: 'anchor', arg: 'b', need: 'sel', lit: true},
  {sep: true},
  // A face draws in order, so where an element sits IS whether it is behind its
  // group or over it.  The depth readout is what makes "behind" checkable: a
  // panel at 1/12 is a backdrop, the same panel at 12/12 covers the group.
  {key: 'order', icon: 'SendToBackIcon', title: 'Send to back (drawn first)',
    fn: 'reorder', arg: 0, need: 'sel'},
  {key: 'order', icon: 'BringToFrontIcon',
    title: 'Bring to front (drawn last)',
    fn: 'reorder', arg: -1, need: 'sel'},
  {sep: true},
  {key: 'remove', icon: 'Trash2Icon', title: 'Remove the selected elements',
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
  mixins:     [editorKeys],
  components: {GridComponent, Icon, IconPicker, Input, PopupMenu, Select,
    UIView},
  emits:      ['edit', 'rename-port', 'msg'],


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


  // `compound` is whatever face is being edited.  A CLASS's face is edited here
  // too, and `classType` names the class when it is: the same elements, the
  // same tools, the same patches -- what differs is where the face comes from
  // and where it goes.  A compound's face is part of the project, so an edit is
  // an undoable command; a class's is a file under `src/faces`, so an edit goes
  // to a draft and Save writes the file (see App.editClassFace, server/FaceServer).
  props: {
    compound:  {type: Object, default: null},
    classType: {type: String, default: null},
  },


  data() {
    return {
      faceState:  {selected: new Set()},   // reactive; injected so elements draw
      band:       null,          // rubber-band rect {left, top, width, height} (px)
      FACE_GRID:  GRID_SIZE,     // face px are grid px; see GRID_SIZE
      resetKey:   0,             // bumped to re-sync the name field after a reject
      kinds:      KINDS,
      tints:      TINTS,
      tintLabels: TINT_LABELS,
      aligns:     ALIGNS,
      sizes:      SIZES,
      sizeLabels: SIZE_LABELS,
      scales:     SCALES,
      scaleLabels: SCALE_LABELS,
      formatLabels: FORMAT_LABELS,
      orients:     ORIENTS,
      orientLabels: ORIENT_LABELS,
      rangeRows:  RANGE_ROWS,
      RESIZE_ROWS,
      withinFace: false,         // align/distribute against the face, not the
                                 // selection (always on for a single element)
      dragPos:    null,          // pointer while dragging an element in
      overTarget: null,          // index an inner endpoint is being dropped on
      targetAt:   null,          // target the menu will replace, else it adds
      bindAt:     null,          // which EXTRA binding the menu is picking for
    }
  },


  computed: {
    // The compound's own box, which the size fields edit and a face-corner
    // drag resizes (see engine/layout.js)
    compBox() {return layoutOf(this.compound)},

    zoom() {return this.faceView.zoom},


    // Whether the face can be edited.  Everything that MOVES something goes
    // through this; the inspector deliberately does not, so a selection made
    // while editing can still be worked on while listening.
    // A CLASS face has no live mode: it is opened to be laid out, and there is
    // no component behind it whose controls would be worth reaching (see
    // App.editClassFace).  A compound's face is live until Edit UI is on.
    editing() {return this.classFace || !!this.uiEdit},


    // A class's face, not a compound's.  What a class OWNS is not editable here
    // -- its name, its category, its ports and what any element stands for are
    // all in its source -- so this is the layout and nothing else.
    classFace() {return !!this.classType},


    // The toolbar for the face being edited.  A class-only tool is dropped on a
    // compound rather than greyed: it is not a thing that is unavailable just
    // now, it is a thing that does not apply.
    tools() {
      return TOOLS.filter(t => !t.classOnly || this.classFace)
    },


    // Whether this face may be resized at all.  The presence of the range IS
    // the switch -- a component that declares none cannot be dragged, which is
    // what most of them are (see GridComponent.canResize).  An EMPTY range is
    // resizable with no limit either way.
    resizable() {return this.compound?.resize != undefined},


    // The axis a growing component decides for itself: how many strips it holds
    // sets it, so a number typed here would be overwritten (see grow.growSize)
    grownX() {return !!this.compound?.grow?.x},
    grownY() {return !!this.compound?.grow?.y},


    // A class face keeps its own history and is written to a file, so it needs
    // both said where it is being edited: Ctrl-Z reaches it too (App routes it
    // while one is open), but a face is dragged with the pointer and the hand
    // on the mouse should not have to go looking for the keyboard.
    faceUndo() {return this.$root.faceUndo},


    // Where this element gets what it shows, on a CLASS face: the name in
    // `inputs`, `outputs` or `state` it binds.  That name is the whole of the
    // binding -- there is no `ref` and nothing to fan out to, which is what
    // makes this a plain choice and not the compound's target list.
    //
    // Only what this KIND can bind, by the same rule the Add menu offers it: a
    // knob moved onto an enum would have nothing to turn (see kindsFor).
    classSources() {
      const el   = this.selEl
      const comp = this.compound
      if (!el || !comp || this.isDecor) return []

      const out = []

      // A port dot binds a port and nothing else, and every port can have one
      const take = (dir, name, kinds) => {
        if (this.isPort ? dir != 'state' : kinds.includes(el.ui))
          out.push({key: `${dir}:${name}`, label: `${SRC_NOUN[dir]} ${name}`})
      }

      for (const [name, cfg] of Object.entries(comp.inputs || {}))
        take('input', name, this.kindsFor(cfg))

      for (const name of Object.keys(comp.outputs || {}))
        take('output', name, BARE_KINDS)

      for (const [name, spec] of Object.entries(comp.state || {}))
        take('state', name, this.viewsFor(name, spec))

      return out
    },


    classSource() {return `${elDir(this.selEl)}:${elPort(this.selEl)}`},


    // What the SELECTION could be instead of what it is: only what every one of
    // them could be, since a kind that suits half a selection is not a kind the
    // selection can be set to.  One element is the ordinary case and reads the
    // same way -- its own list (see kindsOf).
    elKinds() {
      const lists = this.selEls.map(el => this.kindsOf(el))
      if (!lists.length) return []

      return lists[0].filter(k => lists.every(l => l.includes(k)))
    },


    // The bindings past the first, for an element that has any.  The primary
    // is the Source row; each of these is that same question asked once more --
    // an XY pad's Y axis is a port of the face exactly as its X axis is.
    //
    // A blank entry where the kind wants a binding it has not been given yet,
    // so the row is there to fill in rather than missing until it is.
    extraBinds() {
      const el = this.selEl
      if (!el || this.multi) return []

      const n = UI_KINDS[el.ui]?.binds ?? 1
      if (n < 2) return []

      const more = el.more || []
      return Array.from({length: n - 1}, (_, i) => more[i] || {})
    },


    // What a class face binds one to: the component's own numeric inputs, less
    // the one the element already drives with its primary
    bindChoices() {
      const el = this.selEl
      if (!el) return []

      return Object.entries(this.compound?.inputs || {})
        .filter(([name, cfg]) => name != el.input &&
          this.kindsFor(cfg).includes(el.ui))
        .map(([name]) => name)
    },


    // An icon IS one, so it is always asked; a button wears one instead of its
    // caption, and only on a class face, where the caption is the class's
    canPickIcon() {
      return this.allAre('icon') || (this.classFace && this.allAre('button'))
    },

    sourceLabels() {
      return Object.fromEntries(this.classSources.map(s => [s.key, s.label]))
    },

    sourceKeys() {return this.classSources.map(s => s.key)},


    // Everything the class declares, and every kind each of them can be shown
    // as: one row per port or view, its kinds in the flyout.  A face element is
    // named after what it binds, so this is the whole of what can go on a class
    // face -- there is nothing to declare and nothing to point anywhere.
    //
    // Nothing is filtered out for being on the face already.  A port's own dot
    // is not a control over it, so every port is addable however it is wired;
    // and two elements may share a name on purpose -- a knob beside a readout
    // of the same value is two views of one thing, not a mistake.
    classMenu() {
      const comp = this.compound
      if (!comp) return []

      const row = (dir, label, name, kinds) => ({
        label,
        items: kinds.map(ui => ({label: ui, dir, name, ui, ...sizeOf(ui)})),
      })

      // On a COMPOUND an element is dead without an inner endpoint to stand
      // for, and the one it gets is copied from whatever already answers to
      // that name (see faceClassElement).  So a name with no element yet has
      // nothing to copy and is not offered: it is reached by dragging the
      // endpoint in from the internals, which is where the ref comes from in
      // the first place.
      const addable = name => this.classFace ||
        (comp.ui || []).some(el => elPort(el) == name && el.ref)

      const out = []

      for (const [name, cfg] of Object.entries(comp.inputs || {}))
        if (addable(name))
          out.push(row('input', `in ${name}`, name, this.kindsFor(cfg)))

      // An output is read, never set, so there is nothing to control
      for (const name of Object.keys(comp.outputs || {}))
        if (addable(name))
          out.push(row('output', `out ${name}`, name, BARE_KINDS))

      for (const [name, spec] of Object.entries(comp.state || {}))
        if (addable(name))
          out.push(row('state', `view ${name}`, name,
            this.viewsFor(name, spec)))

      return out
    },


    // The inspector edits the whole selection: a row is shown where every
    // selected element answers the same way, and what it sets it sets on all of
    // them (see every, common, pick).  Only what is inherently per-element --
    // its name on the face, what it stands for inside, its extra bindings --
    // waits for a single one.
    selIndexes() {return [...this.faceState.selected].sort((a, b) => a - b)},


    selEls() {
      const ui = this.compound?.ui || []
      return this.selIndexes.map(i => ui[i]).filter(Boolean)
    },


    sel()   {return this.selIndexes.length == 1 ? this.selIndexes[0] : null},
    multi() {return 1 < this.selEls.length},


    // Stretched between its two anchors on that axis, so the size there is not
    // the element's to say.  Every selected one, since the row is about all of
    // them (see common).
    stretchX() {
      return !!this.selEls.length &&
        this.selEls.every(e => e.l != null && e.r != null)
    },
    stretchY() {
      return !!this.selEls.length &&
        this.selEls.every(e => e.t != null && e.b != null)
    },


    // One element has nothing but the face to align to
    toFace()  {return this.withinFace || this.selEls.length == 1},
    canDist() {return this.selEls.length >= (this.toFace ? 2 : 3)},
    selEl() {return this.sel != null && this.compound ? this.compound.ui[this.sel] : null},
    baseW() {return (this.compBox.width  || 2) * this.FACE_GRID},
    baseH() {return (this.compBox.height || 2) * this.FACE_GRID},

    // What the selection IS, asked of all of it: a row belongs to a kind of
    // element, and half a selection being that kind is not enough to show it.
    isPort()   {return this.allAre('port')},

    // A decoration binds nothing, so it has no source, no port and no spec --
    // what it does have is its own looks, which is all the inspector shows.
    isDecor()  {return this.every(e => DECOR.includes(e.ui))},
    isPanel()  {return this.allAre('panel')},
    isLabel()  {return this.allAre('label')},
    isText()   {return this.every(e => TEXT_KINDS.includes(e.ui))},
    panelTint(){return agree(this.selEls.map(tintOf)) ?? ''},

    // Where the selected element sits in the draw order, which is the whole of
    // whether a panel is behind its group or over it
    depth()    {return this.sel == null ? 0 : this.sel + 1},
    faceDepth(){return this.compound?.ui?.length ?? 0},

    // The ports the selection drives, one per element and in its order: what
    // the spec rows narrow, and what they show through where nothing is written
    // on the element itself (see cfg).
    selCfgs() {return this.selEls.map(e => elConfig(this.compound, e))},


    // What the Help row shows through when it is empty: what this element would
    // say with no override, which is the nearest thing said about it between
    // here and the leaf (see CompoundMap.helpChain).  Asked for without the
    // override, since that is the one candidate this row is offering to
    // replace.  Trimmed to a placeholder -- it is there to say there IS help,
    // not to be read here.
    // What this element says with no override of its own: the nearest thing
    // said about it between here and the leaf (see CompoundMap.helpChain).
    // Asked for WITHOUT the override, since that is the one candidate the row
    // is offering to replace.
    fullHelp() {
      if (!this.selEl) return null
      return helpText(elHelp(this.compound, {...this.selEl, help: null})) || null
    },


    // Only where there is something to start FROM and nothing there yet: with
    // an override already written, the box holds what would be edited anyway
    canSeedHelp() {
      return !this.multi && !this.common('help') && !!this.fullHelp
    },


    // The same, trimmed to a placeholder: it is there to say there IS help, not
    // to be read in a one-line box (see seedHelp for reading it).
    inheritedHelp() {
      const help = this.fullHelp
      return help ? help.trim().replace(/\s+/g, ' ').slice(0, 120) : '—'
    },
    isCtrl() {return this.every(e => this.ctrlEl(e))},
    isEnum() {return this.every(e => this.enumEl(e))},
    noEnum() {return this.every(e => !this.enumEl(e))},

    // A list of choices, not a range: an enum port, or any port shown as a
    // select -- which then needs choices of its own to list.  Asked both ways
    // round, since a mixed selection is neither: what narrows a range and what
    // narrows a list are different rows, and neither is offered for a selection
    // holding both.
    isChoice() {return this.every(e => this.choiceEl(e))},
    noChoice() {return this.every(e => !this.choiceEl(e))},

    // Formatters, by the name a face element names one with
    formats() {return ['', ...Object.keys(this.$fmts).sort()]},

    // The inner endpoints the selected element stands for, and which of the
    // compound's three maps it is named in -- which is also the inner map its
    // sources come from.
    targets() {return elRefs(this.selEl)},
    dir()     {return this.selEl ? elDir(this.selEl) : null},

    // Only an external input fans out (see elRefs).  An output has one source
    // and a view one subject; those are re-pointed, never added to.
    // A class element stands for nothing inside -- it binds the port it is
    // already named after -- so there is no source to show and nothing to point
    // anywhere else.  What it drives is the class's, and changing that is a
    // change to the class.
    canFanOut() {
      return !this.classFace && this.dir == 'input' && !this.selEl.state
    },
    canRemap()  {return !this.classFace && !!this.dir && !this.isDecor &&
      !this.canFanOut && this.targets.length == 1},

    // What this element's sources are called, for the menu and the messages
    srcNoun() {
      return {input: 'input', output: 'output', state: 'view'}[this.dir]
    },
    menuLabel() {
      if (this.dir == 'state') return 'Show instead…'
      return this.targetAt == null ? 'Also drive…' : 'Drive instead…'
    },


    // Every inner endpoint of this element's kind it does not already drive:
    // components at the top, their endpoints in a flyout.  Another ELEMENT
    // showing the same endpoint takes nothing away -- that is allowed, and
    // wanted (see selTargets).  When re-pointing a target, that target's own
    // endpoint stays on offer, since it is only taken by the row being edited.
    targetMenu() {
      const dir = this.dir
      if (!dir) return []
      const comps = this.compound?.data?.graph?.components || {}
      const taken = this.selTargets()
      const keep  = this.targetAt == null ? null : this.targets[this.targetAt]
      const free  = (id, port) => !taken.has(refKey({id, port})) ||
        (keep?.id == id && keep?.port === port)

      return Object.entries(comps).map(([id, comp]) => {
        const items = this.srcItems(comp, dir)
          .filter(it => free(id, it.port))
          .map(it => ({...it, id}))

        return items.length ? {label: id, items} : null
      }).filter(Boolean)
    },

    // An override shows as itself, the port's own spec as the placeholder, so
    // it's clear which one is in force.  A list is compared as it reads, since
    // two elements narrowed the same way hold two arrays.
    choices() {
      return agree(this.selEls.map(e => (e.choices ?? []).join(', '))) ?? ''
    },
    portChoices() {
      return agree(this.selCfgs.map(c => (c?.choices ?? []).join(', '))) ?? ''
    },


    // What a default has to be one of: the values this element OFFERS, which is
    // the port's list under whatever the Choices row above narrowed it to (see
    // elSpec).  A stepped range counts -- it is a choice list written the long
    // way, and a select over one lists it (see specChoices).
    //
    // Over a selection, only where they all offer the SAME list: a value picked
    // out of one element's list is not a value the next one has.
    selChoices() {
      const lists = this.selEls.map(
        (e, i) => specChoices(elSpec(this.selCfgs[i], e)))

      return agree(lists.map(l => l.join('\v'))) == undefined ? [] : lists[0]
    },
    defaultChoices() {return ['', ...this.selChoices]},


    // ...under the names the values are shown by, so the row reads like the
    // control does.  The blank NAMES what it falls back to rather than sitting
    // empty: which value is in force is the whole of what this row decides, and
    // an unset one is answered by the port, not by nothing.
    defaultLabels() {
      const labels = {...this.cfg('labels'), ...this.common('labels')}
      const port   = this.cfg('default')

      return {...labels, '': port == undefined ? 'inherit'
        : `inherit (${labels[port] ?? port})`}
    },

    // Read output first, matching `out` below, so a port's direction and
    // displayed name never disagree.
    portName() {
      const e = this.selEl
      return e ? (e.output ?? e.input ?? e.state ?? '') : ''
    },


    // Which of the three the name lives in -- an element is named in exactly
    // one of them, and that name is the whole of what the UI addresses it by
    // (see faceElement).  Null for a decoration, which is named nothing.
    nameKey() {
      const e = this.selEl
      if (!e) return null
      return e.output ? 'output' : e.input ? 'input' : e.state ? 'state' : null
    },
    compoundName() {return this.compound?.name ?? ''},
    compoundCat()  {return this.compound?.cat  ?? ''},


    bandStyle() {
      const b = this.band
      return b && {position: 'fixed', left: `${b.left}px`, top: `${b.top}px`,
        width: `${b.width}px`, height: `${b.height}px`}
    },


    // Preview of what is being dragged in, each drawn at the size and place it
    // will land.  The browser's own drag image can't be transparent, so it is
    // hidden and the face draws these instead (see dragImage.js).  A group
    // keeps the layout it was picked up with, which is what makes dragging one
    // worth doing: `dx/dy` is each element's offset from the one under the
    // pointer, in the unscaled px both sides measure in (see UIView.dragEls).
    ghosts() {
      const els = this.faceDrag?.els
      if (!els || !this.dragPos) return []

      const z     = this.zoom
      const block = uiCell(this.compound, this.FACE_GRID)  // as GridComponent gives
      const out   = []

      for (const el of els) {
        const comp = this.compound?.data?.graph?.components?.[el.id]
        if (!comp) continue

        const ui = {...el.ui, units: 'px', l: 0, t: 0,
          w: Math.round(el.w || 60), h: Math.round(el.h || 40)}
        delete ui.r     // a single anchor per axis: the pointer places it
        delete ui.b

        out.push({ui, comp, block,
          id:    el.id,
          style: {
            left:   `${this.dragPos.left + (el.dx || 0) * z}px`,
            top:    `${this.dragPos.top  + (el.dy || 0) * z}px`,
            width:  `${ui.w}px`,
            height: `${ui.h}px`,
            transform: `scale(${z})`, transformOrigin: 'top left',
          },
        })
      }

      return out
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


    'faceDrag.els'(els) {
      if (els) document.addEventListener('dragover', this.onDocDrag)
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

      // A field being typed in commits FIRST, the same way onDown does it and
      // for the same reason: what it commits is about the SELECTED element, and
      // this press is about to throw that selection away.  This handler is on
      // the capture phase, so it runs BEFORE the browser moves focus -- a name
      // typed and then clicked away from reached a panel with nothing selected
      // and was dropped without a word.
      const at = document.activeElement
      if (at && this.$el.contains(at)) at.blur()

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
      const step = extend(e) ? 10 : 1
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
      if (!this.editing || !isPrimary(e)) return

      // A field being typed in commits FIRST.  It commits on blur, and the
      // browser blurs it as this press's default action -- after every handler
      // here has run -- so a label typed and then clicked away from would land
      // on whatever this press had just selected instead, or on nothing at all
      // once the press cleared the selection (see setProp, which walks it).
      const at = document.activeElement
      if (at && this.$el.contains(at) && at != this.$el) at.blur()

      const div = e.target.closest?.('[data-face-index]')

      if (!div) {                          // empty: start a rubber-band select
        if (!extend(e) && !ctrlKey(e)) this.faceState.selected = new Set()
        this._band = {x0: e.clientX, y0: e.clientY, base: new Set(this.faceState.selected)}
        e.currentTarget.setPointerCapture(e.pointerId)
        return
      }

      const index = +div.dataset.faceIndex

      // Ctrl toggles one, Shift adds -- the same pair everywhere (see
      // docs/Mouse_Input.md).  Shift used to toggle, which left nothing that
      // could only ever add.
      if (ctrlKey(e)) {
        const s = new Set(this.faceState.selected)
        s.has(index) ? s.delete(index) : s.add(index)
        this.faceState.selected = s
        return
      }

      if (extend(e)) {
        this.faceState.selected = new Set([...this.faceState.selected, index])
        return
      }

      if (!this.faceState.selected.has(index))   // plain press on an unselected
        this.faceState.selected = new Set([index])

      // Prepare a move (or resize) of every selected element from its start box.
      // The face is measured once here: a drag re-expresses each box in the
      // anchors it already has, and a right anchor is a distance from an edge
      // (see faceLayout.anchorGeom).
      const resize = !!e.target.closest('.resize-grip')
      const items  = [...this.faceState.selected].map(i => ({index: i,
        orig: {...this.compound.ui[i]},
        start: this.faceBox(this.$el.querySelector(`[data-face-index="${i}"]`))}))
      this._drag = {x0: e.clientX, y0: e.clientY, moved: false, resize, items,
        ref: this.faceRef()}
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

      // Write px geometry in the anchors the element already has -- so a resize
      // of one attached on both edges moves the far anchor, which is what
      // keeping it attached means (see faceLayout.anchorGeom)
      for (const it of d.items) {
        const ui = this.compound.ui[it.index], s = it.start
        const box = d.resize
          ? {...s, w: Math.max(6, s.w + dx), h: Math.max(6, s.h + dy)}
          : {...s, l: s.l + dx, t: s.t + dy}

        Object.assign(ui, this.geomFor(box, ui, d.ref))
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


    // One measured box as geometry to STORE: px, in whatever anchors the
    // element already has (see faceLayout.anchorGeom), and held on the graph
    // paper (see faceLayout.clampBox).  Every write path goes through this --
    // drag, resize, nudge, align, distribute, pack -- so there is no path by
    // which touching an element quietly detaches it, and none by which one is
    // put somewhere the editor cannot get it back from.
    //
    // With no face measurement there is nothing to measure a right or bottom
    // anchor FROM, so the box is stored from the left, which is what every path
    // here used to do unconditionally -- and nothing to clamp against either.
    geomFor(box, el, ref = this.faceRef()) {
      const {face, area} = ref
      return anchorGeom(area ? clampBox(box, area) : box,
        face ? anchorsOf(el) : {l: true, t: true}, face ?? {w: 0, h: 0})
    },


    // An element's full canonical geometry: px, and every anchor it does not
    // have written as undefined so none can derive a conflicting size.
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
      const ref   = this.faceRef()

      for (const {index, box} of items) {
        const el = this.compound.ui[index]
        this.geomOps(index, this.geomFor(box, el, ref), el, patch, inverse)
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
        this._nudgeRef = this.faceRef()
      }

      for (const it of this._nudge) {
        it.box.l += dx
        it.box.t += dy
        Object.assign(this.compound.ui[it.index],
          this.geomFor(it.box, this.compound.ui[it.index], this._nudgeRef))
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


    // Where an element may be PUT: the stage's graph paper, in that same space.
    // The face is not the bound -- the paper reaches well past it, the port
    // strip is out there already, and an element parked beside the face is one
    // that can be dragged back.  What is off the paper is off the panel.
    stageArea() {
      const stage = this.$el.querySelector('.fe-stage')
      const cr    = this.faceRect()
      if (!stage || !cr) return null

      const r = stage.getBoundingClientRect(), z = this.zoom
      return {l: (r.left  - cr.left) / z, t: (r.top    - cr.top) / z,
        r:      (r.right - cr.left) / z, b: (r.bottom - cr.top) / z}
    },


    // What geometry is measured against: the face, which the anchors are
    // distances from, and the paper around it, which is what holds a box where
    // the editor can reach it.  Read once per gesture -- both move as the panel
    // is scrolled or zoomed.
    faceRef() {return {face: this.faceSize(), area: this.stageArea()}},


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


    // Push the selection together along an axis, in the order it is already in
    pack(axis) {
      const items = this.layoutItems()
      const dir   = axis == 'h' ? 'horizontally' : 'vertically'

      if (packBoxes(items.map(i => i.box), axis))
        this.applyGeom(items, `pack ${dir}`)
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


    // Whether the whole selection is attached to a face edge.  A mixed
    // selection reads as OFF, so one press attaches all of it -- the other way
    // round, a press on a lit button would detach the ones that were and there
    // would be no gesture that lines a selection up.
    anchored(edge) {
      const els = this.selEls
      return !!els.length && els.every(el => anchorsOf(el)[edge])
    },


    // Attach the selection to a face edge, or release it.  Nothing MOVES: each
    // element's box is measured and written back through the new anchor set, so
    // this decides what happens on a resize and nothing about now (see
    // faceLayout.anchorGeom).
    anchor(edge) {
      const face  = this.faceSize()
      const items = this.selBoxes()
      if (!face || !items.length) return

      const on    = !this.anchored(edge)
      const patch = [], inverse = []

      for (const {index, box} of items) {
        const el    = this.compound.ui[index]
        const edges = anchorSet(el, edge, on)
        if (edges) this.geomOps(index, anchorGeom(box, edges, face), el,
          patch, inverse)
      }

      if (!patch.length) return
      this.emitGeomEdit({patch, inverse,
        desc: `${on ? 'attach to' : 'release'} ${EDGE_NAME[edge]}`})
    },


    // Whether a toolbar button is showing as ON: a mode it is in, or -- for the
    // anchors -- a state the selection is in.
    toolActive(t) {
      return t.toggle ? this.toFace : (t.lit ? this.anchored(t.arg) : false)
    },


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


    onTool(t, e) {
      if (!this.toolOn(t)) return
      if (t.toggle) return this.toggleFace()
      this[t.fn](t.arg ?? e)
    },


    // --- what the whole selection says ---------------------------------------
    // Something true of every selected element, and nothing at all of none: a
    // row shows where they agree, so an empty selection shows nothing.
    every(fn)  {return !!this.selEls.length && this.selEls.every(fn)},
    allAre(ui) {return this.every(e => e.ui == ui)},

    // Anything resolving to a value is a control, the rule the inspector uses:
    // only a control can be swapped for another kind or narrowed.
    ctrlEl(el) {
      return el.ui != 'port' &&
        elConfig(this.compound, el)?.value != undefined
    },
    enumEl(el)   {return elConfig(this.compound, el)?.type == 'enum'},
    choiceEl(el) {return this.enumEl(el) || el.ui == 'select'},


    // The value shared by every selected element, or undefined if they differ
    // -- the field then shows blank, so typing always commits to all of them.
    common(key) {return agree(this.selEls.map(e => e[key]))},


    // ...and the same off the PORTS they drive, which is what a row shows
    // through where nothing is written on the elements themselves
    cfg(key) {return agree(this.selCfgs.map(c => c?.[key]))},


    // What a dropdown shows: the choice they agree on, under whatever it falls
    // back to unset -- and blank where they differ, since blank is no choice in
    // any of these lists and so cannot be mistaken for one of them.
    pick(key, dflt = '') {
      return agree(this.selEls.map(e => e[key] ?? dflt)) ?? ''
    },


    // Inspector: set one or more props on every selected element, as one edit.
    // `props` may be a FUNCTION of the element, for a change that is not the
    // same on each -- and null from it leaves that one alone (see setElKind).
    setProp(props) {
      const patch = [], inverse = []
      let geom = false

      for (const index of this.selIndexes) {
        const el = this.compound.ui[index]
        if (!el) continue

        const set = typeof props == 'function' ? props(el) : props
        if (!set) continue

        for (const [k, v] of Object.entries(set)) {
          patch.push(['set', ['ui', index, k], v])
          inverse.push(['set', ['ui', index, k], el[k]])
          geom ||= GEOM.includes(k)
        }
      }

      if (!patch.length) return
      const edit = {patch, inverse,
        desc: this.multi ? 'set element props' : 'set props'}

      // A geometry value typed into the inspector is px, like the rest of the
      // editor, so the face converts with it (see pxOps)
      if (geom) this.emitGeomEdit(edit)
      else this.$emit('edit', edit)
    },


    // A tint sets a panel's fill and its border together: a border alone reads
    // as a frame around unrelated things, a fill alone as a shadow
    setTint(name) {this.setProp(tintStyle(name))},


    // Change what kind the selection is.  A dot lives OUTSIDE the box, on the
    // edge, at a size the renderer forces -- so one turned into a control has
    // to be given somewhere to be and a size worth reading, or it lands where
    // the face clips it.  Asked per element, since a selection may hold a dot
    // and a knob and only one of them is being let off the edge.
    setElKind(ui) {
      const born = {units: 'px', l: ADD_AT.x, t: ADD_AT.y,
        r: undefined, b: undefined, ...sizeOf(ui)}

      this.setProp(el => el.ui == ui ? null
        : {ui, ...(el.ui == 'port' && ui != 'port' ? born : null)})
    },


    // Re-point this element at another of the component's own names.  An
    // element binds exactly ONE of the three, so the old one is dropped as the
    // new one is set -- two would leave which it is up to elDir's order.
    setClassSource(key) {
      const [dir, ...rest] = key.split(':')
      const name = rest.join(':')
      const i    = this.sel
      const el   = this.compound.ui[i]
      const was  = elDir(el)

      const patch   = [['set', ['ui', i, dir], name]]
      const inverse = [['set', ['ui', i, dir], el[dir]]]

      if (was != dir) {
        patch.push(['del', ['ui', i, was]])
        inverse.push(['set', ['ui', i, was], el[was]])
      }

      this.$emit('edit', {patch, inverse, desc: `drive ${name}`})
    },


    seedHelp()  {this.setProp({help: this.fullHelp.trim()})},
    resetHelp() {this.setProp({help: undefined})},


    // The face's own size.  NOT an edit of the config: a component's box is the
    // front end's and never crosses, so it travels as the command that already
    // means that (see engine/layout.js, App.resizeActiveFace).
    setFaceSize(props) {
      const at  = this.compBox
      // Unlike an element's, a face's size is not optional: there is no such
      // thing as a component with no width, so a blank box is left alone
      const num = v =>
        v == null || !isFinite(v) ? undefined : Math.max(1, Math.round(v))

      const width  = num(props.width)  ?? at.width
      const height = num(props.height) ?? at.height
      if (width == at.width && height == at.height) return

      this.$root.resizeActiveFace(
        {width, height, oldWidth: at.width, oldHeight: at.height})
    },


    // Whether the face may be resized.  Off takes the range away, which is what
    // the grip and the rows below it read; whatever limits were set go with it,
    // the way any other cleared setting does, and undo brings them back.
    //
    // On starts from the size it is laid out at rather than from nothing: a
    // range is a range, and blank corners read as "no limit" everywhere that
    // clamps against them.  They are four ordinary numbers from there.
    setResizable(on) {
      const c    = this.compound
      const was  = c.resize
      const at   = layoutOf(c)
      const next = was ? {...was}
        : {minX: at.width, maxX: at.width, minY: at.height, maxY: at.height}

      this.$emit('edit', {
        patch:   [on ? ['set', ['resize'], next] : ['del', ['resize']]],
        inverse: [was ? ['set', ['resize'], {...was}] : ['del', ['resize']]],
        desc:    on ? 'make the face resizable' : 'fix the face size',
      })
    },


    // One corner of the range.  Blank is no limit that way; it does not turn
    // resizing off, which is the toggle's to say.
    setResize(key, v) {
      const was  = this.compound.resize
      const next = {...was}

      if (v == null) delete next[key]
      else next[key] = Math.max(1, Math.round(v))

      this.$emit('edit', {
        patch:   [['set', ['resize'], next]],
        inverse: [['set', ['resize'], {...was}]],
        desc:    'set resize range',
      })
    },


    // --- adding ------------------------------------------------------------
    // Where something added from the toolbar goes: the first free space it
    // fits, since a click on a button has no position in the face.  They all
    // used to land at the top left, on top of whatever was already there -- and
    // a PANEL goes to the back of the draw order, so one that landed under an
    // existing element could not be seen at all, let alone grabbed.
    //
    // Searched over the graph PAPER, not the face: a full face is not a reason
    // to drop the new element on top of something, so the scan carries on under
    // the face and it lands there instead (see faceLayout.freeSpot).  It is
    // selected as it is made, so the next thing that happens is dragging it
    // where it goes.
    spotFor(size) {
      const area = this.stageArea()
      if (!area) return ADD_AT

      const boxes = [...this.$el.querySelectorAll('[data-face-index]')]
        .map(el => this.faceBox(el))

      return freeSpot(boxes, size, {w: area.r, h: area.b}) ?? ADD_AT
    },


    // A panel and a heading have no inner endpoint to drag from, which is why
    // the editor could not make one at all before.  Selected once made, so the
    // next thing that happens is dragging it where it goes.
    addDecoration(kind) {
      if (!this.editing || !this.compound) return

      const spec = DECORATIONS[kind]
      if (!spec) return

      const edit = faceDecoration(this.compound, kind,
        this.spotFor({w: spec.w, h: spec.h}))
      if (!edit) return

      const {index, ...rest} = edit
      // A panel inserts at the BACK, which shifts every other element's index
      // along one -- so the old selection would name the wrong elements
      this.faceState.selected = new Set([index])
      this.$emit('edit', rest)
    },


    // Send to back (0) or bring to front (-1).  What a panel needs to be behind
    // its group, and a heading to be over it.  Takes the whole selection, which
    // keeps its own relative order inside the move.
    reorder(to) {
      if (!this.selIndexes.length) return
      const edit = faceReorder(this.compound, this.selIndexes, to)
      if (!edit) return

      const {indexes, ...rest} = edit
      this.faceState.selected = new Set(indexes)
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
          `No inner ${this.srcNoun} left for this element to point at`)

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

      if (this.selTargets().has(refKey(ref)))
        return this.$emit('msg', `${refKey(ref)} already drives this element`)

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


    // --- extra bindings -----------------------------------------------------
    // Which axis a row is: the second port an element binds is its Y, and
    // anything past that has no name of its own to be called by yet.
    axisLabel(i) {return i ? `Axis ${i + 2}` : 'Y axis'},


    async openBind(e, mi) {
      this.bindAt = mi

      if (!this.targetMenu.length)
        return this.$emit('msg',
          `No inner ${this.srcNoun} left for this element to point at`)

      await this.$refs.binds.open(e)
    },


    setBind(item) {
      if (this.sel == null || this.bindAt == null) return

      this.$emit('edit', faceBind(this.compound, this.sel, this.bindAt,
        {id: item.id, port: item.port}, item.type))
    },


    setBindName(mi, name) {
      if (this.sel == null || !name) return
      this.$emit('edit', faceBindName(this.compound, this.sel, mi, name))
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
      const els = JSON.parse(raw)

      // One endpoint per target: a re-point says which ONE this element takes
      // its value from, and a group of them has no answer to that
      if (1 < els.length)
        return this.$emit('msg', `A target takes one inner ${this.srcNoun}`)
      const el = els[0]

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


    // The blank clears the override, the way an emptied spec box does.  Tested
    // against '' and not for truth: a stepped range enumerates from its min, so
    // 0 is a choice like any other and `|| undefined` threw it away.
    setDefault(v) {this.setProp({default: v === '' ? undefined : v})},


    // Comma separated.  A port that isn't an enum takes numbers, so a select
    // over one is a list of named values rather than choice strings.
    setChoices(raw) {
      const parts = String(raw ?? '').split(',').map(s => s.trim()).filter(Boolean)
      const num   = !this.isEnum

      this.setProp({choices: parts.length
        ? parts.map(s => num && !isNaN(+s) ? +s : s) : undefined})
    },


    // Every external name another ELEMENT on this face answers to that this
    // one would collide with -- three namespaces and not one, so an output may
    // take a name an input holds, which is what dragging either in already
    // produces (see Compound.nameClash, faceTaken).
    faceNames() {return faceTaken(this.compound, this.nameKey, this.sel)},


    // Rename what this element is called on the face -- a knob's and a view's
    // as much as a port's: that name IS the compound's input, output or state
    // entry, so it is what a wire outside lands on and what the inspector calls
    // it.  The parent makes the edit; the answer is worked out here because it
    // decides what the BOX should show:
    //
    // Rejected, nothing changes, so the field would sit there holding a name
    // the face does not have -- it is put back by hand.  ACCEPTED, it is left
    // alone: the edit goes out to the worker and comes back, and the field
    // follows `modelValue` when it does.  Re-syncing either way put the OLD
    // name back the instant a good one was typed, since the model does not
    // change until the echo lands (see Input.show).
    renamePort(newName) {
      if (!this.nameKey) return
      newName = String(newName ?? '').trim()
      if (newName == this.portName) return

      if (!newName || this.faceNames().has(newName)) {
        this.resetKey++
        if (newName) this.$emit('msg', `"${newName}" is already on this face`)
        return
      }

      this.$emit('rename-port', {index: this.sel, key: this.nameKey,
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


    // Remove the selected face elements, and with each of them the external
    // name it declared (see faceRemove, which is the exact reverse of the add)
    removeSelected() {
      if (!this.compound || !this.faceState.selected.size) return
      const edit =
        faceRemove(this.compound, this.faceState.selected, this.classFace)

      this.faceState.selected = new Set()
      this.$emit('edit', edit)
    },


    // What THIS element already points at.  An endpoint is "taken" only for the
    // element that already drives it: a face may show one inner endpoint as
    // many times as it likes -- a knob and a readout of the same port, two
    // views of one table -- and each of those gets an external name of its own
    // (dedup, see faceElement) which hoists the same leaf spec, so they read
    // and write one value with nothing to keep in step.  What is pointless is
    // one ELEMENT driving the same endpoint twice, which is what this refuses.
    selTargets() {return new Set(this.targets.map(refKey))},


    faceRect() {return this.$el.querySelector('.component-ui')
      ?.getBoundingClientRect()},


    // Face-space px under the pointer, which is what a drop stores.  Off the
    // face is as good as on it: the paper round it is part of the layout.
    dropPos(e) {
      const cr = this.faceRect()
      if (!cr) return null
      const z = this.zoom
      return {x: Math.round((e.clientX - cr.left) / z),
        y: Math.round((e.clientY - cr.top) / z)}
    },


    // A drop target must cancel dragenter as well as dragover, and name the
    // effect -- the face is full of child elements to cross (see Grid)
    acceptDrag(e) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },


    // Is the pointer over the STAGE -- the face and the graph paper all round
    // it?  An element may be put anywhere on that: sized to fit afterwards, or
    // left off the face altogether, where the component does not show it.
    onStage(e) {
      const r = this.$el.querySelector('.fe-stage')?.getBoundingClientRect()
      return !!r && r.left <= e.clientX && e.clientX <= r.right &&
        r.top <= e.clientY && e.clientY <= r.bottom
    },


    // Where to draw the ghost: over the stage, exactly where the drop will put
    // the element (so it snaps to what it will become); anywhere else, on the
    // pointer, so it's visible from the moment the drag leaves the grid element.
    onDocDrag(e) {
      const cr = this.faceRect()

      if (!cr || !this.onStage(e))
        return this.dragPos = {left: e.clientX, top: e.clientY}

      const p = this.dropPos(e)
      this.dragPos =
        {left: cr.left + p.x * this.zoom, top: cr.top + p.y * this.zoom}
    },


    // Add: subgraph elements dragged onto the face (HTML5 DnD across panes).
    // The payload is always a list -- one element or a whole selection -- and
    // whatever it holds lands as ONE edit, so a group is one undo step.
    onDrop(e) {
      e.preventDefault()
      this.dragPos = null

      // Anywhere on the stage, the paper round the face included: what is
      // placed there is still in reach, and moved or sized onto the face later
      if (!this.editing || !this.onStage(e)) return
      const raw  = e.dataTransfer?.getData('application/x-face-el')
      const area = this.stageArea()
      if (!raw || !this.compound || !area) return

      const pos = this.dropPos(e)

      // The payload's dims are unscaled grid px, which is exactly what the face
      // stores -- the element keeps the size it has in the subgraph -- and so
      // is its offset from the element under the pointer: a group lands in the
      // shape it was picked up in.  Only what that would put off the paper is
      // moved, and only as far as its edge -- a wide pick has members hundreds
      // of px from the one under the pointer.
      const add = JSON.parse(raw).map(el => {
        const w = Math.round(el.w || 60), h = Math.round(el.h || 40)
        const box = clampBox(
          {l: pos.x + (el.dx || 0), t: pos.y + (el.dy || 0), w, h}, area)

        return {...el, w, h, pos: {x: box.l, y: box.t}}
      })

      if (add.length) this.$emit('edit', faceElements(this.compound, add))
    },


    // A class face has an undo stack of its own, and the graph behind this panel
    // has the app's -- so which one Ctrl+Z means is decided by where the
    // keyboard is, which is what `editorKeys` does for every editor here.
    //
    // Only a CLASS face: a compound's edits are commands on its sub-editor's
    // history, and that is what App's own undo already reaches.
    keysMine() {return !!this.classFace},

    hostUndo() {this.$root.undoClassFace()},
    hostRedo() {this.$root.redoClassFace()},


    // What ONE element could be instead of what it is.  On a class face that
    // includes `port`, both ways: an input arrives as a dot and turning it into
    // a knob is the ordinary thing to want -- the dot comes back on its own,
    // since every port with no element of its own gets one (see portConfig).
    kindsOf(el) {
      if (DECOR.includes(el.ui)) return []

      const dir  = elDir(el)
      const name = elPort(el)

      // A VIEW can be swapped for another view on either kind of face.  It used
      // to be a class's alone, which left a compound's view stuck as whatever
      // it was dragged in as -- so a grain published as a plot could not be
      // shown as the XY pad that reads the same leaf's ports.
      if (dir == 'state')
        return this.viewsFor(name, pubState(this.compound, name))

      // Turning an element into a port dot and back is a class's, though: on a
      // compound a dot is an external port, which is a different thing from a
      // control over an inner one and not a swap.
      if (!this.classFace)
        return this.ctrlEl(el) ? [...KINDS, ...MULTI_KINDS] : []

      const over = dir == 'output'
        ? BARE_KINDS : this.kindsFor(this.compound.inputs?.[name])

      return [...over, 'port']
    },


    // What this port can be shown as.  A control has to have something to drive:
    // a number for the ones that turn, a list for the one that picks, a switch
    // for the one that presses.  A readout and a lamp fit anything.
    kindsFor(spec) {
      const out = []
      if (!spec) return BARE_KINDS

      const numeric = spec.value != undefined && spec.type != 'enum'

      if (numeric) out.push(...NUMBER_KINDS)
      if (specChoices(spec).length) out.push('select')
      if (numeric && spec.min == 0 && spec.max == 1) out.push('button')
      // A control over several ports drives this one as its first axis; the
      // rest are bound in the inspector (see the Axes rows)
      if (numeric) out.push(...MULTI_KINDS)

      return [...out, ...BARE_KINDS]
    },


    // ...and what this state can be DRAWN by, which nothing can work out from
    // the bytes.  What the class says, and what the face already uses for it --
    // the kind lives on the element on most classes (see engine/autoFace.js).
    // The whole list only where there is nothing at all to go on, since one of
    // them has to be the answer.
    viewsFor(name, spec) {
      const known = new Set()
      if (spec?.ui) known.add(spec.ui)

      for (const el of this.compound?.ui || [])
        if (el.state == name && el.ui != 'port') known.add(el.ui)

      if (this.classFace) return known.size ? [...known] : VIEW_KINDS

      // On a COMPOUND the state is the LEAF's, and nothing on the face says how
      // to draw it -- so the list is worked out from what the leaf can feed
      // rather than offered whole.  Three sources, and a `pianoroll` over a
      // grain is what leaving them out looked like:
      //
      //  - what the leaf's own CLASS draws this element as.  The one thing that
      //    knows: a view reads a particular payload and no view declares that
      //    shape, so the class using it is the evidence.
      //  - a view whose `liveInputs` the leaf actually HAS.  Those read ports
      //    rather than the payload, so the leaf having them is the whole
      //    requirement (a filter's response, a formant's curve).
      //  - and never a view that draws a bag from the library -- a curve, a
      //    table, a piano roll -- unless the leaf's class says so above.  Those
      //    read one shape and one shape only.
      for (const ui of this.leafViews(name, spec)) known.add(ui)

      const fits = k => {
        const need = UI_KINDS[k].liveInputs
        return need?.length && need.every(p => spec?.inputs?.[p])
      }

      return [...known,
        ...VIEW_KINDS.filter(k => !known.has(k) && !MEDIA[k] && fits(k))]
    },


    // What the class behind a face element draws that element as, on its own
    // face.  Empty for a leaf whose class is not loaded, or a linked compound
    // in the way -- there is no class there to ask.
    leafViews(name, spec) {
      if (!spec?.type || !ComponentRegistry[spec.type]) return []

      const port = elRef((this.compound?.ui || [])
        .find(el => el.state == name && el.ref))?.port
      if (port == undefined) return []

      let cfg = null
      try {cfg = configFor(spec.type)} catch {return []}

      return (cfg?.ui || [])
        .filter(el => el.state == port && el.ui != 'port')
        .map(el => el.ui)
    },


    // Add one of the class's own ports or views, which is how an element gets
    // onto a class's face: there is no subgraph to drag one in from, and the
    // thing it binds to exists already (see classMenu).
    openClassAdd(e) {this.$refs.classAdd?.open(e)},

    addClassEl(src) {
      this.$emit('edit', faceClassElement(this.compound, src,
        this.spotFor({w: src.w, h: src.h})))
    },


    // The face a component would have if nobody had laid one out: what it SHOWS
    // across the top, what SETS it flowing underneath, and its ports back down
    // the edges (see engine/autoFace.js).  A place to start from, and a way
    // back when a layout has been dragged into a corner.
    //
    // Everything hand-placed goes, decorations included -- that is what "from
    // scratch" means, and it is one undo away.
    //
    // Built on a COPY: autoFace grows the height to fit what it laid out, and
    // facePorts writes the port elements it is missing straight into the config
    // it is given -- neither of which may touch the face until the edit is
    // applied.
    autoArrange() {
      const c = this.compound

      const draft = JSON.parse(JSON.stringify({layout: {...layoutOf(c)},
        inputs: c.inputs, outputs: c.outputs, state: c.state}))

      // Which view draws a state entry is usually said on the ELEMENT and not
      // in `state`, so autoFace alone would leave every one of them out -- it
      // will not guess what draws a bag of bytes.  Taken from the face being
      // replaced, which is the one thing that does know.
      for (const el of c.ui)
        if (el.state && draft.state[el.state] && !draft.state[el.state].ui)
          draft.state[el.state].ui = el.ui

      draft.ui = autoFace(draft)
      facePorts(draft)

      // autoFace grows the height to fit, and a box change is not an edit (see
      // App.resizeActiveFace) -- so the two travel together and are put back
      // together as one undo step there
      const at = layoutOf(c)

      this.$root.resizeActiveFace({
        width: at.width, height: draft.layout.height,
        oldWidth: at.width, oldHeight: at.height,
        patch:   [['set', ['ui'], draft.ui]],
        inverse: [['set', ['ui'], JSON.parse(JSON.stringify(c.ui))]],
        desc:    'lay the face out from scratch',
      })
    },


    // Ctrl-wheel zooms the face
    onWheel(e) {
      if (!ctrlKey(e)) return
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
        w0: this.compBox.width, h0: this.compBox.height}
      this.pxOps(this._fr.pre, this._fr.preInv)
      document.addEventListener('pointermove', this.onFaceResizeMove)
      document.addEventListener('pointerup',   this.onFaceResizeUp)
    },
    onFaceResizeMove(e) {
      if (!this._fr) return
      const gs = this.FACE_GRID * this.zoom
      sizeTo(this.compound,
        Math.max(1, Math.round((e.clientX - this._fr.rect.left) / gs)),
        Math.max(1, Math.round((e.clientY - this._fr.rect.top)  / gs)))
    },
    onFaceResizeUp() {
      const fr = this._fr
      this._fr = null
      document.removeEventListener('pointermove', this.onFaceResizeMove)
      document.removeEventListener('pointerup',   this.onFaceResizeUp)
      if (!fr) return

      const {width, height} = this.compBox
      // The conversion has already been applied locally, so it must be sent
      // even when the grip was only clicked
      if (!fr.pre.length && width == fr.w0 && height == fr.h0) return

      // The conversion is an edit of the face and the size is not, so the two
      // go separately and are put back together as one undo step there
      this.$root.resizeActiveFace({width, height, oldWidth: fr.w0,
        oldHeight: fr.h0, patch: fr.pre, inverse: fr.preInv})
    },
  },
}
</script>


<template lang="pug">
//- Focusable so a class face can take Ctrl+Z for itself: the graph is still
//- live behind this panel, so undo means the graph everywhere else (see
//- ui/editorKeys.js)
.face-editor(v-help, :class="{editing}", tabindex="-1", @wheel="onWheel",
  @pointerdown="takeFocus", @keydown="onKeys")
  .fe-head
    //- Everything that makes, orders or moves an element, on one bar over the
    //- face it acts on -- rather than in the inspector beside it, where half of
    //- it appeared and disappeared with the selection.  Decorations belong here
    //- too: they are the one kind with no endpoint to drag in from.
    .fe-tools(v-help)
      template(v-for="(t, i) in tools", :key="i")
        .fe-sep(v-if="t.sep")
        .fe-tool(v-else, v-help="`tool.${t.key}`", :title="t.title",
          @click="onTool(t, $event)",
          :class="{off: !toolOn(t), active: toolActive(t), danger: t.danger}")
          component(:is="t.icon", :size="16")
      PopupMenu(ref="classAdd", label="Add", :menu="classMenu",
        @select="addClassEl")
    .fe-spacer
    //- The mode toggle and what becomes of a library entry are NOT here: they
    //- are over the grid, where the mode applies and where the panel cannot
    //- take them away with it (see FaceModeBar.vue).
    //- A class's face goes to a file rather than into the project, so what
    //- becomes of it is decided here.  It stays: laying one out is not a mode
    //- the grid is in, and there is no live face to go back to.
    .fe-tools(v-if="classFace")
      .fe-tool(:class="{off: !faceUndo.canUndo}",
        title="Undo the face (Ctrl+Z, with the face editor focused)",
        @click="$root.undoClassFace()")
        component(is="RotateCcwIcon", :size="16")
      .fe-tool(:class="{off: !faceUndo.canRedo}",
        title="Redo the face (Ctrl+Y, with the face editor focused)",
        @click="$root.redoClassFace()")
        component(is="RotateCwIcon", :size="16")
      .fe-sep
      .fe-tool(:class="{dirty: faceUndo.dirty}",
        :title="`Write src/faces/${classType}.json`",
        @click="$root.saveClassFace()")
        component(is="SaveIcon", :size="16")
      .fe-tool(title="Remove the face file, back to what the class declares",
        @click="$root.revertClassFace()")
        component(is="Undo2Icon", :size="16")
      .fe-tool(title="Stop laying this face out",
        @click="$root.closeClassFace()")
        component(is="XIcon", :size="16")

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
        //- A class's name and category are in its source, not here
        template(v-if="!classFace")
          .fe-row
            span.fe-label Name
            Input.fe-name(:modelValue="compoundName", @change="setCompoundName")
          .fe-row
            span.fe-label Category
            Input.fe-name(:modelValue="compoundCat", @change="setCompoundCat")
        //- Its own row: the panel pairs rows into two columns, and what this
        //- face IS does not share one with a number (see `.wide`)
        .fe-row.wide(v-else)
          span.fe-label Class
          span.fe-value {{classType}}

        //- The face's own size, in grid cells, and how far it may be dragged
        //- from there.  Both belong to the FACE and not to anything on it, so
        //- this is where they are said -- and they travel with it (see
        //- engine/faces.js).  A grown component decides its own grown axis from
        //- the strip count, so that one is read-only here.
        .fe-row
          span.fe-label Width
          span.fe-value(v-if="grownX") {{compBox.width}} (per strip)
          Input.fe-num(v-else, :modelValue="compBox.width", format="int",
            @change="setFaceSize({width: $event})")
        .fe-row
          span.fe-label Height
          span.fe-value(v-if="grownY") {{compBox.height}} (per strip)
          Input.fe-num(v-else, :modelValue="compBox.height", format="int",
            @change="setFaceSize({height: $event})")
        //- ...and so does the switch the four rows under it answer to
        .fe-row.wide
          span.fe-label Resizable
          input.fe-check(type="checkbox", :checked="resizable",
            @change="setResizable($event.target.checked)")
        //- Only what a range HAS limits for: with no range there is nothing for
        //- them to narrow, and four blank boxes read as four settings missing
        template(v-if="resizable")
          .fe-row(v-for="r in RESIZE_ROWS", :key="r.key")
            span.fe-label {{r.label}}
            Input.fe-num(:modelValue="compound.resize?.[r.key] ?? null",
              format="int", optional, placeholder="—",
              @change="setResize(r.key, $event)")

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
        //- What every selected element could be instead -- and nothing where
        //- they have no kind in common (see elKinds)
        .fe-row
          span.fe-label Type
          Select.fe-sel(v-if="1 < elKinds.length", :modelValue="common('ui') ?? ''",
            :choices="elKinds", @change="setElKind")
          span.fe-value(v-else) {{common('ui') ?? '—'}}
        //- Picked by looking at them: what a button says is the picture, not
        //- the name of it (see IconPicker)
        .fe-row(v-if="canPickIcon")
          span.fe-label Icon
          .fe-icon(title="Pick an icon", @click="$refs.icons.show($event)")
            Icon(v-if="common('icon')", :ui="{icon: common('icon')}")
            span.fe-icon-none(v-else) none
        IconPicker(ref="icons", @select="setProp({icon: $event})")
        //- What is inherently per-element -- its name on the face, what it
        //- stands for inside, its extra bindings -- needs a single one;
        //- everything else takes the whole selection.
        template(v-if="selEl")
          //- What the face calls this element, which is the compound's own
          //- input/output/state name.  Renaming it is a change to what the
          //- component IS, so a class's is read-only here and changed in its
          //- source.
          .fe-row(v-if="nameKey")
            span.fe-label Name
            span.fe-value(v-if="classFace") {{portName}}
            Input.fe-name(v-else, :key="`pn:${resetKey}`",
              :modelValue="portName", @change="renamePort")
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
          //- On a CLASS face the source is one of the component's own names,
          //- and that name IS the binding -- there is no ref, and nothing to
          //- fan out to.  So it is a plain choice, and deliberately not the
          //- target list above it: only names this kind of element can bind
          //- are offered (see classSources).
          .fe-row.wide(v-else-if="classFace && 1 < classSources.length")
            span.fe-label Source
            Select.fe-sel(:modelValue="classSource", :choices="sourceKeys",
              :labels="sourceLabels", @change="setClassSource")
          //- An element that binds SEVERAL ports names the rest here.  Each is
            a port of the face like any other -- wireable on the element, with
            a Configure of its own -- so this asks what the Source row asks,
            once per extra binding (see elBinds).
          .fe-row.wide(v-for="(b, i) in extraBinds", :key="`bind${i}`")
            span.fe-label {{axisLabel(i)}}
            Select.fe-sel(v-if="classFace", :modelValue="b.input || ''",
              :choices="bindChoices", @change="setBindName(i, $event)")
            .fe-targets(v-else)
              .fe-target
                span.fe-tname(:title="b.ref ? refKey(b.ref) : ''",
                  @click="openBind($event, i)")
                  | {{b.ref ? refKey(b.ref) : '— pick one —'}}
          PopupMenu(v-if="extraBinds.length && !classFace", ref="binds",
            label="Drive…", :menu="targetMenu", @select="setBind")
          //- A decoration has no source at all -- that is what it is for, and
          //- a port element's is the port it is named after
          .fe-row.wide(v-else-if="!isDecor")
            span.fe-label Source
            span.fe-value(:title="srcLabel") {{srcLabel}}
        //- The pair on an axis are alternatives, and setting BOTH stretches the
        //- element between them -- which is the whole of how an element follows
        //- the size of the face (see UIView.dims).  Blank is not anchored that
        //- way; a negative value hangs outside the box, where edge ports sit.
        .fe-row
          span.fe-label Left
          Input.fe-num(:modelValue="common('l')", format="int", optional,
            placeholder="—", @change="setProp({l: $event})")
        .fe-row
          span.fe-label Right
          Input.fe-num(:modelValue="common('r')", format="int", optional,
            placeholder="—", @change="setProp({r: $event})")
        .fe-row
          span.fe-label Top
          Input.fe-num(:modelValue="common('t')", format="int", optional,
            placeholder="—", @change="setProp({t: $event})")
        .fe-row
          span.fe-label Bottom
          Input.fe-num(:modelValue="common('b')", format="int", optional,
            placeholder="—", @change="setProp({b: $event})")
        //- Ignored on an axis anchored at both ends -- the two anchors decide
        //- the size there -- so it says so rather than taking a number that
        //- would do nothing
        .fe-row
          span.fe-label Width
          Input.fe-num(:modelValue="stretchX ? null : common('w')",
            format="int", :disabled="stretchX", optional,
            :placeholder="stretchX ? 'fits' : '—'",
            @change="setProp({w: $event})")
        .fe-row
          span.fe-label Height
          Input.fe-num(:modelValue="stretchY ? null : common('h')",
            format="int", :disabled="stretchY", optional,
            :placeholder="stretchY ? 'fits' : '—'",
            @change="setProp({h: $event})")

        //- What the inspector's help box says about this element (Markdown).
        //- Blank inherits what it drives -- the port's or the view's own help,
        //- live, so a fix in the source reaches every face that shows it.  Set
        //- here it is an override, and this face keeps saying this.
        .fe-row.wide.fe-helprow
          span.fe-label Help
          //- The box is an OVERRIDE, so it starts empty and the inherited text
          //- is only a placeholder -- which left the text to be retyped to
          //- change a word of it.  This puts it in the box to edit from.
          .fe-tool.fe-seed(v-if="canSeedHelp",
            title="Start from the inherited text", @click="seedHelp")
            component(is="PencilIcon", :size="12")
          //- Back to inheriting it, which is not the same as an empty override:
          //- blank text would say this element has nothing to say
          .fe-tool.fe-seed(v-else-if="common('help') != undefined",
            title="Drop the override and inherit again", @click="resetHelp")
            component(is="Undo2Icon", :size="12")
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
            Select.fe-sel(:modelValue="pick('align', 'right')", :choices="aligns",
              @change="setProp({align: $event})")

        //- Anything whose whole content is text says how big it is set in -- a
        //- readout beside a knob as much as a heading over one (see TEXT_KINDS)
        .fe-row(v-if="isText")
          span.fe-label Size
          Select.fe-sel(:modelValue="pick('fontSize')", :choices="sizes",
            :labels="sizeLabels",
            @change="setProp({fontSize: $event || undefined})")

        template(v-if="isPanel")
          .fe-row
            span.fe-label Tint
            Select.fe-sel(:modelValue="panelTint", :choices="tints",
              :labels="tintLabels", @change="setTint")
          .fe-row
            span.fe-label Radius
            Input.fe-num(:modelValue="common('radius') ?? null", format="int",
              placeholder="3", @change="setProp({radius: $event})")

        //- What this element narrows about the port it drives: its own throw, not
        //- the port's contract, so the inner control and any wire keep the full one
        template(v-if="isCtrl")
          //- Not for a picker either, and for the same reason as Scale: it is
          //- how a NUMBER reads, and a list shows the name of a value rather
          //- than the value (see SelectCtrl.labels, and `labels` on the port,
          //- which is where a choice's wording belongs).
          .fe-row(v-if="noChoice")
            span.fe-label Format
            Select.fe-sel(:modelValue="pick('format')", :choices="formats",
              :labels="formatLabels",
              @change="setProp({format: $event || undefined})")
          .fe-row(v-if="allAre('fader')")
            span.fe-label Orient
            Select.fe-sel(:modelValue="pick('orient')", :choices="orients",
              :labels="orientLabels",
              @change="setProp({orient: $event || undefined})")
          //- The range, then whatever overrides it, then where it rests.  A
          //- select over a NUMERIC port gets both halves: these three are what
          //- it lists (see specChoices), and a `choices` of its own replaces
          //- that enumeration rather than sitting beside it.  An enum has no
          //- range to narrow, so it gets the list alone.
          template(v-if="noEnum")
            .fe-row(v-for="r in rangeRows", :key="r.key")
              span.fe-label {{r.label}}
              Input.fe-num(:modelValue="common(r.key) ?? null", optional,
                :placeholder="String(cfg(r.key) ?? '—')",
                @change="setSpec(r.key, $event)")
          .fe-row(v-if="isChoice")
            span.fe-label Choices
            Input.fe-name(:modelValue="choices", :placeholder="portChoices || '—'",
              @change="setChoices")
          //- One default, asked the way the element OFFERS the value: picked
          //- from the list where there is one -- rather than typed and left to
          //- match one of them or not -- and a plain number where there is not.
          //- Neither for a selection holding both, which has no one answer.
          .fe-row(v-if="isChoice || noChoice")
            span.fe-label Default
            Select.fe-sel(v-if="isChoice", :modelValue="common('default') ?? ''",
              :choices="defaultChoices", :labels="defaultLabels",
              @change="setDefault")
            Input.fe-num(v-else, :modelValue="common('default') ?? null", optional,
              :placeholder="String(cfg('default') ?? '—')",
              @change="setSpec('default', $event)")
          //- Not for a picker: how a value maps onto a control's TRAVEL, and a
          //- list has none -- it lists every step whatever the curve (see
          //- specChoices), and a select has no Configure panel to read it either
          .fe-row(v-if="noChoice")
            span.fe-label Scale
            Select.fe-sel(:modelValue="pick('scale')",
              :choices="scales", :labels="scaleLabels",
              @change="setProp({scale: $event || undefined})")

    //- Graph paper behind the face, at the zoomed cell size: the face starts at
    //- the stage's content box, so there is no offset to state (see `.face-grid`)
    .fe-stage.face-grid(:style="{'--cell': `${FACE_GRID * zoom}px`}",
      @pointerdown="onDown", @pointermove="onMove", @pointerup="onUp",
      @pointercancel="onUp", @dragstart.prevent="",
      @dragenter="acceptDrag", @dragover="acceptDrag", @drop="onDrop")
      .fe-sizer(:style="{width: `${baseW * zoom}px`, height: `${baseH * zoom}px`}")
        GridComponent(:comp="compound", :gridSize="FACE_GRID", :noMenu="true",
          :style="{transform: `scale(${zoom})`, transformOrigin: 'top left'}",
          @start-resize="onFaceResize")

  .fe-band(v-if="band", :style="bandStyle")

  //- Drag preview: the native drag image is hidden (see dragImage.js)
  .fe-ghost.drag-ghost(v-for="(g, i) of ghosts", :key="i", :style="g.style")
    UIView(:id="g.id", :comp="g.comp", :ui="g.ui", :block="g.block")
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

  // It is focusable to take Ctrl+Z (see onKeys), which is not something to draw
  // a ring around: the panel is not a control
  &:focus, &:focus-visible
    outline none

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

    // `.fe-tools`, `.fe-tool`, `.fe-sep` and `.fe-hint` are in src/base.styl:
    // the mode bar over the grid is the same bar (see FaceModeBar.vue), and one
    // button may not look like another for being somewhere else.

    .fe-tools
      // Where the selected element sits in the draw order (see TOOLS)
      .fe-depth
        margin 0 3px
        font-size 8pt
        color #777

  .fe-body
    flex 1
    display flex
    min-height 0

  .fe-stage
    flex 1
    min-width 0
    overflow auto
    padding 10px
    // The COLOUR only: the shorthand would reset the grid's image, and which of
    // the two wins is down to stylesheet order (see `.face-grid` in base.styl)
    background-color #0d0d0d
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

        // Sits with the label, not in the box: it acts ON the box
        .fe-seed
          padding 2px
          color #888
          margin-right 2px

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

      // The icon itself is the field: it is what is being chosen
      .fe-icon
        display flex
        align-items center
        justify-content center
        width 30px
        height 22px
        color #ddd
        background #000
        border 1px solid #3a3a3a
        border-radius 3px
        cursor pointer

        &:hover
          border-color #666

        .ui-icon
          width 16px
          height 16px
          font-size 13px

        .fe-icon-none
          font-size 8pt
          color #666

      // Same accent the inspector's own settings use (see CompControls)
      .fe-check
        margin 0
        justify-self start
        accent-color #cf0f76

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
