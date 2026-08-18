<script>
import Canvas       from './Canvas.js'
import liveInputs   from './liveInputs.js'
import MediaGallery from '../components/MediaGallery.vue'
import CompControls from '../components/CompControls.vue'
import Dialog       from '../components/Dialog.vue'
import MsgType      from '../engine/MsgType.js'
import WaveFile     from '../algo/WaveFile.js'
import registry, {parse, baseName} from '../engine/MediaRegistry.js'
import resolveMedia, {audition}    from '../engine/MediaResolve.js'
import {clamp}      from '../engine/portScale.js'
import {marksOf}    from './voiceValues.js'
import {elData}     from '../components/uiElement.js'
import {voicePen}   from './voiceColor.js'


// Waveform display for whatever holds one: a Sampler's buffer, an oscilloscope
// trace.  What it can do beyond drawing is declared on the element, since the
// same plot is a control surface on one component and a readout on another:
//
//  - `markers` bound to an input get a drag handle (a loop range set by hand)
//  - `browse` opens the library gallery for that kind, auditioning as it goes
//  - `save` writes what the component holds back to the library
//  - `expand` opens the same plot large, with the component's controls
//
// A marker's value is not read out of the config: it is the value the DSP used,
// so a modulated one tracks (see liveInputs).

// How near the pointer has to land to grab a marker, and how far it has to
// travel before a press stops counting as a click
const GRAB = 6
const SLOP = 3

// Handle tab, drawn at the top of a draggable marker
const TAB_W = 9
const TAB_H = 7


