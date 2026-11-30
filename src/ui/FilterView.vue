<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {bandParams, bandDb} from '../algo/svfMag.js'
import {svfShape, isEQType} from '../algo/SVF.js'
import {toPercent, fromPercent} from '../engine/portScale.js'
import freqAxes     from './freqAxes.js'
import portGesture  from './portGesture.js'
import voiceDraw    from './voiceDraw.js'
import {voiceColor} from './voiceColor.js'
import {wheelAct, wheelPx, fine, isPrimary, NOTCH} from './pointer.js'
import {fitCanvas, rescaling} from './Canvas.js'

const DBTOP = 18
const DBBOT = -42

// The lines the grid rules and the axes label (the frequencies are shared --
// see ui/freqAxes.js).  Every 12dB across the range, so the two ends land on
// DBTOP and DBBOT -- which are the canvas edges, and so go unlabelled.
const DB_LINES = [18, 6, -6, -18, -30, -42]


// Live magnitude-response plot for a filter -- FilterSVF or FilterMoog, and
// nothing here knows which.  The maths is in algo/svfMag.js, keyed off the
// `type` and shared with the EQ's curve, so a filter drawn on either reads the
// same.
//
// One curve per sounding voice, colored the way the Scope colors its traces:
// the newest note bright and filled, every other one a faint line behind it.
// Modulate the cutoff per note and that is what the plot shows.
//
// In the PANEL the curve is also the control: drag it sideways for the cutoff,
// up for the gain, Alt-wheel it for the resonance.  Not on the face, where the
// press belongs to the grid -- there is nothing here to hit, so a drag that
// took the plot would be a component that could not be moved.
export default {
  name:      'FilterView',
  panel:     true,
  panelIcon: 'fa-filter',
  mixins:     [voiceDraw, freqAxes, portGesture, rescaling()],
  gestureLabel: 'filter',
  liveInputs: ['freq', 'res', 'gain'],   // plot what the DSP used, not the knob

  // Whether this is the panel or the picture of one (see elBox.js -- the
  // OBSERVER half of it is not wanted here, as voiceDraw already has one)
  inject: {panelHost: {default: null}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  // Where the pointer is, in the axes' own units, or null while it is away
  data() {return {read: null}},


  // Not reactive: a drag owes an edit rather than a render
  created() {this.drag = null},


  computed: {
    // enum: set value.  `mode` beside it is what makes this a ladder rather
    // than an SVF, and only FilterMoog has one (see svfMag.bandParams)
    typ()  {return this.comp.inputs.type?.value ?? 'lp12'},

    roomy() {return !!this.panelHost},

    dbAxis() {return {top: DBTOP, bot: DBBOT, lines: DB_LINES}},


    // Whether `gain` does anything here.  A ladder has no such port at all;
    // otherwise only the shelves and the bell run as a biquad that has one, and
    // on a pass filter or a notch the port is ignored by the DSP -- and the
    // vertical half of a drag with it (see EQView, where a band with no gain of
    // its own only moves sideways).
    hasGain() {
      return !!this.leaf.inputs?.gain && isEQType(svfShape(this.typ)[0])
    },


    curves() {return this.voiceDraws('freq', vo => this.params(vo))},
  },


  methods: {
    // --- gestures -----------------------------------------------------------

    // The drag is RELATIVE, and in the axes' own units: pressing at 8kHz to
    // nudge a 200Hz cutoff would otherwise throw it across the plot before the
    // gesture began.  So the ratio between where the pointer was and where it
    // is IS the ratio the cutoff moves by, and the dB between them is the dB
    // the gain moves by -- which makes a drag over one division of the grid
    // worth exactly what the grid says.
    onPointerDown(e) {
      if (!this.roomy || !isPrimary(e)) return

      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)

      this.drag = this.at(e)
      this.hold('freq')
      if (this.hasGain) this.hold('gain')
    },


    onPointerMove(e) {
      if (!this.roomy) return

      const c  = this.$refs.canvas
      const at = this.at(e)

      // The readout is resolved here rather than held as a pixel: the canvas is
      // measured per draw, so a stored position would be read back against
      // whatever size the next one happened to be
      this.read = {f: this.xToFreq(at.x, c.clientWidth),
        db: this.yToDb(at.y, c.clientHeight)}

      const d = this.drag
      if (!d) return
      this.drag = at

      this.send('freq', this.leaf.inputs.freq.value *
        this.xToFreq(at.x, c.clientWidth) / this.xToFreq(d.x, c.clientWidth))

      if (this.hasGain)
        this.send('gain', this.leaf.inputs.gain.value +
          this.yToDb(at.y, c.clientHeight) - this.yToDb(d.y, c.clientHeight))

      this.redraw()
    },


    onPointerUp() {
      if (!this.drag) return
      this.drag = null
      this.commit()
    },


    // Res, on the wheel.  Multiplicative where the port is log scaled -- a Q is
    // the same ratio wherever it is taken -- and a fraction of the TRAVEL where
    // it is linear, which is what a ladder's k is: a resonance resting at zero
    // would never leave it by being multiplied.
    //
    // ALT-wheel, which is what adjusts a value under the pointer everywhere
    // (see docs/Mouse_Input.md): a bare wheel is the surface's, so rolling over
    // the panel on the way past would otherwise detune the filter.
    onWheel(e) {
      if (!this.roomy || wheelAct(e) != 'value') return

      e.preventDefault()
      e.stopPropagation()

      const cfg = this.leaf.inputs.res
      const by  = -wheelPx(e) / NOTCH / (fine(e) ? 8 : 2)

      this.hold('res')
      this.send('res', cfg.scale == 'log' ? cfg.value * Math.pow(2, by)
        : fromPercent(cfg, toPercent(cfg, cfg.value) + by / 6))
      this.redraw()
      this.settle()
    },


    // One voice's parameters, and the coefficients they make.  Each port as the
    // DSP read it -- what a family floors or clamps is bandParams' business, so
    // the curve is floored exactly where the filter is
    params(vo) {
      return bandParams(this.typ, this.liveAt('freq', vo, 1000),
        this.liveAt('res', vo, 1), this.liveAt('gain', vo, 0),
        this.leaf.inputs?.mode?.value)
    },


    // One voice's response.  The sounding one is filled and marks its cutoff;
    // the rest are the plain trace the mixin draws.
    curve(ctx, p, w, h, live) {
      const y = x => Math.max(-2, Math.min(h + 2,
        this.dbToY(bandDb(p, this.xToFreq(x, w)), h)))

      if (live && (p.base != 'bell' || p.gain)) {
        ctx.strokeStyle = 'rgba(255,170,0,0.4)'
        ctx.lineWidth   = 1
        const fx = this.freqToX(p.freq, w)
        ctx.beginPath()
        ctx.moveTo(fx, 0)
        ctx.lineTo(fx, h)
        ctx.stroke()
      }

      if (live) {
        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let x = 0; x <= w; x++) ctx.lineTo(x, y(x))
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.fillStyle = voiceColor(p.vo, 0.15)
        ctx.fill()
      }

      this.pen(ctx, p.vo, live)
      this.trace(ctx, w, y, live)
    },


    draw() {
      const c = this.$refs.canvas
      if (!c) return
      const {ctx, w, h} = fitCanvas(c)
      if (!w || !h) return

      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#161616'
      ctx.fillRect(0, 0, w, h)

      this.grid(ctx, w, h)
      this.axes(ctx, w, h)

      const curves = this.curves
      for (let i = 0; i < curves.length; i++)
        this.curve(ctx, curves[i], w, h, i == curves.length - 1)
    },
  },
}
</script>


<template lang="pug">
//- The readout and the gestures are the PANEL's: on a face the readout would
//- cover the curve it describes, and a drag there belongs to the grid
.filter-view(@pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="onPointerUp", @pointercancel="onPointerUp",
  @pointerleave="read = null", @wheel="onWheel")
  canvas(ref="canvas")

  .fv-read(v-if="read")
    span {{$fmts.freq.format(read.f)}}
    span {{$fmts.db.format(read.db)}}
</template>


<style lang="stylus">
.filter-view
  display flex
  position relative
  background #000
  overflow hidden
  min-height 0
  flex 1
  height 100%
  width 100%

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block

  //- Over the top right, where neither axis is.  It does not take the pointer:
  //- the move it would swallow is the one that positions it.
  .fv-read
    position absolute
    top 3px
    right 4px
    display flex
    gap 8px
    padding 2px 5px
    color #cfcfcf
    font 10px/1.3 monospace
    pointer-events none
    white-space nowrap
</style>
