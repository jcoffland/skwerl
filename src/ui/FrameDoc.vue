<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import drawWaveTable from './WaveTableView.js'
import {rescaling} from './Canvas.js'
import elBox         from './elBox.js'
import liveInputs    from './liveInputs.js'
import {elHue}       from './voiceColor.js'
import {elValue}     from '../components/uiElement.js'
import {docPreview}  from '../engine/frameDoc.js'


// A frame document as a wavetable: every frame drawn as a curve receding up and
// to the right, with the one the signal is reading emphasized in front.
//
// This is the picture that makes the unification visible.  `T_k(cos t) = cos kt`,
// so a transfer curve IS a single-cycle waveform -- and a stack of them read by
// `index` IS a wavetable.  Nothing about the drawing knows which of the two it is
// looking at, which is the point (see docs/Wavetable_Editor.md).
//
// The whole document, so what it answers is "what shapes are in here and how do
// they morph".  What it does NOT answer is what the signal is being put through
// right now -- there is no drive, no bias and no hysteresis in it, because those
// are properties of the reading and not of the shapes.  The combined signal is
// the other half of the element (see XferPlot.vue).
//
// Drawn from `config.data` and not from a state message: the shapes are in the
// document, so there is nothing for the DSP to publish.  What DOES come from the
// engine is where `index` has got to, per voice, after any modulation -- which is
// the one thing the shapes cannot say (see liveInputs).
//
// `elBox` for the OBSERVER and not for `roomy`: this is one of the few views the
// mixin's header allows one -- its data arrives only when the document is edited,
// so a box that changed has no draw coming to correct it.
export default {
  name:       'FrameDoc',
  mixins:     [elBox, liveInputs, rescaling()],
  liveInputs: ['index'],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  computed: {
    // Through the document's own gate, so this draws what the DSP reads
    preview() {return docPreview(elValue(this.comp, this.ui))},


    // What is LOADED, in the corner of the picture -- the same label the face's
    // own view carries, in the same place and the same colour (see
    // ui/Wavetable3D.vue).  A panel is where the document is EDITED, and it
    // said nothing at all about which one: two tables looked identical until
    // one of them sounded.
    //
    // The document's, not the element's: `ui.data` points INTO it at the
    // frames, and the name belongs to what holds them -- the bag, or one of its
    // banks.  'default' for the built-in table, because that is what it is
    // rather than nothing (see audio/Wavetable.js).  None where the face's own
    // frame names it (see ui/XferView.vue).
    label() {
      if (this.ui.label === false) return ''
      const at = (this.ui.data ?? ['frames']).slice(0, -1)
      return elValue(this.comp, {...this.ui, data: at})?.name || 'default'
    },


    // Where each sounding voice is reading, the current one last so it draws in
    // front.  The port's own value stands in when nothing is sounding, which is
    // what makes the mark follow the knob in a stopped patch.
    marks() {
      const vos = this.liveVoices('index')
      const set = this.live('index', 0)

      if (!vos.length) return [{index: set, vo: 0, live: true}]

      return vos.map((vo, i) => ({index: this.liveAt('index', vo, set), vo,
        live: i == vos.length - 1}))
    },
  },


  watch: {
    preview() {this.draw()},
    marks()   {this.draw()},
  },


  mounted() {this.draw()},


  methods: {
    draw() {
      if (this.$refs.canvas)
        drawWaveTable(this.$refs.canvas, this.preview,
          {marks: this.marks, hue: elHue(this.ui)})
    },
  },
}
</script>


<template lang="pug">
.frame-doc.el-stack
  canvas(ref="canvas")
  .wt-label(v-if="label") {{label}}
</template>


<style lang="stylus">
.frame-doc
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  background #000

  //- Over the picture, top left, exactly as the face's own view draws it (see
  //- ui/Wavetable3D.vue -- change the two together)
  .wt-label
    position absolute
    left 4px
    top 2px
    color #7aa
    font-size 10px
    pointer-events none
    max-width 60%
    white-space nowrap
    overflow hidden
    text-overflow ellipsis

  canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
</style>
