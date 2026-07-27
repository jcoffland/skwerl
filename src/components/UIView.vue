<script>
import Port             from '../ui/Port.vue'
import Icon             from '../ui/Icon.vue'
import Label            from '../ui/Label.vue'
import KnobCtrl         from '../ui/KnobCtrl.vue'
import ButtonCtrl       from '../ui/ButtonCtrl.vue'
import NumberCtrl       from '../ui/NumberCtrl.vue'
import Meter            from '../ui/Meter.vue'
import BarMeter         from '../ui/BarMeter.vue'
import SelectCtrl       from '../ui/SelectCtrl.vue'
import SignalPlot       from '../ui/SignalPlot.vue'
import SpectrumAnalyzer from '../ui/SpectrumAnalyzer.vue'
import WaveformPlot     from '../ui/WaveformPlot.vue'
import CompressorView   from '../ui/CompressorView.vue'
import Goniometer       from '../ui/Goniometer.vue'
import Envelope         from '../ui/Envelope.vue'
import Ratio            from '../ui/Ratio.vue'
import ValueDisplay     from '../ui/ValueDisplay.vue'
import PianoRoll        from '../ui/PianoRoll.vue'
import Curve            from '../ui/Curve.vue'
import FilterView       from '../ui/FilterView.vue'
import Wavetable3D      from '../ui/Wavetable3D.vue'
import Missing          from '../ui/Missing.vue'


