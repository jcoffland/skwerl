<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {cycle, binsOf, MAX_HARM} from '../algo/Harmonics.js'
import HarmonicsEditor from './HarmonicsEditor.vue'
import elBox           from './elBox.js'
import editHost        from './editHost.js'
import {fitCanvas, rescaling} from './Canvas.js'
import {elValue, elDataPath} from '../components/uiElement.js'


// The `harmonics` face element: the cycle the bins add up to with the amplitude
// row under it in a grid cell, the full editor wherever there is room for one
// (see elBox.js).  Editor `change` events become undoable `edit` commands and
// `preview` events drive live worker audio during a drag -- the same split
// Curve uses.
//
// The element says where its bins live (see uiElement.elValue), so this draws a
// Harmonics component's own bag and a compound face's published one without
// knowing which it has.
export default {
  name:       'Harmonics',
  panel:      true,
  panelIcon:  'fa-bar-chart',
  components: {HarmonicsEditor},
  mixins:     [elBox, editHost, rescaling()],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  watch: {
    data:  {handler() {this.draw()}, deep: true},
  },


  mounted() {this.draw()},


  computed: {
    name()   {return this.comp.name || 'Harmonics'},
    data()   {return elValue(this.comp, this.ui)},
    amps()   {return this.data?.amps ?? [1]},
    phases() {return this.data?.phases ?? []},
  },


  methods: {
    // Written where it is read from, so the two cannot disagree (see elDataPath)
    dataPath() {return elDataPath(this.comp, this.ui)},


    // Committed edit: both rows at once, so one drag is one undo step
    onChange({amps, phases}, desc = 'edit harmonics') {
      const at = this.dataPath()
      this.hostEdit([['set', [...at, 'amps'], amps],
        ['set', [...at, 'phases'], phases]],
      [['set', [...at, 'amps'], [...this.amps]],
        ['set', [...at, 'phases'], [...this.phases]]], desc)
    },


    // Live, worker-only bins while dragging (no undo entry)
    onPreview({amps, phases}) {
      const at = this.dataPath()
      this.hostPreview([['set', [...at, 'amps'], amps],
        ['set', [...at, 'phases'], phases]])
    },


    // ...and a drag abandoned: the worker back on what is committed
    onCancel() {this.onPreview({amps: [...this.amps], phases: [...this.phases]})},


    // The compact face: the cycle, with the amplitude row as a strip beneath it.
    // Enough to see which harmonics are on and whether their phases are lined
    // up, which is what the face is read for.
    draw() {
      const c = this.$refs.preview
      if (!c) return
      const {ctx, w, h} = fitCanvas(c)
      if (!w || !h) return
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, w, h)

      const strip = Math.max(6, Math.round(h * 0.28))
      const top   = h - strip - 3
      const mid   = top / 2

      ctx.strokeStyle = '#282828'
      ctx.beginPath()
      ctx.moveTo(0, Math.round(mid) + 0.5)
      ctx.lineTo(w, Math.round(mid) + 0.5)
      ctx.stroke()

      const b   = binsOf({amps: this.amps, phases: this.phases})
      const buf = cycle(b.amps, b.phases)
      const amp = mid - 2

      ctx.beginPath()
      ctx.strokeStyle = '#00ccff'
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'

      for (let px = 0; px <= w; px++) {
        const v = buf[Math.min(buf.length - 1, px / w * buf.length | 0)]
        const y = mid - v * amp
        if (px) ctx.lineTo(px, y)
        else ctx.moveTo(px, y)
      }

      ctx.stroke()

      // The amplitude row, odd harmonics brighter (see HarmonicsEditor)
      const bw = w / MAX_HARM
      for (let i = 0; i < MAX_HARM; i++) {
        const a = b.amps[i]
        if (!a) continue
        const bh = Math.max(1, a * strip)
        ctx.fillStyle = i & 1 ? '#5b6b78' : '#00ccff'
        ctx.fillRect(i * bw + 0.5, h - bh, Math.max(1, bw - 1), bh)
      }
    },
  },
}
</script>


<template lang="pug">
.harmonics.el-stack
  HarmonicsEditor.harmonics-view(v-if="roomy", :amps="amps", :phases="phases",
    @preview="onPreview", @change="onChange", @cancel="onCancel")

  canvas.harmonics-preview(v-else, ref="preview",
    title="Click to edit the harmonics")
</template>


<style lang="stylus">
.harmonics
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  background #000

  > .harmonics-view
    flex 1
    min-height 0
    min-width 0

  .harmonics-preview
    flex 1
    min-height 0
    height 100%
    width 100%
    display block
    cursor pointer

// The editor, as a tab of the bottom panel
.harmonics-view
  flex 1
  min-height 0
  min-width 0
</style>
