<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {bandParams, bandMag}    from '../algo/svfMag.js'
import {coefs, phaseAt, STAGES} from '../algo/Decorrelate.js'
import freqAxes, {F_LINES}      from './freqAxes.js'
import voiceDraw                from './voiceDraw.js'
import {voiceColor}             from './voiceColor.js'
import elBox from './elBox.js'
import {fitCanvas, rescaling} from './Canvas.js'

// The display rate, and svfMag's reasoning for having one: a response is a
// function of f/rate, and a picture drawn at one rate against a filter running
// at another is a display artefact not worth a message from the worker
const RATE = 48000

// The width axis.  The ends sit just outside 0..2 so both of them are lines in
// the picture rather than the edges of it.
const W_TOP = 2.15
const W_BOT = -0.15
const W_LINES = [0, 0.5, 1, 1.5, 2]

// How much of the curve's own height full scatter is drawn as.  A fraction of
// it, not a fixed number of pixels, because with no side there to scatter
// there is nothing for the haze to be about (see draw).
const HAZE = 0.4


// What the three knobs of a Stereo Widener are doing, as one picture.
//
// The vertical axis is WIDTH -- how much of the side survives -- so the shape
// of the curve is the shape of the stereo image across the spectrum:
//
//  - where the curve sits is `width`, 1 being the signal as it arrived
//  - where it leaves the floor is `freq`, and everything left of that is mono
//  - how thick and fuzzy it is is `decorr`
//
// The first two are magnitude and would be enough on their own.  The third is
// not: an all-pass cascade is flat by construction, so there is nothing for a
// magnitude plot to show, and a knob that visibly does nothing reads as
// broken.  What it moves is the phase between the channels, so that is drawn
// as the curve's THICKNESS -- |phase| at each frequency, over the same axis --
// which also puts it in the one place it belongs: a haze that grows with
// frequency, and vanishes wherever the width curve is on the floor and there
// is no side left to decorrelate.
//
// Both halves come from the DSP's own maths -- algo/svfMag.js for the
// highpass, exactly as the filter and the EQ draw theirs, and
// algo/Decorrelate.js for the phase -- so the picture is the filter that runs.
export default {
  name:      'WidthView',
  panel:     true,
  panelIcon: 'fa-arrows-h',
  mixins:     [elBox, voiceDraw, freqAxes, rescaling()],
  liveInputs: ['width', 'decorr', 'freq'],   // what the DSP used, not the knob

  inject: {panelHost: {default: null}},


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {read: null}},


  computed: {
    roomy() {return !!this.panelHost},

    curves() {return this.voiceDraws('width', vo => this.params(vo))},
  },


  methods: {
    // Scalars, so two voices that agree dedup to one curve (see voiceDraws)
    params(vo) {
      return {width: this.liveAt('width', vo, 1),
        decorr: this.liveAt('decorr', vo, 0),
        freq:   this.liveAt('freq', vo, 120)}
    },


    wToY(v, h) {return (W_TOP - v) / (W_TOP - W_BOT) * h},

    yToW(y, h) {return W_TOP - y / h * (W_TOP - W_BOT)},


    // The width axis rather than a dB one, so the mixin's grid and axes are
    // replaced.  The frequency half of both is still shared -- a picture on
    // its own axes is a picture that cannot be compared with anything.
    grid(ctx, w, h) {
      ctx.strokeStyle = '#2a2a2a'
      ctx.lineWidth   = 1
      ctx.beginPath()

      for (const v of W_LINES) {
        const y = this.wToY(v, h)
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
      }

      for (const f of F_LINES) {
        const x = this.freqToX(f, w)
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
      }

      ctx.stroke()

      // Unity, which is the line the curve means something either side of
      ctx.strokeStyle = '#556'
      ctx.beginPath()
      ctx.moveTo(0, this.wToY(1, h))
      ctx.lineTo(w, this.wToY(1, h))
      ctx.stroke()
    },


    // At every size, as the frequency axis this shares is drawn at every size
    // (see ui/freqAxes.js): the labels thin out on their own rather than the
    // graph losing them all at a threshold.
    axes(ctx, w, h) {
      ctx.font      = '9px sans-serif'
      ctx.fillStyle = '#7a7a7a'

      // Whole widths up the left -- the halves are ruled but not labelled,
      // there being nothing to call them that is shorter than the line itself
      ctx.textAlign    = 'left'
      ctx.textBaseline = 'middle'
      let gutter = 0

      for (const v of [0, 1, 2]) {
        const text = v ? `${v}x` : 'mono'
        const y    = this.wToY(v, h)
        if (y < 7 || h - 7 < y) continue      // clipped by the top or bottom

        ctx.fillText(text, 3, y)
        gutter = Math.max(gutter, 3 + ctx.measureText(text).width + 4)
      }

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


    // One voice, evaluated across the width ONCE.  A phase costs twelve atan2
    // pairs and the four passes below each want every pixel of it, so a
    // straight y(x) here would be a hundred thousand of them a frame with a
    // stack of voices sounding.
    //
    // The scatter is normalized by what the cascade can reach at all -- STAGES
    // half-rotations -- so a full-depth haze fills its allowance at the top of
    // the band and tapers off towards the bottom, which is where the phase
    // actually goes.
    shape(p, w) {
      const hp   = bandParams('hp12', Math.max(20, p.freq), 1, 0)
      const ap   = coefs(new Float64Array(STAGES), p.decorr, RATE)
      const wv   = new Float64Array(w + 1)
      const haze = new Float64Array(w + 1)

      for (let x = 0; x <= w; x++) {
        const f = this.xToFreq(x, w)

        wv[x] = p.width * bandMag(hp, f)

        if (0 < p.decorr) {
          const ph = Math.abs(phaseAt(ap, f, RATE)) / (Math.PI * STAGES)
          haze[x]  = wv[x] * HAZE * Math.min(1, ph)
        }
      }

      return {wv, haze}
    },


    curve(ctx, p, w, h, live) {
      const {wv, haze} = this.shape(p, w)

      // The haze, as a band either side of the curve.  Drawn under it, so the
      // curve stays the thing being read.
      if (0 < p.decorr) {
        ctx.beginPath()

        for (let x = 0; x <= w; x++) {
          const y = this.wToY(wv[x] + haze[x], h)
          if (x) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        for (let x = w; 0 <= x; x--)
          ctx.lineTo(x, this.wToY(Math.max(0, wv[x] - haze[x]), h))

        ctx.closePath()
        ctx.fillStyle = voiceColor(p.vo, live ? 0.22 : 0.08)
        ctx.fill()
      }

      // ...and the width itself, filled down to the mono floor for the voice
      // that is sounding
      if (live) {
        ctx.beginPath()
        ctx.moveTo(0, this.wToY(0, h))
        for (let x = 0; x <= w; x++) ctx.lineTo(x, this.wToY(wv[x], h))
        ctx.lineTo(w, this.wToY(0, h))
        ctx.closePath()
        ctx.fillStyle = voiceColor(p.vo, 0.12)
        ctx.fill()

        // Where the side starts coming back, which is what `freq` names
        ctx.strokeStyle = 'rgba(255,170,0,0.4)'
        ctx.lineWidth   = 1
        const fx = this.freqToX(p.freq, w)
        ctx.beginPath()
        ctx.moveTo(fx, 0)
        ctx.lineTo(fx, h)
        ctx.stroke()
      }

      this.pen(ctx, p.vo, live)
      this.trace(ctx, w, x => this.wToY(wv[x | 0], h), live)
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


    onMove(e) {
      if (!this.roomy) return
      const c = this.$refs.canvas

      const at = this.at(e)
      this.read = {f: this.xToFreq(at.x, c.clientWidth),
        w: this.yToW(at.y, c.clientHeight)}
    },
  },
}
</script>


<template lang="pug">
//- The readout is the PANEL's: on a face it would cover the curve it describes
.width-view(@pointermove="onMove", @pointerleave="read = null")
  canvas(ref="canvas")

  .wv-read(v-if="read")
    span {{$fmts.freq.format(read.f)}}
    span {{(read.w * 100).toFixed(0)}}%
</template>


<style lang="stylus">
.width-view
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

  .wv-read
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
