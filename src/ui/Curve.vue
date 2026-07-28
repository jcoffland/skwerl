<script>
import {sampleCurve, timeUnwarp} from '../algo/CurveShape.js'
import CurveEditor   from './CurveEditor.vue'
import KnobCtrl      from './KnobCtrl.vue'
import liveInputs    from './liveInputs.js'


// Front-panel adapter for the Curve component.  Shows a compact preview of the
// shape (config.data.points); clicking it opens a dialog holding the reusable
// CurveEditor plus the timing controls.  Editor `change` events become undoable
// `edit` commands; `preview` events drive live worker audio during a drag.
export default {
  name:       'Curve',
  components: {CurveEditor, KnobCtrl},
  mixins:     [liveInputs],
  liveInputs: ['rate', 'bipolar', 'loop'],


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {expanded: false}},


  watch: {
    'comp.data':  {handler() {this.draw()}, deep: true},
    bipolarOn()   {this.draw()},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.preview)
    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()
    if (this.expanded) window.removeEventListener('keydown', this.onEsc)
  },


  computed: {
    name()            {return this.comp.name || 'Curve'},
    points()          {return this.comp.data?.points ?? []},
    timebaseChoices() {return this.comp.inputs.timebase?.choices ?? []},
    timebase() {return this.comp.inputs.timebase?.value ?? this.timebaseChoices[0]},
    rateVal()         {return this.live('rate', 1)},
    bipolarOn()       {return 0.5 < this.live('bipolar', 1)},
    loopOn()          {return 0.5 < this.live('loop', 1)},

    // Persisted editor prefs (config.data)
    logTime()         {return this.comp.data?.logTime ?? false},
    snap()            {return this.comp.data?.snap ?? true},
    gridDiv()         {return this.comp.data?.gridDiv ?? 16},


    // Effective time scale, shown at the bottom of the editor
    scaleLabel() {
      const r = this.rateVal
      return this.timebase == 'Hz' ?
        `${r.toFixed(2)} Hz` : `${this.timebase} × ${r.toFixed(2)}`
    },
  },


  methods: {
    open() {
      this.expanded = true
      window.addEventListener('keydown', this.onEsc)
    },


    close() {
      this.expanded = false
      window.removeEventListener('keydown', this.onEsc)
    },


    onEsc(e) {if (e.key == 'Escape') this.close()},


    setValue(port, end) {
      const start = this.comp.inputs[port]?.value
      if (start === end) return
      this.$root.command('set-value', {id: this.compID, port, start, end})
    },


    toggle(port) {this.setValue(port, this.comp.inputs[port]?.value ? 0 : 1)},


    // Persist an editor pref into config.data (undoable, survives reload)
    setData(key, value) {
      const prev = this.comp.data?.[key]
      if (prev === value) return
      this.$root.command('edit', {id: this.compID, port: this.port, desc: key,
        patch:   [['set', ['data', key], value]],
        inverse: [['set', ['data', key], prev]]})
    },


    // Committed edit: replace the whole point set (few points; keeps undo simple)
    onChange(pts) {
      const prev  = this.points.map(p => ({...p}))
      const patch = [['set', ['data', 'points'], pts]]
      const inv   = [['set', ['data', 'points'], prev]]
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse: inv,
          desc: 'edit curve'})
    },


    // Live, worker-only shape while dragging (no undo entry)
    onPreview(pts) {
      this.$root.engine?.previewEdit(this.compID,
        [['set', ['data', 'points'], pts]], this.port)
    },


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

      if (this.bipolarOn) {
        ctx.strokeStyle = '#333'
        ctx.beginPath()
        ctx.moveTo(0, h / 2)
        ctx.lineTo(w, h / 2)
        ctx.stroke()
      }

      const pts = this.points
      if (!pts.length) return

      const yOf   = v => (1 - v) * (h - 2) + 1
      const yBase = yOf(this.bipolarOn ? 0.5 : 0)
      const tAt   = px => this.logTime ? timeUnwarp(px / w) : px / w

      // Filled area between the curve and zero
      ctx.beginPath()
      ctx.moveTo(0, yBase)
      for (let px = 0; px <= w; px++) ctx.lineTo(px, yOf(sampleCurve(pts, tAt(px))))
      ctx.lineTo(w, yBase)
      ctx.closePath()
      ctx.fillStyle = 'rgba(0, 204, 255, 0.18)'
      ctx.fill()

      ctx.strokeStyle = '#00ccff'
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.beginPath()
      for (let px = 0; px <= w; px++) {
        const y = yOf(sampleCurve(pts, tAt(px)))
        if (px) ctx.lineTo(px, y)
        else ctx.moveTo(px, y)
      }
      ctx.stroke()
    },
  },
}
</script>


<template lang="pug">
.curve
  canvas.curve-preview(ref="preview", @pointerdown.stop, @click="open",
    title="Click to edit")
  teleport(to="body")
    template(v-if="expanded")
      .curve-backdrop(@pointerdown="close")
      .curve-dlg(@pointerdown.stop)
        .curve-head
          span.curve-title {{name}}
          button.curve-close(@click="close", title="Close (Esc)") ✕
        .curve-bar
          select.curve-sel(:value="timebase",
            @change="setValue('timebase', $event.target.value)")
            option(v-for="m in timebaseChoices", :value="m") {{m}}
          .curve-knob
            KnobCtrl(:compID="compID", port="rate", :config="comp.inputs.rate",
              :ui="{label: 'Rate', format: 'float'}")
          button(:class="{on: bipolarOn}", @click="toggle('bipolar')",
            title="Bipolar / unipolar") +/-
          button(:class="{on: loopOn}", @click="toggle('loop')",
            title="Loop / one-shot") loop
        CurveEditor(:points="points", :bipolar="bipolarOn", :name="name",
          :scaleLabel="scaleLabel",
          :logTime="logTime", @update:logTime="v => setData('logTime', v)",
          :snap="snap", @update:snap="v => setData('snap', v)",
          :gridDiv="gridDiv", @update:gridDiv="v => setData('gridDiv', v)",
          @preview="onPreview", @change="onChange")
</template>


<style lang="stylus">
.curve
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%
  background #000

  .curve-preview
    flex 1
    min-height 0
    width 100%
    height 100%
    display block
    cursor pointer

.curve-backdrop
  position fixed
  inset 0
  background rgba(0, 0, 0, 0.6)
  z-index 1000

.curve-dlg
  position fixed
  left 50%
  top 50%
  transform translate(-50%, -50%)
  width 80vw
  height 70vh
  display flex
  flex-direction column
  background #1e1e1e
  border 1px solid #444
  border-radius 6px
  z-index 1001
  overflow hidden

  .curve-head
    display flex
    align-items center
    justify-content space-between
    padding 6px 10px
    background #262626
    border-bottom 1px solid #333

    .curve-title
      color #ddd
      font-size 13px

    .curve-close
      background none
      border none
      color #aaa
      font-size 16px
      cursor pointer

      &:hover
        color #fff

  .curve-bar
    display flex
    align-items center
    gap 10px
    padding 6px 10px
    background #1e1e1e
    border-bottom 1px solid #333

    .curve-sel
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 3px 6px
      font-size 12px

    .curve-knob
      width 44px
      height 44px

    button
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 3px 10px
      font-size 12px
      cursor pointer

      &:hover
        background #3a3a3a

      &.on
        background #00ccff
        color #000
        border-color #00ccff
</style>
