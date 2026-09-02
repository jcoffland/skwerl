<script>
import MsgType     from '../engine/MsgType.js'
import {clamp}     from '../engine/portScale.js'
import {bandParams, bandDb, FMIN, FMAX} from '../algo/svfMag.js'
import {BANDS, bandColor}   from '../algo/eqBands.js'
import eqApply     from './eqApply.js'
import voiceDraw   from './voiceDraw.js'
import {voiceColor} from './voiceColor.js'
import {wheelAct, wheelPx, fine, isPrimary} from './pointer.js'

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

// Where the grid rules, and so what the axes label -- one list each, because a
// label that is not on a line is a label pointing at nothing
const DB_LINES = [-24, -18, -12, -6, 6, 12, 18, 24]
const F_LINES  = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000]

// Under this the graph is grid alone: on a face two cells high the labels would
// be most of the picture
const AXIS_MIN = {w: 180, h: 90}

const DOT   = 4           // radius drawn
const GRAB  = 11          // ...and the radius that takes a press
const NOTCH = 100         // one wheel notch, in px

// Which port is asked which voices are sounding.  Any of them answers the same
// -- they all belong to one component -- but it has to be one that is actually
// subscribed, so this one always is (see livePorts).
const VOICE_SRC = 'freq0'


// How long after the last wheel notch a gesture commits
const SETTLE = 350


