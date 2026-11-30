<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {bandParams, bandDb} from '../algo/svfMag.js'
import {bandColor, bandCount} from '../algo/eqBands.js'
import freqAxes    from './freqAxes.js'
import portGesture from './portGesture.js'
import eqApply     from './eqApply.js'
import voiceDraw   from './voiceDraw.js'
import stateSub    from './stateSub.js'
import {voiceColor} from './voiceColor.js'
import {wheelAct, wheelPx, fine, isPrimary, NOTCH} from './pointer.js'
import elBox from './elBox.js'
import {fitCanvas, rescaling} from './Canvas.js'

const DBTOP = 27          // ...so a band maxed at +24dB still has its dot inside
const DBBOT = -27

// The spectra get an axis of their own rather than the curve's: a backdrop over
// 90dB, where the curve is a ±27dB ruler you read gains off
const SPEC_TOP = 0
const SPEC_BOT = -90

// The rate the analysis was run at.  A display constant, as it is in every other
// view of a spectrum here -- what it costs to be wrong is a fraction of a bin.
const RATE  = 48000
const FSIZE = 4096
const BINS  = FSIZE / 2

// The lines the grid rules and the axis labels (the frequencies are shared --
// see ui/freqAxes.js)
const DB_LINES = [-24, -18, -12, -6, 6, 12, 18, 24]

const DOT   = 4           // radius drawn
const GRAB  = 11          // ...and the radius that takes a press

// Which port is asked which voices are sounding.  Any of them answers the same
// -- they all belong to one component -- but it has to be one that is actually
// subscribed, so this one always is (see livePorts).
const VOICE_SRC = 'freq0'


