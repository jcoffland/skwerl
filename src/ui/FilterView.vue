<script>
import {bandParams, bandDb, FMIN, FMAX} from '../algo/svfMag.js'
import voiceDraw    from './voiceDraw.js'
import {voiceColor} from './voiceColor.js'

const DBTOP = 18
const DBBOT = -42


// Live magnitude-response plot for FilterSVF.  The maths is in algo/svfMag.js,
// shared with the EQ's curve so a filter drawn on either reads the same.
//
// One curve per sounding voice, colored the way the Scope colors its traces:
// the newest note bright and filled, every other one a faint line behind it.
// Modulate the cutoff per note and that is what the plot shows.
export default {
  name:      'FilterView',
  panel:     true,
  panelIcon: 'fa-filter',
  mixins:     [voiceDraw],
  liveInputs: ['freq', 'res', 'gain'],   // plot what the DSP used, not the knob


  props: {
    compID: {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  computed: {
    typ()  {return this.comp.inputs.type?.value ?? 'lp12'},   // enum: set value


    curves() {return this.voiceDraws('freq', vo => this.params(vo))},
  },


  methods: {
    // One voice's parameters, and the coefficients they make
    params(vo) {
      return bandParams(this.typ, this.liveAt('freq', vo, 1000),
        Math.max(0.05, this.liveAt('res', vo, 1)), this.liveAt('gain', vo, 0))
    },


    xToFreq(x, w) {return FMIN * Math.pow(FMAX / FMIN, x / w)},
    freqToX(f, w) {return Math.log(f / FMIN) / Math.log(FMAX / FMIN) * w},
    dbToY(db, h)  {return (DBTOP - db) / (DBTOP - DBBOT) * h},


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
