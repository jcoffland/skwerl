<script>
import {butterQ}    from '../algo/SVF.js'
import liveInputs   from './liveInputs.js'
import {voiceColor} from './voiceColor.js'

const FMIN = 20
const FMAX = 20000
const DBTOP = 18
const DBBOT = -42
const RATE  = 48000                       // display rate for EQ biquad eval

const TYPES = {
  lp6: ['lp', 1], lp12: ['lp', 2], lp18: ['lp', 3], lp24: ['lp', 4],
  hp6: ['hp', 1], hp12: ['hp', 2], hp18: ['hp', 3], hp24: ['hp', 4],
  bp: ['bp', 2], notch: ['notch', 2], ls: ['ls', 2], hs: ['hs', 2],
  bell: ['bell', 2],
}

const EQ = new Set(['ls', 'hs', 'bell'])   // the modes that run as a biquad


// Live magnitude-response plot for FilterSVF.  lp/hp/bp/notch use the analog
// prototype (matches the TPT filter); shelf/bell evaluate the exact RBJ biquad.
//
// One curve per sounding voice, colored the way the Scope colors its traces:
// the newest note bright and filled, every other one a faint line behind it.
// Modulate the cutoff per note and that is what the plot shows.
export default {
  name:       'FilterView',
  mixins:     [liveInputs],
  liveInputs: ['freq', 'res', 'gain'],   // plot what the DSP used, not the knob


  props: {
    compID: {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  watch: {
    'comp.inputs': {handler() {this.redraw()}, deep: true},
    liveVals:      {handler() {this.redraw()}, deep: true},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.redraw())
    this.ro.observe(this.$refs.canvas)
    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()
    cancelAnimationFrame(this.raf)
  },


  computed: {
    typ()  {return this.comp.inputs.type?.value ?? 'lp12'},   // enum: set value
    base() {return (TYPES[this.typ] ?? TYPES.lp12)[0]},
    order(){return (TYPES[this.typ] ?? TYPES.lp12)[1]},
    Qs()   {return butterQ(this.order)},


    // What to draw, one entry per sounding voice and the current one LAST, so
    // it lands on top.  Voices that land on the same curve are drawn once: a
    // unison stack or an unmodulated poly patch is one line rather than
    // sixteen stacked, and the per-pixel evaluation below stays cheap.
    curves() {
      const vos = this.liveVoices('freq')
      if (!vos.length) return [this.params(0)]  // nothing sounding: the knobs

      const seen = new Map
      for (const vo of vos) {
        const p   = this.params(vo)
        const key = `${p.freq.toFixed(2)}:${p.res.toFixed(4)}:` +
          p.gain.toFixed(3)

        seen.delete(key)          // a duplicate takes the later voice's place
        seen.set(key, p)
      }

      return [...seen.values()]
    },
  },


  methods: {
    // One voice's parameters, and the curve they make
    params(vo) {
      const freq = this.liveAt('freq', vo, 1000)
      const res  = Math.max(0.05, this.liveAt('res', vo, 1))
      const gain = this.liveAt('gain', vo, 0)

      return {vo, freq, res, gain,
        eq: EQ.has(this.base) ? this.eqCoeffs(freq, res, gain) : null}
    },


    // RBJ biquad coefficients for the shelf/bell modes (matches SVF.processEQ)
    eqCoeffs(freq, res, gain) {
      const w  = 2 * Math.PI * Math.min(freq, RATE * 0.49) / RATE
      const cw = Math.cos(w)
      const sw = Math.sin(w)
      const A  = Math.pow(10, gain / 40)

      if (this.base == 'bell') {
        const al = sw / (2 * res)
        return {b0: 1 + al * A, b1: -2 * cw, b2: 1 - al * A,
          a0: 1 + al / A, a1: -2 * cw, a2: 1 - al / A}
      }

      const sq = Math.sqrt(A)
      const al = (sw / 2) *
        Math.sqrt(Math.max(0, (A + 1 / A) * (1 / res - 1) + 2))

      if (this.base == 'ls') return {
        b0: A * ((A + 1) - (A - 1) * cw + 2 * sq * al),
        b1: 2 * A * ((A - 1) - (A + 1) * cw),
        b2: A * ((A + 1) - (A - 1) * cw - 2 * sq * al),
        a0: (A + 1) + (A - 1) * cw + 2 * sq * al,
        a1: -2 * ((A - 1) + (A + 1) * cw),
        a2: (A + 1) + (A - 1) * cw - 2 * sq * al}

      return {
        b0: A * ((A + 1) + (A - 1) * cw + 2 * sq * al),
        b1: -2 * A * ((A - 1) + (A + 1) * cw),
        b2: A * ((A + 1) + (A - 1) * cw - 2 * sq * al),
        a0: (A + 1) - (A - 1) * cw + 2 * sq * al,
        a1: 2 * ((A - 1) - (A + 1) * cw),
        a2: (A + 1) - (A - 1) * cw - 2 * sq * al}
    },


    // Analog 2-pole section magnitude, r = f/fc
    sect(base, r, Q) {
      const rr = r * r
      const d  = Math.sqrt((1 - rr) * (1 - rr) + (r / Q) * (r / Q))
      if (base == 'lp') return 1 / d
      if (base == 'hp') return rr / d
      if (base == 'bp') return (r / Q) / d
      return Math.abs(1 - rr) / d          // notch
    },


    onePole(base, r) {
      const d = Math.sqrt(1 + r * r)
      return base == 'hp' ? r / d : 1 / d
    },


    eqMag(f, c) {
      const w  = 2 * Math.PI * f / RATE
      const nr = c.b0 + c.b1 * Math.cos(w) + c.b2 * Math.cos(2 * w)
      const ni = -(c.b1 * Math.sin(w) + c.b2 * Math.sin(2 * w))
      const dr = c.a0 + c.a1 * Math.cos(w) + c.a2 * Math.cos(2 * w)
      const di = -(c.a1 * Math.sin(w) + c.a2 * Math.sin(2 * w))
      return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
    },


    mag(f, p) {
      const base = this.base
      if (p.eq) return this.eqMag(f, p.eq)

      const r = f / p.freq
      if (base == 'bp' || base == 'notch') return this.sect(base, r, p.res)

      let m = 1
      const Qs = this.Qs
      for (let i = 0; i < Qs.length; i++)
        m *= this.sect(base, r, i == Qs.length - 1 ? Qs[i] * p.res : Qs[i])
      if (this.order & 1) m *= this.onePole(base, r)
      return m
    },


    xToFreq(x, w) {return FMIN * Math.pow(FMAX / FMIN, x / w)},
    freqToX(f, w) {return Math.log(f / FMIN) / Math.log(FMAX / FMIN) * w},
    dbToY(db, h)  {return (DBTOP - db) / (DBTOP - DBBOT) * h},


    // Three ports publish independently, so a redraw per message was up to
    // three full passes over the curves for one frame's worth of news
    redraw() {
      if (this.raf) return
      this.raf = requestAnimationFrame(() => {this.raf = 0; this.draw()})
    },


    // One voice's response.  The sounding one is filled and marks its cutoff;
    // the rest are a thin line at a coarser step -- enough to read where a note
    // sits, and not enough to cost anything with sixteen of them.
    curve(ctx, p, w, h, live) {
      const step = live ? 1 : 2
      const y = x => {
        const m  = this.mag(this.xToFreq(x, w), p)
        const db = 20 * Math.log10(Math.max(1e-6, m))
        return Math.max(-2, Math.min(h + 2, this.dbToY(db, h)))
      }

      if (live && (this.base != 'bell' || p.gain)) {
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

      ctx.beginPath()
      for (let x = 0; x <= w; x += step) {
        if (x) ctx.lineTo(x, y(x))
        else ctx.moveTo(x, y(x))
      }
      ctx.lineTo(w, y(w))
      ctx.strokeStyle = voiceColor(p.vo, live ? 1 : 0.45)
      ctx.lineWidth   = live ? 1.5 : 1
      ctx.lineJoin    = 'round'
      ctx.stroke()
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

      // Grid: dB lines + decade freq lines
      ctx.strokeStyle = '#2a2a2a'
      ctx.fillStyle   = '#666'
      ctx.font        = '9px sans-serif'
      ctx.lineWidth   = 1
      ctx.beginPath()
      for (let db = DBTOP; db >= DBBOT; db -= 12) {
        const y = this.dbToY(db, h)
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
      }
      for (const f of [100, 1000, 10000]) {
        const x = this.freqToX(f, w)
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }
      ctx.stroke()

      // 0 dB line
      ctx.strokeStyle = '#556'
      ctx.beginPath()
      ctx.moveTo(0, this.dbToY(0, h))
      ctx.lineTo(w, this.dbToY(0, h))
      ctx.stroke()

      const curves = this.curves
      for (let i = 0; i < curves.length; i++)
        this.curve(ctx, curves[i], w, h, i == curves.length - 1)
    },
  },
}
</script>


<template lang="pug">
.filter-view
  canvas(ref="canvas")
</template>


<style lang="stylus">
.filter-view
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
