<script>
import Port             from '../ui/Port.vue'
import Icon             from '../ui/Icon.vue'
import Label            from '../ui/Label.vue'
import TextCtrl         from '../ui/TextCtrl.vue'
import Panel            from '../ui/Panel.vue'
import KnobCtrl         from '../ui/KnobCtrl.vue'
import FaderCtrl        from '../ui/FaderCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import NumberCtrl       from '../ui/NumberCtrl.vue'
import Meter            from '../ui/Meter.vue'
import BarMeter         from '../ui/BarMeter.vue'
import SelectCtrl       from '../ui/SelectCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import ScopePlot        from '../ui/ScopePlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'
import ScopeView        from '../ui/ScopeView.vue'
import CompressorView   from '../ui/CompressorView.vue'
import Goniometer       from '../ui/Goniometer.vue'
import Envelope         from '../ui/Envelope.vue'
import ValueDisplay     from '../ui/ValueDisplay.vue'
import PianoRoll        from '../ui/PianoRoll.vue'
import PitchTrace       from '../ui/PitchTrace.vue'
import NoteMask         from '../ui/NoteMask.vue'
import ChordGrid        from '../ui/ChordGrid.vue'
import BeatSeq          from '../ui/BeatSeq.vue'
import VoiceSpread      from '../ui/VoiceSpread.vue'
import PortLED          from '../ui/PortLED.vue'
import Curve            from '../ui/Curve.vue'
import Harmonics        from '../ui/Harmonics.vue'
import FilterView       from '../ui/FilterView.vue'
import Wavetable3D      from '../ui/Wavetable3D.vue'
import Comment          from '../ui/Comment.vue'
import Missing          from '../ui/Missing.vue'
import {hideDragImage}  from './dragImage.js'
import {dragKinds, mediaURIs} from './mediaDrag.js'
import {parse}           from '../engine/MediaRegistry.js'
import {elRefs}         from '../engine/Compound.js'
import {isPortEl, elCompID, elPort, elConfig, elHelp} from './uiElement.js'
import {PORT_PX} from '../engine/portConfig.js'


