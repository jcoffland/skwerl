<script>
import {butterQ} from '../algo/SVF.js'
import liveInputs from './liveInputs.js'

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


// Live magnitude-response plot for FilterSVF.  lp/hp/bp/notch use the analog
// prototype (matches the TPT filter); shelf/bell evaluate the exact RBJ biquad.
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
    'comp.inputs': {handler() {this.draw()}, deep: true},
    liveVals:      {handler() {this.draw()}, deep: true},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.canvas)
    this.draw()
  },


  unmounted() {this.ro?.disconnect()},


  computed: {
    freq() {return this.live('freq', 1000)},
    res()  {return Math.max(0.05, this.live('res', 1))},
    gain() {return this.live('gain', 0)},
    typ()  {return this.comp.inputs.type?.value ?? 'lp12'},   // enum: set value
    base() {return (TYPES[this.typ] ?? TYPES.lp12)[0]},
    order(){return (TYPES[this.typ] ?? TYPES.lp12)[1]},


    // RBJ biquad coefficients for the shelf/bell modes (matches SVF.processEQ)
    eqCoeffs() {
      const w  = 2 * Math.PI * Math.min(this.freq, RATE * 0.49) / RATE
      const cw = Math.cos(w)
      const sw = Math.sin(w)
      const A  = Math.pow(10, this.gain / 40)

      if (this.base == 'bell') {
        const al = sw / (2 * this.res)
        return {b0: 1 + al * A, b1: -2 * cw, b2: 1 - al * A,
          a0: 1 + al / A, a1: -2 * cw, a2: 1 - al / A}
      }

      const sq = Math.sqrt(A)
      const al = (sw / 2) *
        Math.sqrt(Math.max(0, (A + 1 / A) * (1 / this.res - 1) + 2))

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
  },


  methods: {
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


    eqMag(f) {
      const c  = this.eqCoeffs
      const w  = 2 * Math.PI * f / RATE
      const nr = c.b0 + c.b1 * Math.cos(w) + c.b2 * Math.cos(2 * w)
      const ni = -(c.b1 * Math.sin(w) + c.b2 * Math.sin(2 * w))
      const dr = c.a0 + c.a1 * Math.cos(w) + c.a2 * Math.cos(2 * w)
      const di = -(c.a1 * Math.sin(w) + c.a2 * Math.sin(2 * w))
      return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
    },


    mag(f) {
      const base = this.base
      if (base == 'ls' || base == 'hs' || base == 'bell') return this.eqMag(f)

      const r = f / this.freq
      if (base == 'bp' || base == 'notch') return this.sect(base, r, this.res)

      let m = 1
      const Qs = butterQ(this.order)
      for (let i = 0; i < Qs.length; i++)
        m *= this.sect(base, r, i == Qs.length - 1 ? Qs[i] * this.res : Qs[i])
      if (this.order & 1) m *= this.onePole(base, r)
      return m
    },


    xToFreq(x, w) {return FMIN * Math.pow(FMAX / FMIN, x / w)},
    freqToX(f, w) {return Math.log(f / FMIN) / Math.log(FMAX / FMIN) * w},
    dbToY(db, h)  {return (DBTOP - db) / (DBTOP - DBBOT) * h},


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

      // 0 dB line + cutoff marker
      ctx.strokeStyle = '#556'
      ctx.beginPath()
      ctx.moveTo(0, this.dbToY(0, h))
      ctx.lineTo(w, this.dbToY(0, h))
      ctx.stroke()

      if (this.base != 'bell' || this.gain) {
        ctx.strokeStyle = 'rgba(255,170,0,0.4)'
        const fx = this.freqToX(this.freq, w)
        ctx.beginPath()
        ctx.moveTo(fx, 0)
        ctx.lineTo(fx, h)
        ctx.stroke()
      }

      // Response curve + fill
      const y = x => {
        const db = 20 * Math.log10(Math.max(1e-6, this.mag(this.xToFreq(x, w))))
        return Math.max(-2, Math.min(h + 2, this.dbToY(db, h)))
      }

      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let x = 0; x <= w; x++) ctx.lineTo(x, y(x))
      ctx.lineTo(w, h)
      ctx.closePath()
      ctx.fillStyle = 'rgba(0,204,255,0.15)'
      ctx.fill()

      ctx.beginPath()
      for (let x = 0; x <= w; x++) {
        if (x) ctx.lineTo(x, y(x))
        else ctx.moveTo(x, y(x))
      }
      ctx.strokeStyle = '#00ccff'
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.stroke()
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