export default {
  name:   'UIView',
  inject: {
    portMap:      {default: null},
    compoundPath: {default: ''},
    uiEdit:    {default: false},  // subgraph UI-edit mode (drag elements to a face)
    faceState: {default: null},   // {sel}: the FaceEditor's selected element index
    onFace:    {default: false},  // rendered on a compound face (owned by FaceEditor)
    hoverState: {default: null},  // {key}: the linked element hovered (both panes)
    setHover:   {default: null},  // fn({id, port} | null)
    faceView:   {default: null},  // {zoom}: the face editor's scale
  },
  components: {
    Port, Icon, Label,
    KnobCtrl, ButtonCtrl, NumberCtrl, Meter, BarMeter, SelectCtrl,
    SignalPlot, SpectrumAnalyzer, WaveformPlot, CompressorView, ValueDisplay,
    Goniometer, Envelope, Ratio, PianoRoll, Curve, FilterView, Wavetable3D,
    Missing
  },


  props: {
    id:        {type: String},
    comp:      {type: Object},
    ui:        {type: Object},
    block:     {type: Object},
    highlight: {type: Boolean},
    uiIndex:   {type: Number, default: -1},   // index in comp.ui (for reposition)
  },


  data() {
    return {
      uis: {
        port:       'Port',
        group:      'Port',
        sigplot:    'SignalPlot',
        fft:        'SpectrumAnalyzer',
        waveform:   'WaveformPlot',
        compressor: 'CompressorView',
        goniometer: 'Goniometer',
        knob:       'KnobCtrl',
        number:     'NumberCtrl',
        button:     'ButtonCtrl',
        select:     'SelectCtrl',
        meter:      'Meter',
        barMeter:   'BarMeter',
        icon:       'Icon',
        label:      'Label',
        envelope:   'Envelope',
        ratio:      'Ratio',
        value:      'ValueDisplay',
        pianoroll:  'PianoRoll',
        curve:      'Curve',
        filterview: 'FilterView',
        wavetable:  'Wavetable3D',
      }
    }
  },


  computed: {
    // Internals are present only for a local compound (and for the palette /
    // library previews); a linked instance is a black box whose face carries
    // its own port configs, hoisted from the leaves by the worker.
    hasInner() {return !!this.comp.data?.graph},


    // A proxy control mirrors an inner component's control on a compound face
    // (has a `ref` and isn't a port); its config/compID resolve to that inner
    // component so both views drive the same input.
    isProxy() {return !!this.ui.ref && this.ui.ui != 'port' && this.hasInner},
    isPortEl() {return this.ui.ui == 'port' || this.ui.ui == 'group'},


    // Address the worker by full path when editing inside a compound, so a
    // control's commands/previews target the flattened leaf `cid/inner`.
    compID() {
      const parts = [this.compoundPath, this.id]
      if (this.isProxy) parts.push(this.ui.ref.id)
      return parts.filter(Boolean).join('/')
    },


    uiComp() {return this.uis[this.ui.ui] ?? 'Missing'},
    isIn()   {return !!this.ui.input},
    isOut()  {return !!this.ui.output},
    title()  {return this.ui.title ?? this.port},


    // A proxy renders the inner component (so vis views read its inputs/state)
    resolvedComp() {
      if (this.isProxy)
        return this.comp.data?.graph?.components?.[this.ui.ref.id] ?? this.comp
      // On a linked compound the element itself stands in for the component it
      // maps to: the worker hoists that leaf's spec and data onto the face, so
      // a control reading `comp.data` gets the element's own.
      if (this.ui.ref && this.ui.state) return this.config ?? this.comp
      return this.comp
    },


    // The element's external name -- what the UI calls it when it tells the
    // engine something changed.  An element the compound never named falls back
    // to the endpoint it refs, so the message is still addressed to something.
    port() {
      if (this.isProxy) return this.ui.ref.port
      return this.ui.state ?? this.ui.input ?? this.ui.output ?? this.ui.ref?.port
    },


    // The connection endpoint name.  For a proxy, `port` is the inner ref port
    // (what the control drives), but its wire endpoint is the compound's own
    // external port name, which may differ (deduped).
    portName() {return this.ui.input ?? this.ui.output ?? this.port},


    config() {
      if (this.ui.ui == 'group') return {type: 'signal', color: this.ui.color}
      if (this.isProxy) {
        const inner = this.resolvedComp
        const p     = this.ui.ref.port
        return inner?.inputs?.[p] ?? inner?.outputs?.[p] ??
          inner?.state?.[p] ?? {}
      }
      // Linked compound: the hoisted face config, by external name
      if (this.ui.ref)
        return this.comp.inputs?.[this.ui.input] ??
          this.comp.outputs?.[this.ui.output] ??
          this.comp.state?.[this.ui.state] ?? {}
      if (this.ui.state)  return this.comp.state[this.port]
      if (this.ui.input)  return this.comp.inputs[this.port]
      if (this.ui.output) return this.comp.outputs[this.port]
    },


    // A subgraph element is an add-source in edit mode: HTML5-drag it onto a
    // compound face (FaceEditor handles the drop).  Face elements are laid out
    // by FaceEditor, not here.
    isAddSrc()     {return !!this.uiEdit && !this.onFace && !!this.compoundPath && !!this.id},
    faceSelected() {return this.onFace && !!this.faceState?.selected?.has(this.uiIndex)},
    faceSingle()   {return this.faceSelected && this.faceState?.selected?.size == 1},


    // The inner (id, port) this element represents -- a face proxy/port and its
    // subgraph twin share the same key, so hovering one highlights the other.
    hoverKey() {
      return this.ui.ref ? {id: this.ui.ref.id, port: this.ui.ref.port}
        : {id: this.id, port: this.port}
    },
    hovered() {
      const k = this.hoverState?.key
      return !!k && (this.onFace || !!this.compoundPath) &&
        k.id == this.hoverKey.id && k.port == this.hoverKey.port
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

      w = (isFinite(l) && isFinite(r)) ? compW - r - l : (isFinite(w) ? w : 1)
      h = (isFinite(t) && isFinite(b)) ? compH - t - b : (isFinite(h) ? h : 1)
      const x = isFinite(l) ? l : (isFinite(r) ? compW - r - w : 0)
      const y = isFinite(t) ? t : (isFinite(b) ? compH - b - h : 0)

      return {x, y, w, h}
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


    // Element-level hover link (both panes share hoverState)
    onEnter() {if (this.onFace || this.compoundPath) this.setHover?.(this.hoverKey)},
    onLeave() {this.setHover?.(null)},


    // Start an add-to-face drag: hand the element off to FaceEditor's drop.
    onDragStart(e) {
      if (!this.isAddSrc) return
      const payload = {id: this.id, port: this.port,
        kind: this.ui.ui == 'group' ? 'group'
          : this.ui.ui == 'port' ? 'port' : 'control',
        out:  this.isOut, type: this.config?.type,
        w:    this.dims.w, h: this.dims.h, ui: this.ui}
      e.dataTransfer.setData('application/x-face-el', JSON.stringify(payload))
      e.dataTransfer.effectAllowed = 'copy'
      this.setDragImage(e)
    },


    // The draggable overlay is transparent, so show the element itself as the
    // drag image -- scaled from this pane's on-screen size to the face's, so it
    // previews the drop instead of jumping size when it lands.
    setDragImage(e) {
      const rect  = this.$el.getBoundingClientRect()
      const shown = rect.width / (this.dims.w || 1)   // this pane's scale
      const scale = (this.faceView?.zoom ?? 1) / (shown || 1)

      const wrap = document.createElement('div')
      wrap.style.cssText = 'position:fixed;top:-2000px;left:0;' +
        `pointer-events:none;transform:scale(${scale});transform-origin:top left`

      const ghost = this.$el.cloneNode(true)
      Object.assign(ghost.style, {position: 'relative', left: '0px', top: '0px'})
      wrap.appendChild(ghost)
      document.body.appendChild(wrap)

      // cloneNode copies a canvas element but not what's drawn on it
      const srcs = this.$el.querySelectorAll('canvas')
      ghost.querySelectorAll('canvas').forEach((c, i) =>
        c.getContext('2d')?.drawImage(srcs[i], 0, 0))

      try {
        e.dataTransfer.setDragImage(wrap, e.offsetX * scale, e.offsetY * scale)
      } catch (_) {}

      setTimeout(() => wrap.remove())
    },
  },


  watch: {
    dims: {
      immediate: true,
      handler() {
        if (this.id && (this.isOut || this.isIn))
          this.portMap.setPortDims(this.id, this.portName, this.isOut, this.dims)
      },
    }
  },


  beforeUnmount() {
    if (this.id) this.portMap.delPortDims(this.id, this.portName, this.isOut)
  },
}
</script>


<template lang="pug">
.ui-view(:style="style",
  :class="{selected: faceSelected, hovering: hovered, 'has-overlay': onFace || isAddSrc}",
  @mouseenter="onEnter", @mouseleave="onLeave")
  component(:is="uiComp", :compID="compID", :comp="resolvedComp", :port="port",
    :config="config", :ui="ui", :title="title", :class="{highlight}")
  //- A transparent overlay reliably blocks the (leaky) control -- CSS
  //- pointer-events:none doesn't stop control internals.  It carries no logic:
  //- on a face FaceEditor drives it via the bubbled pointerdown + data-index;
  //- in a subgraph it's the HTML5 add-drag handle.
  .face-overlay(v-if="onFace || isAddSrc", :class="{'add-src': isAddSrc}",
    :data-face-index="onFace ? uiIndex : undefined",
    :draggable="isAddSrc", @dragstart="onDragStart", @pointerdown="onAddDown")
    .resize-grip(v-if="faceSingle && !isPortEl")
</template>


<style lang="stylus">
.ui-view
  display flex
  position absolute
  align-items center
  justify-content center

  &.selected
    outline 1px solid #ffd700

  // Cross-view hover link (face element <-> its subgraph twin)
  &.hovering
    outline 2px solid #4a9eff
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