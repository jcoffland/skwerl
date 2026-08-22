<script>
import {cycle, binsOf, MAX_HARM} from '../algo/Harmonics.js'
import HarmonicsEditor from './HarmonicsEditor.vue'
import Dialog          from '../components/Dialog.vue'
import {elValue}       from '../components/uiElement.js'


// Front-panel adapter for the `harmonics` face element.  Shows the cycle the
// bins add up to with the amplitude row under it; clicking opens the full
// editor.  Editor `change` events become undoable `edit` commands and `preview`
// events drive live worker audio during a drag -- the same split Curve uses.
//
// The element says where its bins live (see uiElement.elValue), so this draws a
// Harmonics component's own bag and a compound face's published one without
// knowing which it has.
export default {
  name:       'Harmonics',
  components: {HarmonicsEditor, Dialog},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {expanded: false}},


  watch: {
    data: {handler() {this.draw()}, deep: true},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.preview)
    this.draw()
  },


  unmounted() {this.ro?.disconnect()},


  computed: {
    name()   {return this.comp.name || 'Harmonics'},
    data()   {return elValue(this.comp, this.ui)},
    amps()   {return this.data?.amps ?? [1]},
    phases() {return this.data?.phases ?? []},
  },


  methods: {
    // Ctrl is the grid's copy drag: leave the press alone so it gets there
    grabbed(e) {return !e.ctrlKey && !e.metaKey},
    onDown(e)  {if (this.grabbed(e)) e.stopPropagation()},
    onClick(e) {if (this.grabbed(e)) this.open()},


    // The dialog owns Escape and the backdrop; it only has to exist first.  A
    // palette preview has no component behind it, so there is nothing to edit.
    async open() {
      if (!this.compID) return
      this.expanded = true
      await this.$nextTick()
      await this.$refs.dialog.open()
      this.expanded = false
    },


    dataPath() {return ['data']},


    // Committed edit: both rows at once, so one drag is one undo step
    onChange({amps, phases}, desc = 'edit harmonics') {
      const at = this.dataPath()
      this.$root.command('edit', {id: this.compID, port: this.port, desc,
        patch: [['set', [...at, 'amps'], amps],
          ['set', [...at, 'phases'], phases]],
        inverse: [['set', [...at, 'amps'], [...this.amps]],
          ['set', [...at, 'phases'], [...this.phases]]]})
    },


    // Live, worker-only bins while dragging (no undo entry)
    onPreview({amps, phases}) {
      const at = this.dataPath()
      this.$root.engine?.previewEdit(this.compID,
        [['set', [...at, 'amps'], amps],
          ['set', [...at, 'phases'], phases]], this.port)
    },


    // The compact face: the cycle, with the amplitude row as a strip beneath it.
    // Enough to see which harmonics are on and whether their phases are lined
    // up, which is what the face is read for.
    draw() {
      const c = this.$refs.preview
      if (!c) return
      const w = c.clientWidth, h = c.clientHeight
      if (!w || !h) return
      if (c.width != w || c.height != h) {c.width = w; c.height = h}

      const ctx = c.getContext('2d')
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
.harmonics
  canvas.harmonics-preview(ref="preview", @pointerdown="onDown",
    @click="onClick", title="Click to edit the harmonics")
  Dialog.harmonics-dialog(v-if="expanded", ref="dialog")
    template(#header)
      h2
        .fa.fa-bar-chart
        span {{name}}
    HarmonicsEditor(:amps="amps", :phases="phases", @preview="onPreview",
      @change="onChange")
</template>


<style lang="stylus">
.harmonics
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%
  background #000

  .harmonics-preview
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
    cursor pointer

// The shared frame (see Dialog.vue), sized for an editor
.harmonics-dialog
  width 80vw
  max-width none
  height 62vh
  max-height none

  .dialog-content
    display flex
    flex-direction column
    padding 0
    overflow hidden

    > .harmonics-editor
      flex 1
      min-height 0
</style>