// The EQ's curve: the spectra going in and coming out, the eight bands over
// them, and a dot per band to drag them by.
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
  mixins:     [voiceDraw, eqApply],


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
    // Only the bands something is actually driving are worth a live
    // subscription: an EQ nobody is modulating is one curve off the knobs, and
    // 24 per-voice publishes at 30Hz to say so.
    //
    // VOICE_SRC is the exception, and is subscribed whatever is driving it,
    // because it is the port `curves` asks which voices are sounding.  An
    // unsubscribed port publishes nothing, and nothing reads as NO voices --
    // which drew a single curve off the knobs however many notes were playing,
    // and left every one of them out whenever the thing varying per voice was
    // `shift` rather than this band.  One subscription against the 24 saved.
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

      for (let i = 0; i < BANDS; i++)
        out.push(`freq${i}`, `res${i}`, `gain${i}`)

      return out
    },


    types() {
      return Array.from({length: BANDS},
        (_, i) => this.leaf.inputs?.[`type${i}`]?.value ?? 'off')
    },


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


    curves() {return this.voiceDraws(VOICE_SRC, vo => this.params(vo))},
  },


  // Not reactive: the spectra are drawn imperatively, and the gesture in
  // progress owes an edit rather than a render
  created() {
    this.spec = null        // the last message: pre bins then post bins
    this.bins = null        // x -> bin range, rebuilt with the width
    this.dotPos = []        // where the dots were last drawn, for hit testing
    this.drag = null        // a dot being moved
    this.from = null        // ...and what its ports were when it started
    this.settleT  = null
    this.lastClick = 0
    this.hover = -1
  },


  mounted() {
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)
  },


  // Whatever gesture is still settling owes an edit, and this is the last
  // moment it can be made: the value has already reached the worker, so
  // dropping it here would be a change with nothing to undo it by
  beforeUnmount() {this.commit()},


  unmounted() {
    clearTimeout(this.settleT)
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)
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
    // on what this returns, and stringifying eight coefficient sets per voice
    // per frame is not what that is for.
    params(vo) {
      const shift = Math.pow(2, this.liveAt('shift', vo, 0) / 12)
      const v     = []

      for (let i = 0; i < BANDS; i++)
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

      for (let i = 0; i < BANDS; i++)
        out.push(this.types[i] == 'off' ? null
          : bandParams(this.types[i], p.v[i * 3], p.v[i * 3 + 1],
            p.v[i * 3 + 2]))

      return out
    },


    sumDb(bands, f) {
      let db = 0
      for (const b of bands) if (b) db += bandDb(b, f)
      return db
    },


    // --- axes -------------------------------------------------------------
    xToFreq(x, w) {return FMIN * Math.pow(FMAX / FMIN, x / w)},
    freqToX(f, w) {return Math.log(f / FMIN) / Math.log(FMAX / FMIN) * w},
    dbToY(db, h)  {return (DBTOP - db) / (DBTOP - DBBOT) * h},
    yToDb(y, h)   {return DBTOP - y / h * (DBTOP - DBBOT)},


    // Where band i's dot sits.  A band with a gain is drawn at the gain, which
    // is what the drag sets; one without has nothing to drag vertically, so it
    // rides the curve at its cutoff instead.
    dotAt(bands, i, w, h) {
      const b = bands[i]
      if (!b) return null

      const db = b.eq ? b.gain : this.sumDb(bands, b.freq)

      return {i, x: this.freqToX(b.freq, w), y: this.dbToY(db, h),
        gain: !!b.eq}
    },


    // --- gestures ---------------------------------------------------------
    at(e) {
      const c   = this.$refs.canvas
      const box = c.getBoundingClientRect()

      return {x: (e.clientX - box.left) / box.width * c.width,
        y: (e.clientY - box.top) / box.height * c.height}
    },


    // Which band's dot is under the pointer, or -1.  Against where they were
    // last DRAWN rather than against a fresh set: this runs on every pointer
    // move, and eight coefficient sets per move to answer it is eight too many.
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


    // Live to the worker and into the port's own value, so the curve and the
    // column of numbers both move with the gesture instead of waiting for the
    // 30Hz echo.  The value goes with them: it is what an undo puts back.
    send(port, val) {
      const cfg = this.leaf.inputs[port]
      if (!cfg) return

      val = clamp(cfg, val)
      this.$root.engine.sendMsg(MsgType.VALUE, cfg._index, val)
      cfg.value = val
    },


    // What the gesture is going to have to put back, recorded once
    hold(...ports) {
      this.from ??= {}
      for (const port of ports)
        this.from[port] ??= this.leaf.inputs[port]?.value
    },


    // One edit for the whole gesture, however many samples it took: a step per
    // pointermove would fill the undo stack, and a dot's two ports move
    // together, so they land as one entry
    commit() {
      clearTimeout(this.settleT)

      const from = this.from
      this.from  = null
      if (!from) return

      const moved = Object.keys(from).filter(p =>
        from[p] != undefined && from[p] != this.leaf.inputs[p]?.value)
      if (!moved.length) return

      this.$root.command('begin-block', 'EQ band')

      for (const port of moved)
        this.setSib(port, this.leaf.inputs[port].value, from[port])

      this.$root.command('end-block')
    },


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
      this.send(`freq${d.i}`, this.xToFreq(at.x, c.width) / d.shift)
      if (d.gain) this.send(`gain${d.i}`, this.yToDb(at.y, c.height))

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

      clearTimeout(this.settleT)
      this.settleT = setTimeout(() => this.commit(), SETTLE)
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


    grid(ctx, w, h) {
      ctx.strokeStyle = '#2a2a2a'
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (const db of DB_LINES) {
        const y = this.dbToY(db, h)
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
      }

      for (const f of F_LINES) {
        const x = this.freqToX(f, w)
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }

      ctx.stroke()

      ctx.strokeStyle = '#556'
      ctx.beginPath()
      ctx.moveTo(0, this.dbToY(0, h))
      ctx.lineTo(w, this.dbToY(0, h))
      ctx.stroke()
    },


    // The axes, in the margins the grid leaves.  Only worth it once there is
    // room: on a face two cells high these would be most of the picture, so
    // below AXIS_MIN the graph is grid alone (`elBox` is not needed for that --
    // the canvas is measured on every draw).
    //
    // The two axes meet in the bottom-left corner, so one of them has to give
    // way: the dB column is drawn in full and any frequency whose label would
    // reach into it is dropped.  Testing the label's own extent rather than a
    // fixed count, so it holds at any width -- as the labels crowd, the ones
    // that survive are the ones that fit.
    axes(ctx, w, h) {
      if (w < AXIS_MIN.w || h < AXIS_MIN.h) return

      ctx.font      = '9px sans-serif'
      ctx.fillStyle = '#7a7a7a'

      // dB up the left, each against its own grid line
      ctx.textAlign    = 'left'
      ctx.textBaseline = 'middle'
      let gutter = 0

      for (const db of DB_LINES) {
        const y = this.dbToY(db, h)
        if (y < 7 || h - 7 < y) continue         // clipped by the top or bottom

        const text = db < 0 ? `${db}` : `+${db}`
        ctx.fillText(text, 3, y)
        gutter = Math.max(gutter, 3 + ctx.measureText(text).width + 4)
      }

      // ...and frequency along the bottom, clear of that column
      ctx.textAlign    = 'center'
      ctx.textBaseline = 'bottom'

      for (const f of F_LINES) {
        const text = 1000 <= f ? `${f / 1000}k` : `${f}`
        const half = ctx.measureText(text).width / 2
        const x    = this.freqToX(f, w)

        if (x - half < gutter || w < x + half) continue
        ctx.fillText(text, x, h - 2)
      }
    },


    // One voice's summed response.  The sounding one is filled, as the filter's
    // response is; the rest are the plain trace the mixin draws.
    curve(ctx, p, w, h, live) {
      const bands = this.bandsOf(p)
      const y = x => Math.max(-2, Math.min(h + 2,
        this.dbToY(this.sumDb(bands, this.xToFreq(x, w)), h)))

      if (live) {
        // A band each, in its own color, so an overlap can be read apart
        for (let i = 0; i < BANDS; i++) {
          const b = bands[i]
          if (!b) continue

          ctx.strokeStyle = bandColor(i, this.hover == i ? 0.9 : 0.45)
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
    },


    // The current voice's dots, and where they went: `hit` reads that back
    // rather than working the positions out a second time
    dots(ctx, p, w, h) {
      const bands = this.bandsOf(p)
      const pos   = []

      for (let i = 0; i < BANDS; i++) {
        const d = this.dotAt(bands, i, w, h)
        if (!d) continue

        d.shift = p.shift
        d.y = Math.max(DOT, Math.min(h - DOT, d.y))
        pos.push(d)

        const on = this.hover == i || this.drag?.i == i
        const r  = on ? DOT + 1.5 : DOT

        ctx.beginPath()
        ctx.arc(d.x, d.y, r, 0, 2 * Math.PI)
        ctx.fillStyle = bandColor(i, d.gain ? 0.95 : 0.35)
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

      const w = c.clientWidth, h = c.clientHeight
      if (!w || !h) return
      if (c.width != w || c.height != h) {c.width = w; c.height = h}

      const ctx = c.getContext('2d')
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
