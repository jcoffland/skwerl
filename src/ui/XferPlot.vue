<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}      from './Canvas.js'
import curveAxes   from './curveAxes.js'
import elBox        from './elBox.js'
import liveInputs  from './liveInputs.js'
import stateSub    from './stateSub.js'
import {glides}    from '../engine/portScale.js'
import {elValue}   from '../components/uiElement.js'
import {docOf, renderFrame, posOf, docKey} from '../engine/frameDoc.js'
import {readLut, LUT, xAt} from '../algo/Chebyshev.js'
import {voicePen, voiceColor, accent, elHue} from './voiceColor.js'

const HEAD  = 3      // the voice payload's header (see engine/VoicePlot.js)
const OWN   = 256    // points in the picture this draws for itself
const GRAB  = 7      // px of reach for the bias dot
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))


// The COMBINED signal: what a distortion is actually putting the signal
// through, whatever the frames are doing.
//
// Half of the `xfer` element -- the other half is the document as a wavetable,
// and which one is on screen depends on how the frames are being read (see
// XferView.vue).  This is the one that answers "what is the signal being put
// through", which no single control can say once curves are being scanned or
// chained: the COMPOSITE, per sounding voice, computed where the maths lives and
// sent as a curve per voice (see VoicePlot, and audio/Distortion.js).
//
// Not an editor -- the bars are (see HarmBars.vue).
//
// Three things over it:
//
//  - the identity diagonal, faint.  How far the curve departs from it IS the
//    distortion, and nothing else on screen says that at a glance.
//  - the level band: where the signal actually sat on the curve last block.  A
//    curve is only doing something in the part of it the signal reaches, and
//    this is what tells you the drive is wrong before your ears do.
//  - the bias dot, at the operating point.  Draggable, which is the one edit
//    here: `bias` is the x the curve is centred on, and putting it somewhere is
//    a gesture rather than a number.  Double-click to zero it.
//
// A hysteresis loop draws as a loop because the component sweeps the model both
// ways rather than sampling a function (see Distortion._sweep) -- so the two
// halves of the trace separate exactly when there is memory to show.
export default {
  name:       'XferPlot',
  // `elBox` for the OBSERVER: this draws only when the document or a live
  // value changes, so a box that changed on its own has no draw coming to
  // follow it -- the bitmap stayed the size it was last drawn at and the
  // browser SCALED it, which is a blurry picture that never re-rules its axes
  // (Joseph, 2026-09-10).  Same reason FrameDoc has one.
  mixins:     [elBox, curveAxes, liveInputs, stateSub, rescaling()],
  liveInputs: ['bias'],


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {drag: null}},


  watch: {
    liveVals: {handler() {this.draw()}, deep: true},
    ownKey()  {this.draw()},
  },


  mounted() {this.draw()},


  computed: {
    // What the dot is showing: the live value while a drag is running, so the
    // dot follows the pointer without waiting for the worker to answer
    bias() {return this.drag?.at ?? this.live('bias', 0)},
    biasIdx() {return this.leaf?.inputs?.bias?._index},

    // The phosphor the face element asked for (see voiceColor.js)
    hue() {return elHue(this.ui)},

    // On a face, the curve fills the box (see curveAxes)
    bare() {return !this.roomy},


    // Where the frames are, which is not where this element points: the element
    // is the component's `curve` state and the document is its own data -- one
    // of its banks, which ui/XferView.vue names in `frames`, as it hands the
    // waterfall half the same path
    doc() {
      return {...this.ui, data: this.ui.frames ?? ['frames'], index: undefined}
    },


    // What a self-drawn picture depends on, so a document edited before the
    // transport has ever run redraws (see ownPayload)
    ownKey() {
      return this.signal ? '' :
        `${docKey(elValue(this.comp, this.doc))}:${
          this.comp?.inputs?.mode?.value ?? ''}:${
          this.comp?.inputs?.index?.value ?? 0}`
    },
  },


  methods: {
    onMessage(msg) {
      this.signal = msg.data
      this.draw()
    },


    // Whether the pointer is on the operating point
    onDot(e) {
      const f = this.frame()
      return Math.hypot(this.ex(e) - this.xOf(this.bias),
        this.ey(e) - this.yOf(this.biasY(f))) <= GRAB
    },


    // How the payload is laid out.  The last two of a voice's points are the
    // level band rather than curve, which is what keeps the whole picture in one
    // message and so on one index -- a compound's face publishes no siblings for
    // a second one to be found through (see docs/Audio_Component_Interface.md).
    frame() {
      const d = this.signal ?? this.ownPayload()
      if (!d?.length || !isNaN(d[0])) return null

      const pts = (d[2] | 0) - 2
      if (pts <= 0) return null

      const stride = pts + 3
      return {d, pts, stride, cur: d[1] | 0,
        voices: (d.length - HEAD) / stride}
    },


    // The same payload, computed HERE, for when the DSP has published none.
    //
    // Which is most of a session's first minute: an AudioContext starts suspended
    // and only a user gesture may resume one, so nothing processes and nothing is
    // published until the transport is first played -- and a shape being authored
    // before then had no picture at all.  Which is the rule this project already
    // committed to: a view must not need the transport.
    //
    // The shapes only, as the mode READS them: `bias` shifts where the curve is
    // sampled, because the dot is drawn at it, and there is no level band because
    // nothing has sat anywhere.  `drive` needs none of this -- it is gain INTO
    // the curve, and the curve is drawn over its whole domain either way.
    //
    // Replaced the instant a real message lands, which is why it is not cached:
    // it is drawn once or twice at most.
    ownPayload() {
      const frames = docOf({frames: elValue(this.comp, this.doc)}).frames
      const n      = frames.length
      if (!n) return null

      const mode = this.comp?.inputs?.mode?.value ?? 'scan'
      const at   = Math.max(0, Math.min(1, this.comp?.inputs?.index?.value ?? 0))
      const bias = this.bias
      const luts = []

      // A chain reads every frame; a scan reads the two the index sits between
      const lo = Math.min(n - 1, Math.floor(at * (n - 1)))
      const hi = Math.min(n - 1, lo + 1)
      const f  = at * (n - 1) - lo

      for (let i = 0; i < n; i++)
        if (mode == 'series' || i == lo || i == hi)
          luts[i] = renderFrame(frames[i], posOf(i, n), new Float32Array(LUT), i)

      const out = new Float32Array(HEAD + OWN + 3)
      out[0] = NaN
      out[1] = 0
      out[2] = OWN + 2
      out[HEAD] = 1                    // one voice, and it is the live one

      for (let k = 0; k < OWN; k++) {
        const x = xAt(k, OWN) + bias
        let y = x

        if (mode == 'series') for (let i = 0; i < n; i++) y = readLut(luts[i], y)
        else y = readLut(luts[lo], x) * (1 - f) + readLut(luts[hi], x) * f

        out[HEAD + 1 + k] = y
      }

      return out
    },


    // The y range this payload needs (see curveAxes.topFor)
    peakOf(f) {
      let peak = 1

      for (let vo = 0; vo < f.voices; vo++) {
        const base = HEAD + vo * f.stride
        if (!f.d[base]) continue

        for (let i = 0; i < f.pts; i++) {
          const a = Math.abs(f.d[base + 1 + i])
          if (peak < a) peak = a
        }
      }

      return this.topFor(peak)
    },


    // --- the bias dot ---------------------------------------------------------
    // Where the curve is at the operating point, for the voice on top
    biasY(f) {
      if (!f) return 0

      const base = HEAD + f.cur * f.stride
      if (!f.d[base]) return 0

      const p = clamp((this.bias + 1) * 0.5, 0, 1) * (f.pts / 2 - 1)
      return f.d[base + 1 + Math.round(p)]
    },


    onDown(e) {
      if (!this.onDot(e)) return

      e.stopPropagation()          // ...or the grid takes it as a component drag
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.drag = {id: e.pointerId, at: this.bias, from: this.bias}
      this.onMove(e)
    },


    onMove(e) {
      if (!this.drag) return
      this.drag.at = clamp(this.xAt(this.ex(e)), -1, 1)

      // Live to the worker, so the sound follows the gesture; the undoable
      // value is written once, on release (see ui/BaseCtrl.vue)
      if (this.biasIdx != undefined)
        this.$root.engine.sendValue(this.biasIdx, this.drag.at,
          glides(this.leaf.inputs.bias))

      this.draw()
    },


    onUp() {
      const d = this.drag
      if (!d) return
      this.drag = null
      this.setSib('bias', d.at, d.from)
      this.draw()
    },


    onDouble(e) {
      if (!this.onDot(e)) return

      e.stopPropagation()
      this.setSib('bias', 0)
    },


    // --- drawing --------------------------------------------------------------
    // One voice's trace: the up sweep and the down sweep in order, so memory
    // shows as the two of them parting company
    trace(ctx, f, base) {
      const half = f.pts / 2

      this.plot(ctx, f.pts, i => ({
        x: (i < half ? i : f.pts - 1 - i) / (half - 1) * 2 - 1,
        y: f.d[base + 1 + i],
      }))
    },


    // Where the signal sat, as a band across the curve's own x axis
    band(ctx, f, vo, base) {
      const r  = this.rect()
      const lo = f.d[base + 1 + f.pts]
      const hi = f.d[base + 2 + f.pts]
      if (hi <= lo) return

      const x0 = this.xOf(lo)
      ctx.fillStyle = voiceColor(vo, 0.1, 62, this.hue)
      ctx.fillRect(x0, r.y, Math.max(1, this.xOf(hi) - x0), r.h)
    },


    draw() {
      // A message arriving while the view is on its way out would otherwise
      // throw out of the engine's queue and take every other listener with it
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      this.w = canvas.w
      this.h = canvas.h

      const f  = this.frame()
      this.top = f ? this.peakOf(f) : 1

      canvas.clear()
      this.axes(ctx)
      if (!f) return

      for (let vo = 0; vo < f.voices; vo++) {
        const base = HEAD + vo * f.stride
        if (f.d[base]) this.band(ctx, f, vo, base)
      }

      // The current voice last, so it lands on top of the rest
      for (let pass = 0; pass < 2; pass++)
        for (let vo = 0; vo < f.voices; vo++) {
          const live = vo == f.cur
          if (live != !!pass) continue

          const base = HEAD + vo * f.stride
          if (!f.d[base]) continue

          voicePen(ctx, vo, live, this.hue)
          this.trace(ctx, f, base)
        }

      // The operating point.  Hollow while it sits at zero, so a bias that has
      // been set reads differently from one that has not.  In the family's
      // accent, since it sits ON the curve and has to be the one thing there
      // that is not the curve's color.
      const bx  = this.xOf(this.bias)
      const by  = this.yOf(clamp(this.biasY(f), -this.top, this.top))
      const dot = accent(this.hue)

      ctx.strokeStyle = dot
      ctx.fillStyle   = this.bias || this.drag ? dot : '#0d0d0d'
      ctx.lineWidth   = 1.5
      ctx.beginPath()
      ctx.arc(bx, by, 4, 0, 7)
      ctx.fill()
      ctx.stroke()
    },
  },
}
</script>


<template lang="pug">
.xfer-plot.el-stack
  canvas(ref="canvas", @pointerdown="onDown", @pointermove="onMove",
    @pointerup="onUp", @pointercancel="onUp", @lostpointercapture="onUp",
    @dblclick="onDouble")
</template>


<style lang="stylus">
.xfer-plot
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  background #000

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
</style>