// The EQ's curve: the spectra going in and coming out, the component's bands
// over them, and a dot per band to drag them by.  However many bands that is --
// the same view draws a four-band EQ (see algo/eqBands.js, bandCount).
//
// Drag a dot sideways for its frequency and up for its gain; the wheel over one
// is its resonance.  A band with no gain of its own -- a pass filter, a notch --
// rides the curve at its cutoff instead, and only moves sideways.
//
// Everything here is drawn on the PREWARPED frequency axis (see algo/svfMag.js),
// which is the axis the filters are built on: the analog prototype reads several
// dB high in the top octave, and an EQ is a thing people trust to the dB.
export default {
  name:      'EQView',
  panel:     true,
  panelIcon: 'fa-sliders',
  mixins:     [elBox, voiceDraw, freqAxes, portGesture, eqApply, stateSub,
    rescaling()],
  gestureLabel: 'EQ band',


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
    // Declared so the generic element title (see UIView) stays off the root:
    // one native tooltip over the whole canvas cannot name what it points at
    title:  {type: String},
  },


  computed: {
    // However many the component in hand has: this same view draws a four-band
    // EQ, and the count is its ports and not a constant (see algo/eqBands.js)
    bands() {return bandCount(this.leaf.inputs)},


    // Only the bands something is actually driving are worth a live
    // subscription: an EQ nobody is modulating is one curve off the knobs, and
    // three publishes a band per voice at 30Hz to say so.
    //
    // VOICE_SRC is the exception, and is subscribed whatever is driving it,
    // because it is the port `curves` asks which voices are sounding.  An
    // unsubscribed port publishes nothing, and nothing reads as NO voices --
    // which drew a single curve off the knobs however many notes were playing,
    // and left every one of them out whenever the thing varying per voice was
    // `shift` rather than this band.  One subscription against all of them.
    livePorts() {
      const on  = this.wired
      const out = [VOICE_SRC]

      for (const port of this.ports)
        if (port != VOICE_SRC &&
            (on?.has(port) || this.leaf.inputs?.[port]?.mod != undefined))
          out.push(port)

      return out
    },


    ports() {
      const out = ['shift']

      for (let i = 0; i < this.bands; i++)
        out.push(`freq${i}`, `res${i}`, `gain${i}`)

      return out
    },


    types() {
      return Array.from({length: this.bands},
        (_, i) => this.leaf.inputs?.[`type${i}`]?.value ?? 'off')
    },


    // Which component of the pair each band is on, and whether any of them is
    // on one at all.  Both are the component's own rather than a voice's: a
    // domain is an enum, and an enum belongs to the component.
    doms() {
      return Array.from({length: this.bands},
        (_, i) => this.leaf.inputs?.[`dom${i}`]?.value ?? 'both')
    },


    split() {return this.doms.some(d => d != 'both')},


    // Whether the spectra are being sent at all (see EQ.onEdit)
    showSpec() {return this.leaf.data?.spectrum ?? true},


    // Which of this component's inputs have a wire on them.  The connections
    // live in the graph the component sits in, named by its local id -- as
    // ScopeView reads them.  Null on a linked compound's face, which has no
    // inner component here to read.
    wired() {
      const path = String(this.compID).split('/')
      const id   = path.pop()
      let graph  = this.$root.rootGraph

      for (const p of path) graph = graph?.components?.[p]?.data?.graph
      if (!graph?.connections) return null

      return new Set(graph.connections
        .filter(c => c.dstID == id).map(c => c.dstPort))
    },


    // The span the curve is drawn over, and the lines the grid rules on it
    dbAxis() {return {top: DBTOP, bot: DBBOT, lines: DB_LINES}},


    curves() {return this.voiceDraws(VOICE_SRC, vo => this.params(vo))},
  },


  // Not reactive: the spectra are drawn imperatively (what the gesture in
  // progress holds is portGesture's)
  created() {
    this.spec = null        // the last message: pre bins then post bins
    this.bins = null        // x -> bin range, rebuilt with the width
    this.dotPos = []        // where the dots were last drawn, for hit testing
    this.drag = null        // a dot being moved
    this.lastClick = 0
    this.hover = -1
  },


  methods: {
    // A `.skwerl-eq` dropped on the curve, on the face or in the panel: the
    // element declares the kind (`media` on it) and UIView and PanelView both
    // hand the drop here (see components/mediaTarget.js).  One item -- a curve
    // holds one setting, so a multi-select drops its first.
    onMediaDrop(uri) {return this.loadEQ(uri)},


    onMessage(msg) {
      this.spec = msg.data
      this.draw()
    },


    // --- what to draw ------------------------------------------------------

    // One voice's band parameters, as the numbers the DSP used, with `shift`
    // already folded into every frequency -- so what is drawn is where the band
    // actually is.
    //
    // Flat numbers rather than resolved coefficients because voiceDraws dedups
    // on what this returns, and stringifying a coefficient set per band per
    // voice per frame is not what that is for.
    params(vo) {
      const shift = Math.pow(2, this.liveAt('shift', vo, 0) / 12)
      const v     = []

      for (let i = 0; i < this.bands; i++)
        v.push(this.liveAt(`freq${i}`, vo, 1000) * shift,
          Math.max(0.05, this.liveAt(`res${i}`, vo, 1)),
          this.liveAt(`gain${i}`, vo, 0))

      return {v, shift}
    },


    // ...and those numbers as the coefficient sets a magnitude comes from.  An
    // `off` band is a hole rather than a missing entry, so a band index means
    // the same thing everywhere.
    bandsOf(p) {
      const out = []

      for (let i = 0; i < this.bands; i++)
        out.push(this.types[i] == 'off' ? null
          : bandParams(this.types[i], p.v[i * 3], p.v[i * 3 + 1],
            p.v[i * 3 + 2]))

      return out
    },


    // What ONE component of the pair is multiplied by at f: the bands on the
    // pair plus the bands on that component, and nothing else.
    //
    // There are only ever two of these, and that is the whole reason the basis
    // is one switch rather than per band.  A band on the pair affects both
    // components equally, so with every band diagonal in one basis the
    // response of the pair is exactly two curves -- what A gets and what B
    // gets.  Summing them all into one curve instead would state a response
    // that neither component has.
    sumDb(bands, f, comp = 'a') {
      let db = 0

      for (let i = 0; i < bands.length; i++) {
        const dom = this.doms[i]
        if (bands[i] && (dom == 'both' || dom == comp))
          db += bandDb(bands[i], f)
      }

      return db
    },


    // --- axes -------------------------------------------------------------

    // Where band i's dot sits.  A band with a gain is drawn at the gain, which
    // is what the drag sets; one without has nothing to drag vertically, so it
    // rides the curve at its cutoff instead.
    dotAt(bands, i, w, h) {
      const b = bands[i]
      if (!b) return null

      // A band with no gain of its own rides the curve OF ITS OWN COMPONENT --
      // a side-only highpass sits on the side's curve, not on a sum of both
      const dom = this.doms[i]
      const db  = b.eq ? b.gain
        : this.sumDb(bands, b.freq, dom == 'b' ? 'b' : 'a')

      return {i, x: this.freqToX(b.freq, w), y: this.dbToY(db, h),
        gain: !!b.eq}
    },


    // --- gestures ---------------------------------------------------------

    // Which band's dot is under the pointer, or -1.  Against where they were
    // last DRAWN rather than against a fresh set: this runs on every pointer
    // move, and a coefficient set per band per move to answer it is too many.
    hit(e) {
      if (!this.$refs.canvas || !this.dotPos.length) return -1

      const at = this.at(e)
      let best = -1, near = GRAB * GRAB

      for (const d of this.dotPos) {
        const dx = d.x - at.x
        const dy = d.y - at.y
        const r  = dx * dx + dy * dy
        if (r < near) {near = r; best = d.i}
      }

      return best
    },


    dotOf(i) {return this.dotPos.find(d => d.i == i)},


    onPointerDown(e) {
      if (!isPrimary(e)) return

      const i = this.hit(e)

      // Nothing under the pointer: the press belongs to the grid, which selects
      // the component and opens its panel
      if (i < 0) return

      e.preventDefault()
      e.stopPropagation()
      this.$el.setPointerCapture(e.pointerId)

      const dot = this.dotOf(i)

      // A dot double-clicked puts its gain back, as a knob does
      const now = Date.now()
      const dbl = now - this.lastClick < 400
      this.lastClick = now

      if (dbl && dot.gain) {
        this.hold(`gain${i}`)
        this.send(`gain${i}`, 0)
        this.draw()
        return this.commit()
      }

      this.drag = {i, gain: dot.gain, shift: dot.shift}
      this.hold(`freq${i}`)
      if (dot.gain) this.hold(`gain${i}`)
      this.onPointerMove(e)
    },


    onPointerMove(e) {
      const d = this.drag

      if (!d) {
        const i = this.hit(e)
        if (i == this.hover) return
        this.hover = i
        return this.draw()
      }

      const c  = this.$refs.canvas
      const at = this.at(e)

      // The dot is drawn at the SHIFTED frequency, so what the port is set to
      // is where the pointer is with the shift taken back off
      this.send(`freq${d.i}`, this.xToFreq(at.x, c.clientWidth) / d.shift)
      if (d.gain) this.send(`gain${d.i}`, this.yToDb(at.y, c.clientHeight))

      this.draw()
    },


    onPointerUp() {
      if (!this.drag) return
      this.drag = null
      this.commit()
    },


    onLeave() {
      if (this.drag || this.hover < 0) return
      this.hover = -1
      this.draw()
    },


    // Res, on the band under the pointer.  Multiplicative, because res is a log
    // port -- a notch is the same fraction of the travel wherever it is taken.
    //
    // ALT-wheel, which is what adjusts the value under the pointer everywhere
    // (see docs/Mouse_Input.md).  It was a bare wheel, so rolling over the
    // graph on the way past changed the EQ; the bare wheel is the surface's
    // now and scrolls the graph like any other.
    onWheel(e) {
      if (wheelAct(e) != 'value') return

      const i = this.hit(e)
      if (i < 0) return

      e.preventDefault()
      e.stopPropagation()

      const port = `res${i}`
      this.hold(port)
      this.send(port, this.leaf.inputs[port].value *
        Math.pow(2, -wheelPx(e) / NOTCH / (fine(e) ? 8 : 2)))
      this.draw()
      this.settle()
    },


    // --- drawing ----------------------------------------------------------

    // x -> the bins that pixel covers.  One pixel is less than a bin at the
    // bottom of the range and dozens at the top, so it is a range and not an
    // index.
    binMap(w) {
      if (this.bins?.length == w + 1) return this.bins

      const map = []

      for (let x = 0; x <= w; x++) {
        const f0 = this.xToFreq(x, w)
        const f1 = this.xToFreq(x + 1, w)
        const b0 = Math.floor(f0 * FSIZE / RATE)
        map.push([Math.min(b0, BINS - 1),
          Math.min(Math.max(b0, Math.ceil(f1 * FSIZE / RATE) - 1), BINS - 1)])
      }

      return this.bins = map
    },


    // One spectrum, from `off` in the message.  Filled down to the floor: it is
    // a backdrop, and an outline alone reads as another curve to trust.
    spectrum(ctx, off, w, h, fill, line) {
      const map = this.binMap(w)
      const spec = this.spec

      ctx.beginPath()
      ctx.moveTo(0, h)

      for (let x = 0; x <= w; x++) {
        const [b0, b1] = map[x]
        let sum = 0

        for (let b = b0; b <= b1; b++) sum += spec[off + b]

        const db = sum / (b1 - b0 + 1)
        const y  = (SPEC_TOP - db) / (SPEC_TOP - SPEC_BOT) * h
        ctx.lineTo(x, Math.max(-2, Math.min(h + 2, y)))
      }

      ctx.lineTo(w, h)
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.fill()

      if (!line) return
      ctx.strokeStyle = line
      ctx.lineWidth   = 1
      ctx.stroke()
    },


    // One voice's summed response.  The sounding one is filled, as the filter's
    // response is; the rest are the plain trace the mixin draws.
    curve(ctx, p, w, h, live) {
      const bands = this.bandsOf(p)
      const at = comp => x => Math.max(-2, Math.min(h + 2,
        this.dbToY(this.sumDb(bands, this.xToFreq(x, w), comp), h)))
      const y = at('a')

      if (live) {
        // A band each, in its own color, so an overlap can be read apart
        for (let i = 0; i < bands.length; i++) {
          const b = bands[i]
          if (!b) continue

          ctx.strokeStyle = bandColor(i, bands.length,
            this.hover == i ? 0.9 : 0.45)
          ctx.lineWidth   = 1
          ctx.beginPath()

          for (let x = 0; x <= w; x += 2) {
            const at = this.dbToY(bandDb(b, this.xToFreq(x, w)), h)
            const cy = Math.max(-2, Math.min(h + 2, at))
            if (x) ctx.lineTo(x, cy)
            else ctx.moveTo(x, cy)
          }

          ctx.stroke()
        }

        ctx.beginPath()
        ctx.moveTo(0, this.dbToY(0, h))
        for (let x = 0; x <= w; x++) ctx.lineTo(x, y(x))
        ctx.lineTo(w, this.dbToY(0, h))
        ctx.closePath()
        ctx.fillStyle = voiceColor(p.vo, 0.15)
        ctx.fill()
      }

      this.pen(ctx, p.vo, live)
      this.trace(ctx, w, y, live)

      // The other component, dashed, and only once there is one: with every
      // band on the pair the two curves are identical, so drawing the second
      // would be a dashed line laid exactly over a solid one -- which reads as
      // a rendering fault rather than as agreement.  The GAP between them is
      // the width this EQ is applying.
      if (this.split) {
        ctx.setLineDash([4, 3])
        this.pen(ctx, p.vo, live)
        this.trace(ctx, w, at('b'), live)
        ctx.setLineDash([])
      }
    },


    // The current voice's dots, and where they went: `hit` reads that back
    // rather than working the positions out a second time
    dots(ctx, p, w, h) {
      const bands = this.bandsOf(p)
      const pos   = []

      for (let i = 0; i < bands.length; i++) {
        const d = this.dotAt(bands, i, w, h)
        if (!d) continue

        d.shift = p.shift
        d.y = Math.max(DOT, Math.min(h - DOT, d.y))
        pos.push(d)

        const on = this.hover == i || this.drag?.i == i
        const r  = on ? DOT + 1.5 : DOT

        ctx.beginPath()
        ctx.arc(d.x, d.y, r, 0, 2 * Math.PI)
        ctx.fillStyle = bandColor(i, bands.length, d.gain ? 0.95 : 0.35)
        ctx.fill()
        ctx.strokeStyle = '#0008'
        ctx.lineWidth   = 1
        ctx.stroke()
      }

      this.dotPos = pos
    },


    draw() {
      const c = this.$refs.canvas
      if (!c) return

      const {ctx, w, h} = fitCanvas(c)
      if (!w || !h) return
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#161616'
      ctx.fillRect(0, 0, w, h)

      // Behind everything: what went in, and what came out.  In that order, so
      // the one the EQ is responsible for reads on top.
      if (this.spec?.length == BINS * 2 && this.showSpec) {
        this.spectrum(ctx, 0, w, h, '#ffffff10')
        this.spectrum(ctx, BINS, w, h, '#4ade8020', '#4ade8060')
      }

      this.grid(ctx, w, h)
      this.axes(ctx, w, h)

      const curves = this.curves
      for (let i = 0; i < curves.length; i++)
        this.curve(ctx, curves[i], w, h, i == curves.length - 1)

      const cur = curves[curves.length - 1]
      if (cur) this.dots(ctx, cur, w, h)
      else this.dotPos = []
    },
  },
}
</script>


<template lang="pug">
.eq-view(@pointerdown="onPointerDown", @pointermove="onPointerMove",
  @pointerup="onPointerUp", @pointercancel="onPointerUp",
  @pointerleave="onLeave", @wheel="onWheel")
  canvas(ref="canvas")
</template>


<style lang="stylus">
.eq-view
  display flex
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
</style>