export default {
  name:       'WaveformPlot',
  mixins:     [liveInputs],
  components: {MediaGallery, CompControls, Dialog},

  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    ui:     {type: Object},
    config: {type: Object},
    comp:   {type: Object},
 },


  watch: {
    markers:  {handler() {this.draw()}, deep: true},
    liveVals: {handler() {this.draw()}, deep: true},
    expanded() {this.$nextTick(() => this.draw())},
  },


  computed: {
    // Markers bound to an input follow the value the DSP used, so a modulated
    // one tracks (the mixin's own list is static; this replaces it)
    livePorts() {
      return (this.ui.markers || []).filter(m => m.input).map(m => m.input)
    },


    markers() {
      const l = []

      for (let marker of this.ui.markers || []) {
        const m = Object.assign({}, marker)
        if (m.input) m.port = this.comp.inputs[m.input]
        else if (m.state) m.port = this.comp.state[m.state]
        l.push(m)
      }

      return l
    },


    // Only an input can be dragged: a state marker is a readout of where the
    // component is, not somewhere to put it
    handles() {
      return this.markers.filter(m => m.input && m.vertical)
    },


    // A plot with nothing to grab and nothing to open stays a display, and the
    // pointer goes on through to the grid so the component still drags by it
    interactive() {return !!this.handles.length || !!this.ui.expand},


    // The element's config bag.  `data` is taken here: this view is sent the
    // samples it draws under that name (see onMessage).
    own() {return elData(this.comp, this.ui)},


    name() {return this.own?.name || this.comp.name || this.comp.type},


    // CompControls joins the compound path onto the id itself, so it wants the
    // component's own name rather than the resolved path this element was given
    rawID() {return String(this.compID).split('/').pop()},
  },


  data() {
    return {
      data:     null,
      states:   {},        // a state marker's payload, by element name
      browsing: false,
      busy:     false,
      expanded: false,
    }
  },


  // Not reactive: drag and audition bookkeeping only
  created() {
    this.drag        = null
    this.auditioning = false
    this.token       = 0
  },


  mounted() {
    this.draw()
    this.$root.engine.addMsgListener(this.config._index, this.onMessage)

    for (let marker of this.markers)
      if (marker.state)
        this.$root.engine.addMsgListener(marker.port._index, this.onMessage)
  },


  unmounted() {
    this.revert()
    this.$root.engine.removeMsgListener(this.config._index, this.onMessage)

    for (let marker of this.markers)
      if (marker.state)
        this.$root.engine.removeMsgListener(marker.port._index, this.onMessage)
  },


  methods: {
    onMessage(msg) {
      if (msg.index == this.config._index) this.data = msg.data
      else for (let marker of this.markers)
        if (msg.index == marker.port._index)
          this.states[marker.state] = msg.data

      this.draw()
    },


    // --- Loading ----------------------------------------------------------
    // A sample dropped from the library (see UIView) on a component that holds
    // one.  Only `src` is committed -- MediaResolve fetches the samples, which
    // are far too large to travel through the undo history.
    onMediaDrop(uri) {this.load(uri, baseName(parse(uri).path))},


    load(uri, name) {
      this.browsing    = false
      this.auditioning = false
      this.busy        = false
      this.token++               // strand any audition still in flight

      const d     = this.own ?? {}
      const next  = {src: uri, name: name.replace(/\.wav$/i, '')}
      const patch = [], inverse = []

      for (const [key, value] of Object.entries(next)) {
        patch.push(['set', ['data', key], value])
        inverse.push(['set', ['data', key], d[key] ?? null])
      }

      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc: 'load sample'})
    },


    // --- Browsing ---------------------------------------------------------
    // Hear a sample in the component while browsing.  Worker only, so it leaves
    // no undo entry; the token drops responses a newer selection has overtaken.
    async onAudition(file) {
      const token = ++this.token
      this.busy   = true

      if (await audition(this.compID, this.port, file.uri, this.$root.engine) &&
          token == this.token) this.auditioning = true

      if (token == this.token) this.busy = false
    },


    // Back to whatever is committed: the resolver notices the worker holds
    // something the config doesn't ask for and reloads the right one
    revert() {
      this.token++
      this.busy = false
      if (!this.auditioning) return
      this.auditioning = false
      resolveMedia(this.$root.graph, this.$root.engine)
    },


    onCloseBrowser() {
      this.browsing = false
      this.revert()
    },


    // --- Saving -----------------------------------------------------------
    // What the component holds lives in the worker (a recorded buffer never
    // touches the config), so it has to be asked for -- see AudioEngine.dump.
    async onSave() {
      this.busy = true

      try {
        const dump = await this.$root.engine.dump(this.compID)
        if (!dump?.channels?.[0]?.length)
          return this.$root.message('Nothing recorded to save')

        const name = await this.$root.prompt({title: 'Save Sample to Library',
          label: 'Sample',
          value: this.own?.name || this.comp.name || 'sample'})
        if (!name) return

        const path = name.endsWith('.wav') ? name : name + '.wav'
        await registry.put(this.ui.save, path,
          new Blob([WaveFile.write(dump.channels, dump.rate)]),
          {rate: dump.rate, channels: dump.channels.length})

        this.$root.message(`Saved ${path}`)

      } catch (e) {
        this.$root.message(`Could not save: ${e.message}`)

      } finally {this.busy = false}
    },


    // --- Enlarged view ----------------------------------------------------
    // The dialog owns Escape and the backdrop; it only has to exist first
    async open() {
      if (!this.ui.expand || this.expanded) return
      this.expanded = true
      await this.$nextTick()
      await this.$refs.dialog.open()
      this.expanded = false
    },


    // --- Marker drag ------------------------------------------------------
    // 0..1 across the plot, from the marker's own range -- the inverse of what
    // draw() does, so the handle lands where it was drawn
    fracOf(marker, value) {
      const min = marker.port.min || 0
      const max = marker.port.max || 1
      return (value - min) / (max - min)
    },


    // Where a handle sits: the current voice's value, since one thing is being
    // dragged however many voices are reading it (see `handles`)
    markerAt(marker) {return this.fracOf(marker, this.live(marker.input))},


    // Every voice's mark, the newest last so it draws on top.  A state marker
    // is a readout and the component sends one value per voice (see
    // voiceValues), so a poly Sampler shows where every note is playing.  An
    // input marker is a handle and stays single.
    marksFor(marker) {
      if (marker.input)
        return [{value: this.live(marker.input), vo: 0, live: true}]

      return marksOf(this.states[marker.state])
    },


    valueAt(marker, frac) {
      const min = marker.port.min || 0
      const max = marker.port.max || 1
      return clamp(marker.port, min + frac * (max - min))
    },


    // The marker nearest the pointer, if the pointer is near one at all.  Its
    // tab counts as the whole way down to it, so a thin line is still easy to
    // grab at the top.
    hit(w, x, y) {
      let best = null, dist = GRAB

      for (const marker of this.handles) {
        const dx = Math.abs(x - Math.round(w * this.markerAt(marker)))

        if (y <= TAB_H && dx <= TAB_W / 2) return marker    // its tab
        if (dx < dist) {dist = dx; best = marker}
      }

      return best
    },


    // Ctrl is the grid's copy drag: leave the press alone so it gets there.
    // Letting pointerdown through is enough -- the grid captures the pointer,
    // so the click never lands on the icon either.
    onToolDown(e) {if (!e.ctrlKey && !e.metaKey) e.stopPropagation()},


    onPointerDown(e) {
      if (!this.interactive || e.ctrlKey || e.metaKey) return
      e.stopPropagation()

      const canvas = e.currentTarget
      const box    = canvas.getBoundingClientRect()
      const marker =
        this.hit(box.width, e.clientX - box.left, e.clientY - box.top)

      canvas.setPointerCapture(e.pointerId)
      // The set value, not the live one: it is what an undo has to put back
      this.drag = {marker, canvas, x: e.clientX, moved: false,
        start: marker && this.comp.inputs[marker.input].value}
    },


    onPointerMove(e) {
      const drag = this.drag
      if (!drag) return
      if (SLOP < Math.abs(e.clientX - drag.x)) drag.moved = true
      if (!drag.marker || !drag.moved) return

      const box  = drag.canvas.getBoundingClientRect()
      const frac = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
      const port = drag.marker.input
      const val  = this.valueAt(drag.marker, frac)

      // Straight to the worker so the drag is heard, and into the mixin's own
      // values so the marker follows without waiting for the 30Hz echo.  One
      // voice's worth is the whole of it here: the drag is one value, and the
      // echo replaces it with what every voice actually used.
      this.$root.engine.sendMsg(MsgType.VALUE, drag.marker.port._index, val)
      this.comp.inputs[port].value = val
      this.liveVals[port] = Float32Array.of(0, val)
    },


    // One command for the whole gesture, so it undoes in one step.  A press
    // that never moved is a click, which opens the enlarged view.
    onPointerUp() {
      const drag = this.drag
      if (!drag) return
      this.drag = null

      if (!drag.moved) return this.open()
      if (!drag.marker) return

      const port = drag.marker.input
      const end  = this.comp.inputs[port].value
      if (drag.start != end)
        this.$root.command('set-value',
          {id: this.compID, port, key: 'value', start: drag.start, end})
    },


    // --- Drawing ----------------------------------------------------------
    draw() {
      this.render(this.$refs.canvas)
      this.render(this.$refs.big)
    },


    render(el) {
      if (!el) return

      const canvas = new Canvas(el)
      const ctx  = canvas.ctx
      const w    = canvas.w
      const h    = canvas.h

      canvas.clear()
      canvas.drawGrid(7, 7)

      // Markers.  A handle keeps the color the component gave it -- start
      // green, end red, one of each -- while a readout takes its voice's.
      for (let marker of this.markers)
        for (const m of this.marksFor(marker)) {
          const value = this.fracOf(marker, m.value)
          if (!isFinite(value)) continue

          ctx.beginPath()

          if (marker.input) {
            ctx.strokeStyle = marker.color || '#bbbb00'
            ctx.lineWidth   = marker.width || 1

          } else voicePen(ctx, m.vo, m.live)

          if (marker.vertical) {
            const x = Math.round(w * value)
            ctx.moveTo(x, 0)
            ctx.lineTo(x, h)

          } else {
            const y = h - Math.round(h * value)
            ctx.moveTo(0, y)
            ctx.lineTo(w, y)
          }

          ctx.stroke()

          // Grab tab, so what can be dragged looks like it can
          if (marker.input && marker.vertical) {
            const x = Math.round(w * value)
            ctx.beginPath()
            ctx.moveTo(x - TAB_W / 2, 0)
            ctx.lineTo(x + TAB_W / 2, 0)
            ctx.lineTo(x, TAB_H)
            ctx.closePath()
            ctx.fillStyle = marker.color || '#bbbb00'
            ctx.fill()
          }
        }

      if (!this.data) return

      // Signal
      const channels = this.config.channels || 2
      const samples  = this.data.length / channels

      for (let ch = 0; ch < channels; ch++) {
        ctx.beginPath()

        for (let i = 0; i < samples; i++) {
          const x = (i / samples) * w
          const v = this.data[ch * samples + i]
          const y = h / 2 - v * h * 0.5

          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
        }

        // multi-channel coloring
        ctx.strokeStyle = `hsl(${300 + ch * 60}, 70%, 60%)`
        ctx.lineWidth   = 1.5
        ctx.stroke()
      }
    }
  }
}
</script>


