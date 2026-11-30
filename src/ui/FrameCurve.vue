<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import Canvas, {rescaling}      from './Canvas.js'
import curveAxes   from './curveAxes.js'
import elBox       from './elBox.js'
import framePos    from './framePos.js'
import frameMedia  from './frameMedia.js'
import viewTools   from './panelTools.js'
import {soloColor, elHue} from './voiceColor.js'
import {elValue} from '../components/uiElement.js'
import {frameOf, renderFrame, KIND_LABEL} from '../engine/frameDoc.js'
import {LUT}       from '../algo/Chebyshev.js'

const PTS = 256      // points drawn; the table behind it holds LUT of them


// ONE frame of a document, on its own.
//
// The frame being edited is not necessarily one the signal is reading -- in
// `series` every frame is read and the combined curve looks like none of them,
// and in `scan` the index may be nowhere near it.  So the bars alone are not
// enough to see what a frame IS, and this is the picture of it.
//
// The same axes as the combined signal (see curveAxes.js), so the two can be
// held against each other: that comparison is the whole reason both are on
// screen at once.
//
// Read from `config.data` rather than from the engine.  A frame's description is
// in the document and rendering it is 32 multiply-adds a point, so asking the DSP
// for a curve it is not necessarily even reading would be a message for nothing.
//
// `elBox` for the OBSERVER and not for `roomy`: this is one of the few views the
// mixin's header allows one -- its data arrives only when the frame is edited, so
// a box that changed has no draw coming to correct it.
export default {
  name:   'FrameCurve',
  mixins: [curveAxes, elBox, framePos, rescaling(), frameMedia, viewTools],
  // Open and Save first on the bar above, as the drawn view has them (see
  // ui/frameMedia.js)
  toolKey: '00:frame-media',


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  computed: {
    hue()   {return elHue(this.ui)},
    frame() {return frameOf(elValue(this.comp, this.ui))},
    label() {return KIND_LABEL[this.frame.kind] ?? this.frame.kind},


    which() {return this.framePos.i + 1},

    tools() {return this.fileTools},

    lut() {
      return renderFrame(this.frame, this.framePos.m, undefined, this.framePos.i)
    },
  },


  watch: {
    lut() {this.draw()},
    // ...and the labels, which say 0..1 or -1..1 as the component reads it
    unipolar() {this.draw()},
  },


  mounted() {this.draw()},


  methods: {
    draw() {
      if (!this.$refs.canvas) return

      const canvas = new Canvas(this.$refs.canvas)
      const ctx    = canvas.ctx
      const lut    = this.lut
      this.w = canvas.w
      this.h = canvas.h

      let peak = 1
      for (let i = 0; i < lut.length; i++) {
        const a = Math.abs(lut[i])
        if (peak < a) peak = a
      }
      this.top = this.topFor(peak)

      canvas.clear()
      this.axes(ctx)

      ctx.strokeStyle = soloColor(this.hue)
      ctx.lineWidth   = 1.5
      this.plot(ctx, PTS, i => {
        const j = Math.round(i * (LUT - 1) / (PTS - 1))
        return {x: j / (LUT - 1) * 2 - 1, y: lut[j]}
      })

      // Which frame this is, and how it was authored.  Both matter here: the
      // bars beside it show a projection where the frame is an expression, and
      // that is worth saying rather than leaving to be inferred.
      ctx.font      = '10px sans-serif'
      ctx.fillStyle = '#7a8a95'
      ctx.fillText(`frame ${this.which} / ${this.framePos.n} — ${this.label}`,
        this.rect().x + 4, this.rect().y + 12)
    },
  },
}
</script>


<template lang="pug">
.frame-curve.el-stack
  canvas(ref="canvas")
  teleport(to="body")
    MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
      :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
      @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.frame-curve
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
