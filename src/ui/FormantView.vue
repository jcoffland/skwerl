<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {bandParams, bandDb} from '../algo/svfMag.js'
import {formantsAt, FORMANTS, STRIDE, FREQ, LEVEL, BW, vowelName, registerName}
  from '../algo/vowels.js'
import freqAxes     from './freqAxes.js'
import portGesture  from './portGesture.js'
import voiceDraw    from './voiceDraw.js'
import {voiceColor, accent} from './voiceColor.js'
import {wheelAct, wheelPx, fine, isPrimary, NOTCH} from './pointer.js'
import {fitCanvas, rescaling} from './Canvas.js'

const DBTOP = 30
const DBBOT = -30

// Every 12dB, so the ends land on DBTOP and DBBOT -- which are the canvas
// edges, and so go unlabelled (as the filter's curve does it)
const DB_LINES = [18, 6, -6, -18]


// The vowel filter's response: the five bells algo/vowels.js puts under a point
// on the vowel and register axes, summed.
//
// The maths is bandParams/bandDb, shared with the filter's curve and the EQ's,
// so a resonance drawn here reads exactly as the same resonance drawn there --
// and it is the RBJ bell the DSP actually builds (see algo/ResBank.set).
//
// Which is also why this view is here rather than being FilterView with a
// different port list: a formant band is not on a port at all.  It is derived
// from the table, so nothing could subscribe to it -- what the voices are read
// from is the five controls the table is read WITH.
export default {
  name:      'FormantView',
  panel:     true,
  panelIcon: 'fa-comment',
  mixins:     [voiceDraw, freqAxes, portGesture, rescaling()],
  gestureLabel: 'formant',

  // What the DSP used, per voice, rather than what the knobs say
  liveInputs: ['vowel', 'register', 'shift', 'bw', 'depth'],

  // Whether this is the panel or the picture of one (see elBox.js)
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
  created() {
    this.drag = null
    this.fmt  = new Float32Array(FORMANTS * STRIDE)
  },


  computed: {
    roomy()  {return !!this.panelHost},
    dbAxis() {return {top: DBTOP, bot: DBBOT, lines: DB_LINES}},
    curves() {return this.voiceDraws('vowel', vo => this.params(vo))},


    // What vowel this IS, which is the one thing the curve cannot say.  In the
    // DOM rather than on the canvas so it shares the readout's corner: the two
    // are never wanted at once, and a canvas legend could not give way to
    // something the pointer decides.
    name() {
      const p = this.curves[this.curves.length - 1]
      return p ? `${vowelName(p.vowel)} · ${registerName(p.reg)}` : ''
    },
  },


  methods: {
    // One voice's five bands.  `bands` is built per voice rather than shared,
    // because voiceDraws keeps every entry it is handed at once -- and it is
    // what the mixin dedups on, so two voices agreeing collapse to one curve.
    params(vo) {
      const vowel = this.liveAt('vowel', vo, 0)
      const reg   = this.liveAt('register', vo, 0)
      const depth = this.liveAt('depth', vo, 18)
      const fmt   = formantsAt(this.fmt, vowel, reg,
        this.liveAt('shift', vo, 0), Math.max(0.01, this.liveAt('bw', vo, 1)))

      const bands = []
      for (let i = 0; i < FORMANTS; i++) {
        const f  = fmt[i * STRIDE + FREQ]
        const bw = fmt[i * STRIDE + BW]

        bands.push(bandParams('bell', f,
          Math.min(60, Math.max(0.5, f / bw)),
          Math.max(0, depth + fmt[i * STRIDE + LEVEL])))
      }

      return {bands, vowel, reg, depth}
    },


    // The bank is bells in SERIES, so the response is the sum of their dB
    db(p, f) {
      let acc = 0
      for (const b of p.bands) acc += bandDb(b, f)
      return acc
    },


    // --- gestures -----------------------------------------------------------

    // Sideways is the formant shift and up is the depth, both RELATIVE and in
    // the axes' own units -- so a drag across one division of the grid is
    // worth exactly what the grid says, wherever it was started (as
    // FilterView's is).
    onPointerDown(e) {
      if (!this.roomy || !isPrimary(e)) return

      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)

      this.drag = this.at(e)
      this.hold('shift', 'depth')
    },


    onPointerMove(e) {
      if (!this.roomy) return

      const c  = this.$refs.canvas
      const at = this.at(e)

      // Resolved here rather than held as a pixel: the canvas is measured per
      // draw, so a stored position would be read back against whatever size
      // the next one happened to be
      this.read = {f: this.xToFreq(at.x, c.clientWidth),
        db: this.yToDb(at.y, c.clientHeight)}

      const d = this.drag
      if (!d) return
      this.drag = at

      // A ratio on the frequency axis IS a semitone count, which is what
      // `shift` is in
      this.send('shift', this.leaf.inputs.shift.value + 12 *
        Math.log2(this.xToFreq(at.x, c.clientWidth) / this.xToFreq(d.x, c.clientWidth)))

      this.send('depth', this.leaf.inputs.depth.value +
        this.yToDb(at.y, c.clientHeight) - this.yToDb(d.y, c.clientHeight))

      this.redraw()
    },


    onPointerUp() {
      if (!this.drag) return
      this.drag = null
      this.commit()
    },


    // The bandwidth scale, on the wheel.  Multiplicative, because `bw` is a log
    // port -- a widening is the same fraction of the travel wherever it is
    // taken.  ALT-wheel, which is what adjusts a value under the pointer
    // everywhere (see docs/Mouse_Input.md).
    onWheel(e) {
      if (!this.roomy || wheelAct(e) != 'value') return

      e.preventDefault()
      e.stopPropagation()

      this.hold('bw')
      this.send('bw', this.leaf.inputs.bw.value *
        Math.pow(2, -wheelPx(e) / NOTCH / (fine(e) ? 8 : 2)))
      this.redraw()
      this.settle()
    },


    // One voice's curve.  The sounding one is filled and marks where its five
    // formants sat; the rest are the plain trace the mixin draws.
    curve(ctx, p, w, h, live) {
      const y = x => Math.max(-2, Math.min(h + 2,
        this.dbToY(this.db(p, this.xToFreq(x, w)), h)))

      if (live) {
        ctx.strokeStyle = accent(this.hue)
        ctx.lineWidth   = 1
        ctx.globalAlpha = 0.35
        ctx.beginPath()

        for (const b of p.bands) {
          if (!b.gain) continue          // a band the table says is not there
          const x = this.freqToX(b.freq, w)
          ctx.moveTo(x, 0)
          ctx.lineTo(x, h)
        }

        ctx.stroke()
        ctx.globalAlpha = 1

        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let x = 0; x <= w; x++) ctx.lineTo(x, y(x))
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.fillStyle = voiceColor(p.vo, 0.15, 62, this.hue)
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
.formant-view(@pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="onPointerUp", @pointercancel="onPointerUp",
  @pointerleave="read = null", @wheel="onWheel")
  canvas(ref="canvas")

  .fv-read
    template(v-if="read")
      span {{$fmts.freq.format(read.f)}}
      span {{$fmts.db.format(read.db)}}
    span(v-else) {{name}}
</template>


<style lang="stylus">
.formant-view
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
    color #cfcfcf
    font 10px/1.3 monospace
    pointer-events none
    white-space nowrap
</style>
