<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import uiKinds, {Missing} from '../ui/uiKinds.js'
import {openPanel}      from '../ui/panels/index.js'
import {hideDragImage}  from './dragImage.js'
import mediaTarget      from './mediaTarget.js'
import {elRefs, elDir, elBinds} from '../engine/Compound.js'
import {isPortEl, elCompID, elPort, elConfig, elHelp, elLabel}
  from './uiElement.js'
import {PORT_PX} from '../engine/portConfig.js'
import {ctrlKey, extend, isPrimary} from '../ui/pointer.js'
import {layoutOf} from '../engine/layout.js'


export default {
  name:   'UIView',
  mixins: [mediaTarget],
  inject: {
    portMap:      {default: null},
    compoundPath: {default: ''},
    uiEdit:    {default: false},  // subgraph UI-edit mode (drag elements to a face)
    faceState: {default: null},   // {sel}: the FaceEditor's selected element index
    onFace:    {default: false},  // rendered on a compound face (owned by FaceEditor)
    faceEdit:  {default: true},   // ...and that face is editable right now
    hoverState: {default: null},  // {keys}: the linked element hovered (both panes)
    setHover:   {default: null},  // fn([{id, port}] | null)
    faceDrag:   {default: null},  // {els}: what's being dragged onto the face
    faceSel:    {default: null},  // {keys, els}: what the grid has picked
    gridZoom:   {default: 1},     // the grid's scale (see Grid)
  },
  props: {
    id:        {type: String},
    comp:      {type: Object},
    ui:        {type: Object},
    block:     {type: Object},
    highlight: {type: Boolean},
    uiIndex:   {type: Number, default: -1},   // index in comp.ui (for reposition)
    dim:       {type: Boolean},   // drawn, but nothing is feeding it
  },



  computed: {
    // What this element drives, and where -- see uiElement.js, which the
    // inspector's generic control list resolves elements with too.
    isPortEl() {return isPortEl(this.ui)},
    port()     {return elPort(this.ui)},
    config()   {return elConfig(this.comp, this.ui)},
    compID()   {return elCompID(this.id, this.compoundPath)},


    uiComp() {return uiKinds[this.ui.ui] ?? Missing},


    // What takes a media drop here, for mediaTarget: the face entry, whose
    // `media` says which kinds this element takes, and the view inside it,
    // which is what the drop is handed to.
    //
    // The component declares the kinds (`media` on the ui entry) rather than the
    // element type implying them: a waveform on a Sampler is loadable, the same
    // waveform on an Oscilloscope is a display.
    dropEntry() {return this.ui},
    dropView()  {return this.$refs.ctrl},


    // Merged rather than written inline: the list outgrew a Pug attribute
    classes() {
      return {
        dim:           this.dim,
        selected:      this.faceSelected || this.uiSelected,
        hovering:      this.hovered,
        dropping:      this.dropping,
        'has-overlay': this.blocked,
      }
    },


    isIn()   {return !!this.ui.input},
    isOut()  {return !!this.ui.output},
    title()  {return this.ui.title ?? this.port},


    // Where this element's help lives, for `v-help` -- as candidates rather
    // than a ref, because what a face element inherits is worked out by the
    // compound hoist and the nearest of them may be text (see elHelp).  Titled
    // with the label the element already shows, so the panel names what the
    // pointer is over rather than the port behind it.
    //
    // Null where the element has NOTHING to look up -- a decoration binds
    // nothing, so an icon, a panel or a label has no question to answer.  Those
    // declare nothing at all rather than claiming the panel to say "nothing
    // written", which is also what lets the COMPONENT answer for them: one lies
    // across a face between the controls, and passing over it wiped out what
    // the reader was in the middle of reading (see help/panel.js).
    helpOf() {
      const chain = elHelp(this.comp, this.ui)
      if (!chain.length) return null

      return {chain, label: elLabel(this.ui)}
    },


    // A subgraph element is an add-source in edit mode: HTML5-drag it onto a
    // compound face (FaceEditor handles the drop).  Face elements are laid out
    // by FaceEditor, not here.
    isAddSrc()     {return !!this.uiEdit && !this.onFace && !!this.compoundPath && !!this.id},

    // Whether the control is covered.  On a face the overlay is what makes the
    // element selectable and draggable -- and it is also what makes the control
    // dead, so it is only laid down while the face is being EDITED.  With it
    // gone the face is the live component face: its knobs turn and its scopes
    // are the real thing (see FaceEditor's two modes).
    blocked()      {return (this.onFace && this.faceEdit) || this.isAddSrc},
    faceSelected() {return this.onFace && !!this.faceState?.selected?.has(this.uiIndex)},
    faceSingle()   {return this.faceSelected && this.faceState?.selected?.size == 1},


    // How this element is addressed while a face is being laid out: the pane's
    // key for it, which is what the selection holds and what the band matches
    // in the DOM (see GraphPane.faceSel, SelectGridAction).
    uiKey()      {return `${this.compID}:${this.uiIndex}`},
    uiSelected() {return this.isAddSrc && !!this.faceSel?.keys.has(this.uiKey)},


    // What this element would add to a face, published while it is an
    // add-source.  Published rather than built at the moment of the drag: a
    // drag carries the whole SELECTION, and the element under the pointer
    // knows nothing about the rest of it.
    facePayload() {
      if (!this.isAddSrc) return null

      // A type per port the element binds, keyed by the name it binds it under,
      // so a face declaring an EXTRA binding declares it as the port it really
      // is rather than guessing (see Compound.faceElement).  The primary's stays
      // where it always was; an XY pad is what has any others.
      const types = {}
      for (const b of this.binds) {
        const cfg = this.comp?.[b.dir + 's']?.[b.name]
        if (cfg?.type) types[b.name] = cfg.type
      }

      return {id: this.id, port: this.port,
        kind: this.ui.ui == 'port' ? 'port' : 'control',
        out:  this.isOut, type: this.config?.type, types,
        w:    this.dims.w, h: this.dims.h, ui: this.ui}
    },


    // The inner (id, port) this element represents -- a face proxy/port and its
    // subgraph twin share the same key, so hovering one highlights the other.
    // An element feeding several inner inputs answers to any of them.
    //
    // A decoration identifies nothing: no ref, and on a face no id or port
    // either.  So it gets NO key rather than `{undefined, undefined}` -- that
    // one compared equal to every other decoration's, and hovering any panel
    // lit up all of them at once.  It has no subgraph twin to link to anyway,
    // which is the whole point of the link.
    hoverKeys() {
      // Which side it is on comes along: an input and an output of the same
      // component routinely share a name -- `audio` in and `audio` out -- and
      // they are not the same endpoint, so a key without it lit both up.
      const dir  = elDir(this.ui)
      const refs = elRefs(this.ui)

      if (refs.length) return refs.map(r => ({...r, dir}))

      return this.id != undefined && this.port != undefined
        ? [{id: this.id, port: this.port, dir}] : []
    },
    hoverKey() {return this.hoverKeys[0]},


    // What this element shows, as a key.  A face element can be re-pointed at
    // another endpoint, and every view subscribes to its leaf on mount (see
    // SignalPlot) -- so one that moved would go on drawing the old one.  Remade
    // when the subject moves, which is the one thing that has to resubscribe.
    subject() {
      const r = this.hoverKey
      return `${r?.id}.${r?.port}:${this.config?._index}`
    },
    // Both sides are LISTS: an element binding several inner ports lights up
    // every one of them, and answers to any of them in turn.
    hovered() {
      const keys = this.hoverState?.keys
      return !!keys?.length && (this.onFace || !!this.compoundPath) &&
        keys.some(k => this.hoverKeys.some(h =>
          k.id == h.id && k.port == h.port && k.dir == h.dir))
    },


    dims() {
      const comp = this.comp
      let {w = 1, h = 1, units} = this.ui       // w/h default to 1 (grid) cell

      const gridW  = this.block.w
      const gridH  = this.block.h
      const scaleX = units == 'px' ? 1 : gridW
      const scaleY = units == 'px' ? 1 : gridH
      const compW  = layoutOf(comp).width  * gridW
      const compH  = layoutOf(comp).height * gridH

      // Edges: null/undefined mean "no edge".  Scale real numbers, else NaN so
      // isFinite rejects them -- note null * n === 0, which looks like an edge.
      const edge = (v, s) => v == null ? NaN : v * s
      const l = edge(this.ui.l, scaleX), r = edge(this.ui.r, scaleX)
      const t = edge(this.ui.t, scaleY), b = edge(this.ui.b, scaleY)
      w *= scaleX
      h *= scaleY

      // The span an element anchored on both edges is given
      const spanW = (isFinite(l) && isFinite(r)) ? compW - r - l
        : (isFinite(w) ? w : 1)
      const spanH = (isFinite(t) && isFinite(b)) ? compH - t - b
        : (isFinite(h) ? h : 1)

      // A port is a dot: the element says where it goes and nothing else.  The
      // size is fixed here, so one placed in cells is as round as one placed in
      // px -- a cell is not square, so a port sized in cells stretched with the
      // component it was on (see engine/portConfig.js).  It is also what the
      // wire anchor is measured from, which is the other reason it is settled
      // here rather than left to CSS.
      const port = this.isPortEl
      w = port ? PORT_PX : spanW
      h = port ? PORT_PX : spanH

      let x = isFinite(l) ? l : (isFinite(r) ? compW - r - w : 0)
      let y = isFinite(t) ? t : (isFinite(b) ? compH - b - h : 0)

      // ...so an axis it anchors on BOTH edges of centres it in that span
      // rather than stretching it: `t: 0, b: 0` is half way down the component,
      // whatever the component is.
      if (port && isFinite(l) && isFinite(r)) x = l + (spanW - w) / 2
      if (port && isFinite(t) && isFinite(b)) y = t + (spanH - h) / 2

      return {x, y, w, h}
    },


    // Where a wire meets this element, one per port it binds.  The middle of
    // it, except where the middle is what the element is used by: a fader is
    // dragged along its whole length, so a wire landing there sits under the
    // cap and takes the bottom-left corner instead, whichever way it runs.
    //
    // An element binding SEVERAL puts each wire on an edge of its own, in
    // binding order -- an XY pad's X on the bottom, its Y on the left, its press
    // on the top -- so which wire drives which is something you can see.
    //
    // Round the edges rather than a list per count: the pad was the only element
    // that bound more than one and gained a third when its press stopped being a
    // port name and became a binding (see ui/XYPad.vue), so the next one to grow
    // should not have to come back here.
    anchors() {
      const {w, h} = this.dims
      const n = this.binds.length

      if (1 < n) {
        const edge = [{x: w / 2, y: h}, {x: 0, y: h / 2},
          {x: w / 2, y: 0}, {x: w, y: h / 2}]
        return Array.from({length: n}, (_, i) => edge[i % edge.length])
      }

      return [this.ui.ui == 'fader' ? {x: 0, y: h} : {x: w / 2, y: h / 2}]
    },


    binds() {return elBinds(this.ui)},


    style() {
      const {x, y, w, h} = this.dims
      return {
        left:   `${x}px`,
        top:    `${y}px`,
        width:  `${w}px`,
        height: `${h}px`,
      }
    }
  },


  methods: {
    // A view asking for its own panel.  Normally nobody does: a press on a
    // component claims it along with the selection (see Grid.openPanel).  A view
    // that stops the press never lets it get that far, though -- a wave plot
    // with a region to drag is one -- so that view says so instead.
    //
    // Here rather than in the view, so the routing stays in one place and no
    // view has to know how a panel is opened.
    onOpenPanel() {
      if (this.compID)
        openPanel({id: this.compID, comp: this.comp, ui: this.ui})
    },


    // A press on an add-source picks it for the face.  It is stopped here first
    // whatever it does: the grid's pointer capture would block the HTML5
    // dragstart, and the component underneath must not move with the press.
    //
    // Ctrl toggles one and Shift adds, the pair used everywhere (see
    // docs/Mouse_Input.md); a plain press on one already picked LEAVES the
    // selection alone, because the drag that follows carries all of it.
    onAddDown(e) {
      if (!this.isAddSrc) return
      e.stopPropagation()
      if (!this.faceSel || !isPrimary(e)) return

      const key  = this.uiKey
      const keys = new Set(this.faceSel.keys)

      if (ctrlKey(e)) keys.has(key) ? keys.delete(key) : keys.add(key)
      else if (extend(e)) keys.add(key)
      else if (keys.has(key)) return
      else {keys.clear(); keys.add(key)}

      this.faceSel.keys = keys
    },


    // Everything the drag carries: the selection if this element is in it, else
    // this element alone.  Each one keeps its offset from the one under the
    // pointer in UNSCALED px -- face px are grid px (see GRID_SIZE) -- so the
    // group lands on the face laid out the way it was picked up.
    //
    // Measured off the DOM rather than off the graph, because that is the only
    // place the elements of two different components share a coordinate space.
    dragEls() {
      const sel  = this.faceSel
      const keys = sel?.keys.has(this.uiKey) ? [...sel.keys] : [this.uiKey]
      const base = this.$el.getBoundingClientRect()
      const z    = this.gridZoom || 1
      const els  = []

      // Gathered in one pass rather than asked for by key: a key holds a
      // component id, and an id is whatever it was renamed to -- a quote in
      // one would make an attribute selector a syntax error
      const nodes = new Map()
      for (const el of document.querySelectorAll('[data-ui-key]'))
        nodes.set(el.dataset.uiKey, el)

      for (const key of keys) {
        const p  = key == this.uiKey ? this.facePayload : sel?.els.get(key)
        const el = nodes.get(key)
        if (!p || !el) continue

        const r = el.getBoundingClientRect()
        els.push({...p, dx: Math.round((r.left - base.left) / z),
          dy: Math.round((r.top - base.top) / z)})
      }

      return els
    },


    // Element-level hover link (both panes share hoverState).  An element with
    // no key has nothing to link, so it leaves the shared state alone rather
    // than clearing whatever else was hovered.
    //
    // Help is not this signal narrowed: it is keyed by the ELEMENT and not by
    // (id, port), and it is declared on the box rather than set from here (see
    // helpOf).
    onEnter() {
      if (this.hoverKeys.length && (this.onFace || this.compoundPath))
        this.setHover?.(this.hoverKeys)
    },
    // Symmetric with onEnter: only clear what this element could have set
    onLeave() {if (this.hoverKeys.length) this.setHover?.(null)},


    // Start an add-to-face drag: hand the elements off to FaceEditor's drop.
    // Always a LIST, one element or a dozen, so there is one payload shape for
    // the face and its targets to read.
    onDragStart(e) {
      if (!this.isAddSrc) return
      const els = this.dragEls()
      e.dataTransfer.setData('application/x-face-el', JSON.stringify(els))
      e.dataTransfer.effectAllowed = 'copy'

      // The face draws the preview (see FaceEditor): dataTransfer can't be read
      // during dragover, so hand the payload over here
      if (this.faceDrag) this.faceDrag.els = els
      hideDragImage(e)
    },


    onDragEnd() {if (this.faceDrag) this.faceDrag.els = null},
  },


  watch: {
    dims: {
      immediate: true,
      handler() {
        if (!this.id) return

        const anchors = this.anchors
        this.binds.forEach((b, i) => this.portMap.setPortDims(this.id, b.name,
          b.dir == 'output', this.dims, anchors[i] ?? anchors[0]))
      },
    },


    // Publish what this element would add while it is an add-source, and take
    // it back when it stops being one -- leaving the mode is what clears it,
    // so nothing that cannot be dragged is left describing itself.
    facePayload: {
      immediate: true,
      handler(p) {
        if (!this.faceSel) return
        if (p) this.faceSel.els.set(this.uiKey, p)
        else   this.faceSel.els.delete(this.uiKey)
      },
    },
  },


  beforeUnmount() {
    if (this.id)
      for (const b of this.binds)
        this.portMap.delPortDims(this.id, b.name, b.dir == 'output')
    this.faceSel?.els.delete(this.uiKey)
  },
}
</script>


