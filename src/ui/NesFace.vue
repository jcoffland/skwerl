<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import FaceFrame from './FaceFrame.vue'
import elBox     from './elBox.js'
import stateSub  from './stateSub.js'
import nesBank   from './nesBank.js'
import {fitCanvas} from './Canvas.js'
import {paintPreset} from './nesView.js'
import {SEQS, MAX_LAYERS} from '../algo/nesInst.js'
import {elValue, elDataPath} from '../components/uiElement.js'


// The `nes` face element: an NES Instrument preset at a glance -- a row for
// each sequence each layer that is on has, with the step it is playing lit,
// and a DMC layer's sample on show (see nesView.paintPreset).  In the frame
// every file-playing face has: the banks and the folder over it, the
// preset's name under it (see ui/FaceFrame.vue).  Edited in the panel.
export default {
  name:       'NesFace',
  components: {FaceFrame},
  mixins:     [elBox, stateSub, nesBank],


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  // The bank playing (-1 where nothing is wired to `bank`) and the step the
  // last voice played of each sequence of each layer (see
  // NESInstrument.update)
  data() {
    return {playing: -1, steps: new Array(MAX_LAYERS * SEQS.length).fill(-1)}
  },


  computed: {
    bag() {return elValue(this.comp, this.ui)},
    at()  {return elDataPath(this.comp, this.ui)},

    drawn() {return this.banks[this.playing] ? this.playing : this.onShow},
    inst()  {return this.banks[this.drawn]},
  },


  watch: {
    inst: {handler() {this.draw()}, deep: true},
  },


  methods: {
    onMessage(msg) {
      const d = msg.data
      this.playing = d[0]
      this.steps   = Array.from(d.subarray(1))
      this.draw()
    },


    draw() {
      const el = this.$refs.canvas
      if (!el) return

      const {ctx, w, h} = fitCanvas(el)
      paintPreset(ctx, this.inst, w, h, this.steps)
    },
  },
}
</script>


<template lang="pug">
.nes-face.el-stack
  FaceFrame(:count="banks.length", :shown="onShow", :playing="playing",
    :name="inst?.name ?? ''", @bank="setBank",
    :browse="compID ? 'Open an NES instrument' : ''",
    @open="browsing = 'open'")
    canvas(ref="canvas")

  teleport(to="body")
    MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
      :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
      @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.nes-face
  position relative
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%

  canvas
    display block
    width 100%
    height 100%
</style>