export default {
  name:   'UIView',
  inject: {
    portMap:      {default: null},
    compoundPath: {default: ''},
    uiEdit:    {default: false},  // subgraph UI-edit mode (drag elements to a face)
    faceState: {default: null},   // {sel}: the FaceEditor's selected element index
    onFace:    {default: false},  // rendered on a compound face (owned by FaceEditor)
    faceEdit:  {default: true},   // ...and that face is editable right now
    hoverState: {default: null},  // {key}: the linked element hovered (both panes)
    setHover:   {default: null},  // fn({id, port} | null)
    setHelp:    {default: null},  // fn({label, help}): what to explain
    faceDrag:   {default: null},  // {el}: what's being dragged onto the face
  },
  components: {
    Port, Icon, Label, TextCtrl, Panel,
    KnobCtrl, FaderCtrl, ButtonCtrl, NumberCtrl, Meter, BarMeter, SelectCtrl,
    SignalPlot, ScopePlot, ScopeView, SpectrumAnalyzer, WaveformPlot,
    CompressorView,
    ValueDisplay,
    Goniometer, Envelope, PianoRoll, PitchTrace, NoteMask, ChordGrid, BeatSeq,
    VoiceSpread, PortLED,
    Curve, Harmonics, FilterView,
    Wavetable3D, Comment, Missing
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


  data() {
    return {
      dropping: false,      // a media drag this element will take is over it

      uis: {
        port:       'Port',
        led:        'PortLED',
        sigplot:    'SignalPlot',
        scope:      'ScopePlot',
        scopeview:  'ScopeView',
        fft:        'SpectrumAnalyzer',
        waveform:   'WaveformPlot',
        compressor: 'CompressorView',
        goniometer: 'Goniometer',
        knob:       'KnobCtrl',
        fader:      'FaderCtrl',
        number:     'NumberCtrl',
        button:     'ButtonCtrl',
        select:     'SelectCtrl',
        meter:      'Meter',
        barMeter:   'BarMeter',
        icon:       'Icon',
        label:      'Label',
        text:       'TextCtrl',
        panel:      'Panel',
        envelope:   'Envelope',
        value:      'ValueDisplay',
        pianoroll:  'PianoRoll',
        pitchtrace: 'PitchTrace',
        notemask:   'NoteMask',
        chordgrid:  'ChordGrid',
        beatseq:    'BeatSeq',
        spread:     'VoiceSpread',
        curve:      'Curve',
        harmonics:  'Harmonics',
        filterview: 'FilterView',
        wavetable:  'Wavetable3D',
        comment:    'Comment',
      }
    }
  },


  computed: {
    // What this element drives, and where -- see uiElement.js, which the
    // inspector's generic control list resolves elements with too.
    isPortEl() {return isPortEl(this.ui)},
    port()     {return elPort(this.ui)},
    config()   {return elConfig(this.comp, this.ui)},
    compID()   {return elCompID(this.id, this.compoundPath)},


    uiComp() {return this.uis[this.ui.ui] ?? 'Missing'},


    // Which library kinds this element takes on a drop.  The component declares
    // it (`media` on the ui entry) rather than the element type implying it: a
    // waveform on a Sampler is loadable, the same waveform on an Oscilloscope
    // is a display.  The element does the work through onMediaDrop(uri, uris),
    // since it owns what its data means -- the list for one that holds a list,
    // the first item for one that holds a single thing.
    accepts() {return this.ui.media ?? null},


    // Merged rather than written inline: the list outgrew a Pug attribute
    classes() {
      return {
        dim:           this.dim,
        selected:      this.faceSelected,
        hovering:      this.hovered,
        dropping:      this.dropping,
        'has-overlay': this.blocked,
      }
    },


    isIn()   {return !!this.ui.input},
    isOut()  {return !!this.ui.output},
    title()  {return this.ui.title ?? this.port},


    // What the help box says this is, when there is one asking (see Inspector).
    // The label the element already shows, so the box names what the pointer is
    // over rather than the port behind it.
    helpOf() {
      return {label: this.ui.label ?? this.title ?? this.ui.ui,
        help: elHelp(this.comp, this.ui)}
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
      const refs = elRefs(this.ui)
      if (refs.length) return refs
      return this.id != undefined && this.port != undefined
        ? [{id: this.id, port: this.port}] : []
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
    hovered() {
      const k = this.hoverState?.key
      return !!k && (this.onFace || !!this.compoundPath) &&
        this.hoverKeys.some(h => k.id == h.id && k.port == h.port)
    },


    dims() {
      const comp = this.comp
      let {w = 1, h = 1, units} = this.ui       // w/h default to 1 (grid) cell

      const gridW  = this.block.w
      const gridH  = this.block.h
      const scaleX = units == 'px' ? 1 : gridW
      const scaleY = units == 'px' ? 1 : gridH
      const compW  = comp.width  * gridW
      const compH  = comp.height * gridH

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


    // Where a wire meets this element.  The middle of it, except where the
    // middle is what the element is used by: a fader is dragged along its
    // whole length, so a wire landing there sits under the cap.  It takes the
    // bottom-left corner instead, whichever way the fader runs.
    anchor() {
      const {w, h} = this.dims
      return this.ui.ui == 'fader' ? {x: 0, y: h} : {x: w / 2, y: h / 2}
    },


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
    // Keep the grid from starting a component-move (its pointer capture would
    // block the HTML5 dragstart) when this element is an add-source.
    onAddDown(e) {if (this.isAddSrc) e.stopPropagation()},


    // Element-level hover link (both panes share hoverState).  An element with
    // no key has nothing to link, so it leaves the shared state alone rather
    // than clearing whatever else was hovered.
    //
    // The help box is a separate signal, and not the same one narrowed: it is
    // keyed by the ELEMENT and not by (id, port), so a decoration -- which has
    // no key on purpose, having nothing to link to -- still explains itself.
    onEnter() {
      this.setHelp?.(this.helpOf)

      if (this.hoverKey && (this.onFace || this.compoundPath))
        this.setHover?.(this.hoverKey)
    },
    // Symmetric with onEnter: only clear what this element could have set
    onLeave() {if (this.hoverKey) this.setHover?.(null)},


    // Start an add-to-face drag: hand the element off to FaceEditor's drop.
    onDragStart(e) {
      if (!this.isAddSrc) return
      const payload = {id: this.id, port: this.port,
        kind: this.ui.ui == 'port' ? 'port' : 'control',
        out:  this.isOut, type: this.config?.type,
        w:    this.dims.w, h: this.dims.h, ui: this.ui}
      e.dataTransfer.setData('application/x-face-el', JSON.stringify(payload))
      e.dataTransfer.effectAllowed = 'copy'

      // The face draws the preview (see FaceEditor): dataTransfer can't be read
      // during dragover, so hand the payload over here
      if (this.faceDrag) this.faceDrag.el = payload
      hideDragImage(e)
    },


    onDragEnd() {if (this.faceDrag) this.faceDrag.el = null},


    // A media drag this element takes stops here: let it reach the grid too and
    // the drop would also build a second component behind this one.  One item
    // it takes is enough -- the rest are dropped on the way in (see onMediaDrop).
    takes(e) {return dragKinds(e).some(k => this.accepts?.includes(k))},


    onMediaOver(e) {
      if (!this.takes(e)) return

      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      this.dropping = true
    },


    onMediaLeave() {this.dropping = false},


    onMediaDrop(e) {
      if (!this.takes(e)) return

      e.preventDefault()
      e.stopPropagation()
      this.dropping = false

      const uris = mediaURIs(e).filter(u => this.accepts.includes(parse(u).kind))
      this.$refs.ctrl?.onMediaDrop?.(uris[0], uris)
    },
  },


  watch: {
    dims: {
      immediate: true,
      handler() {
        if (this.id && (this.isOut || this.isIn))
          this.portMap.setPortDims(this.id, this.port, this.isOut, this.dims,
            this.anchor)
      },
    }
  },


  beforeUnmount() {
    if (this.id) this.portMap.delPortDims(this.id, this.port, this.isOut)
  },
}
</script>


<template lang="pug">
.ui-view(:style="style", :class="classes",
  @mouseenter="onEnter", @mouseleave="onLeave",
  @dragenter="onMediaOver", @dragover="onMediaOver",
  @dragleave="onMediaLeave", @drop="onMediaDrop")
  component(:is="uiComp", ref="ctrl", :key="subject", :compID="compID",
    :comp="comp", :port="port", :config="config", :ui="ui", :title="title",
    :class="{highlight}")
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

  > *
    display flex
    flex 1 1 auto
    min-height 0
    min-width 0
    width 100%
    height 100%
    box-sizing border-box
    align-items center
    justify-content center
    // border 1px solid #ff0

    > canvas
      flex 1
      min-height 0
      width 100%
      height 100%
      display block
      background #00
</style>