<template lang="pug">
.ui-view.el-box(:style="style", :class="classes",
  :data-ui-index="uiIndex", :data-ui-key="isAddSrc ? uiKey : undefined",
  v-help="helpOf",
  @mouseenter="onEnter", @mouseleave="onLeave",
  @dragenter="onMediaOver", @dragover="onMediaOver",
  @dragleave="onMediaLeave", @drop="onMediaDrop")
  component(:is="uiComp", ref="ctrl", :key="subject", :compID="compID",
    :comp="comp", :port="port", :config="config", :ui="ui", :title="title",
    :class="{highlight}", @open="onOpenPanel")
  //- A transparent overlay reliably blocks the (leaky) control -- CSS
  //- pointer-events:none doesn't stop control internals.  It carries no logic:
  //- on a face FaceEditor drives it via the bubbled pointerdown + data-index;
  //- in a subgraph it's the HTML5 add-drag handle.
  .face-overlay(v-if="blocked", :class="{'add-src': isAddSrc}",
    :data-face-index="onFace ? uiIndex : undefined",
    :draggable="isAddSrc", @dragstart="onDragStart", @dragend="onDragEnd",
    @pointerdown="onAddDown")
    .resize-grip(v-if="faceSingle && !isPortEl")
</template>


<style lang="stylus">
.ui-view
  display flex
  position absolute
  align-items center

  // Drawn, but nothing is feeding it: a channel of a growing component that has
  // no wire (see engine/grow.js).  Still live -- a strip can be set up and
  // named before it is patched -- so this says inactive, not disabled.
  &.dim
    opacity 0.32
  justify-content center

  &.selected
    outline 1px solid #ffd700

  // Cross-view hover link (face element <-> its subgraph twin)
  &.hovering
    outline 2px solid #4a9eff
    outline-offset -1px

  // A library item this element will take is over it
  &.dropping
    outline 2px solid #00ccff
    outline-offset -1px

  // Clip the control to its box so the overlay fully covers it (a <select> etc.
  // has a min-height and would otherwise overflow past the blocker)
  &.has-overlay
    overflow hidden

  // Transparent blocker over the control (reliable inert); no logic of its own
  .face-overlay
    position absolute
    inset 0
    z-index 10
    cursor grab

    // Edit mode: outline subgraph elements so it's clear they're draggable
    &.add-src
      outline 1px dashed rgba(#4a9eff, 0.7)
      outline-offset -1px

    // Corner grip, same shape as the grid component's resize grip
    .resize-grip
      position absolute
      bottom 0
      right 0
      width 14px
      height 14px
      cursor se-resize
      border 3px solid #ffd700
      border-left none
      border-top none
      clip-path polygon(100% 15%, 100% 100%, 15% 100%)

  // What the box does for the element inside it is shared with the panel, which
  // draws the same elements (see `.el-box` in base.styl)
</style>