<template lang="pug">
.waveform-plot
  canvas(ref="canvas", @pointerdown="onPointerDown",
    @pointermove="onPointerMove", @pointerup="onPointerUp",
    @pointercancel="onPointerUp")

  .wf-tools(v-if="ui.browse || ui.save", @pointerdown="onToolDown")
    i.fa.fa-folder-open(v-if="ui.browse", title="Browse the library",
      @click.stop="browsing = true")
    i.fa.fa-floppy-o(v-if="ui.save", title="Save to the library",
      @click.stop="onSave")

  .wf-busy(v-if="busy")

  MediaGallery(v-if="browsing", :kind="ui.browse", :src="own?.src",
    @pick="load($event[0].uri, $event[0].name)", @audition="onAudition",
    @close="onCloseBrowser")

  //- The same plot, large, with the component's controls down the side -- a row
  //- of them across the bottom stretches every slider the width of the dialog
  Dialog.waveform-dialog(v-if="expanded", ref="dialog")
    template(#header)
      h2
        .fa.fa-file-audio-o
        span {{name}}
      .md-tools(v-if="ui.browse || ui.save")
        i.fa.fa-folder-open(v-if="ui.browse", title="Browse the library",
          @click="browsing = true")
        i.fa.fa-floppy-o(v-if="ui.save", title="Save to the library",
          @click="onSave")

    .wf-body
      .wf-big
        canvas(ref="big", @pointerdown="onPointerDown",
          @pointermove="onPointerMove", @pointerup="onPointerUp",
          @pointercancel="onPointerUp")
      .wf-side
        CompControls(:id="rawID", :comp="comp")
</template>


<style lang="stylus">
.waveform-plot
  position relative
  display flex
  flex 1
  min-height 0
  width 100%
  height 100%

  > canvas
    flex 1
    min-height 0
    width 100%
    height 100%
    display block

  .wf-tools
    position absolute
    right 3px
    top 2px
    display flex
    gap 6px
    opacity 0.45

    &:hover
      opacity 1

    i
      color #9cf
      font-size 12px
      cursor pointer

      &:hover
        color #fff

  .wf-busy
    position absolute
    inset 0
    background rgba(0, 0, 0, 0.4)

// The shared frame (see Dialog.vue), sized for a waveform
.waveform-dialog
  width 80vw
  max-width none
  height 70vh
  max-height none

  .dialog-content
    display flex
    padding 0
    overflow hidden

  .wf-body
    display flex
    flex 1
    min-width 0

  .wf-big
    flex 1
    min-width 0
    display flex
    background #000

    canvas
      flex 1
      min-height 0
      width 100%
      height 100%
      display block

  // Fixed width: the controls are label-plus-widget rows, and stretching them
  // across the whole dialog is what made them unreadable
  .wf-side
    flex 0 0 260px
    overflow-y auto
    padding 8px 10px
    border-left 1px solid #3a3a3a

    .comp-controls
      margin-top 0
</style>
