<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling} from './Canvas.js'
import stateSub from './stateSub.js'
import {borrowFall, returnFall} from './fallCache.js'


// Rows of waterfall kept, whatever the view showing it is: it lives in a buffer
// of its own, sized in bars and rows, so a resize -- or a second view of the
// same component, or the same view reopened -- re-blits the history instead of
// starting again from black (see fallCache.js).
const HIST = 256


export default {
  name:      'SpectrumAnalyzer',
  mixins:    [stateSub, rescaling()],
  panel:     true,
  panelIcon: 'fa-signal',


  props: {
    // Which component's analyzer this is, so its waterfall is found again when
    // the view is closed and opened (see fallCache.js)
    compID:  {type: String, default: ''},
    config:  {type: Object, required: true},
    bars:    {type: Number, default: 512},
    minFreq: {type: Number, default: 20},
    maxFreq: {type: Number, default: 20000},
    fftSize: {type: Number, default: 4096},
    fftMin:  {type: Number, default: -100},
    fftMax:  {type: Number, default: 0},
    rate:    {type: Number, default: 48000},
  },


  // Not reactive: the canvases are drawn imperatively.  `fft` is empty until the
  // first message, which reads as the floor rather than as an error.
  //
  // Everything a draw reads, before anything can ask for one.  `stateSub`
  // subscribes in `mounted`, and the engine replays the last message to a late
  // listener at once (see AudioEngine.addMsgListener) -- so a `mounted` that
  // built these would be handed a draw before it had.  Neither needs the DOM:
  // the waterfall's buffer is an offscreen canvas.
  created() {
    this.fft  = []
    this.fall = borrowFall(this.compID,
      buf => buf.width == this.bars, () => this.newFall())

    // Pre-calculate log-bin mapping
    this.binMap = Array.from({length: this.bars}, (_, i) => {
      const freqR  = this.maxFreq / this.minFreq
      const fStart = this.minFreq * Math.pow(freqR, i / this.bars)
      const fEnd   = this.minFreq * Math.pow(freqR, (i + 1) / this.bars)

      return {
        start: Math.floor((fStart * this.fftSize) / this.rate),
        end:   Math.ceil ((fEnd   * this.fftSize) / this.rate)
      }
    })
  },


  mounted() {
    // If the subscription turned up nothing -- the transport has never run --
    // an empty spectrum is drawn anyway, so there is something to look at.
    // Every bin reads as the floor, which is what an idle analyzer IS (see
    // computeIntensities, where an empty bin takes the floor).
    //
    // Only if nothing arrived: the replayed message already drew, and drawing a
    // second time would advance the waterfall by a row nothing sent.
    if (!this.fft.length) this.draw()
  },


  unmounted() {returnFall(this.compID, this.fall)},


  methods: {
    onMessage(msg) {
      this.fft = msg.data
      this.draw()
    },


    computeIntensities() {
      const min = this.fftMin
      const max = this.fftMax

      return this.binMap.map((range, i) => {
        let mag   = 0
        let count = 0

        for (let b = range.start; b <= range.end; b++)
          if (this.fft[b] !== undefined) {
            mag += this.fft[b]
            count++
          }

        const finalMag = count ? mag / count : (this.fft[range.start] || min)
        return Math.max(0, (finalMag - min) / (max - min))
      })
    },


    drawSpec(intensities) {
      const canvas = new Canvas(this.$refs.spec)
      const ctx    = canvas.ctx
      const width  = canvas.w
      const height = canvas.h
      const barW   = width / this.bars

      canvas.clear()

      if (!intensities.length) return

      // Static gradient
      const grad   = ctx.createLinearGradient(0, height, 0, 0)
      const colors = ['#833ab4', '#fd1d1d', '#fcb045']
      //const colors = ['#2a7b9b', '#57c785', '#edd353']
      for (let i = 0; i < colors.length; i++)
        grad.addColorStop(i / (colors.length - 1), colors[i])

      // Draw spectrum bar with static gradient
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.moveTo(0, height)

      intensities.forEach((intensity, i) => {
        const x = (i + 0.5) * barW
        const y = (1 - intensity) * height
        ctx.lineTo(x, y)
      })

      ctx.lineTo(width, height)
      ctx.closePath()
      ctx.fill()
    },


    // One bar per pixel and one frame per row, then blitted to whatever the
    // view is now.  The history is the buffer's, not the canvas's, so nothing
    // it is drawn into can lose it -- and the shift is over HIST rows rather
    // than over the panel's, whatever size that has become.
    drawFall(intensities) {
      if (!intensities.length) return

      const buf = this.fall
      const bx  = buf.getContext('2d')

      bx.drawImage(buf, 0, 0, buf.width, HIST - 1, 0, 1, buf.width, HIST - 1)

      intensities.forEach((intensity, i) => {
        const hue     = (1 - intensity) * 200 // 200 (Blue) to 0 (Red)
        bx.fillStyle = `hsla(${hue}, 100%, ${intensity * 60}%, 1)`
        bx.fillRect(i, 0, 1, 1)
      })

      const canvas = new Canvas(this.$refs.fall)
      if (!canvas.w || !canvas.h) return

      // Columns are what they are: smoothing a bar across a wide panel blurs
      // the one thing the waterfall is showing
      canvas.ctx.imageSmoothingEnabled = false
      canvas.ctx.drawImage(buf, 0, 0, buf.width, HIST, 0, 0, canvas.w, canvas.h)
    },


    // The buffer the waterfall accumulates in, sized in bars and rows rather
    // than in pixels of whatever is showing it -- so a resize re-blits the
    // history instead of throwing it away, and so does a reopened view, which
    // gets the same buffer back (see fallCache.js).
    newFall() {
      const buf  = document.createElement('canvas')
      buf.width  = this.bars
      buf.height = HIST

      const ctx     = buf.getContext('2d')
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, buf.width, buf.height)

      return buf
    },


    draw() {
      // Nothing to draw into: the view is on its way out, or has not been laid
      // out yet.  A message arriving in that window used to throw out of the
      // engine's queue and take every other listener's update with it.
      if (!this.$refs.spec || !this.$refs.fall) return

      const intensities = this.computeIntensities()
      this.drawSpec(intensities)
      this.drawFall(intensities)
    }
  }
}
</script>


<template lang="pug">
.spectrum-analyzer
  canvas(ref="spec")
  canvas(ref="fall")
</template>


<style lang="stylus">
.spectrum-analyzer
  flex-direction column
</style>
