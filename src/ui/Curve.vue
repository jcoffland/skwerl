<script>
import {sampleCurve, timeWarp, timeUnwarp} from '../algo/CurveShape.js'
import registry      from '../engine/MediaRegistry.js'
import CurveEditor   from './CurveEditor.vue'
import KnobCtrl      from './KnobCtrl.vue'
import AutomationEditor from '../components/AutomationEditor.vue'
import liveInputs    from './liveInputs.js'
import mediaHolder   from './mediaHolder.js'
import panelView     from './panelView.js'
import {marksOf}     from './voiceValues.js'
import {voicePen}    from './voiceColor.js'
import {elValue}     from '../components/uiElement.js'
import {clamp}       from '../engine/transport.js'


// Front-panel adapter for the `curve` face element.  Shows a compact preview of
// the shape; clicking it opens the bottom panel on the reusable CurveEditor plus
// the timing controls.  Editor `change` events become undoable `edit` commands;
// `preview` events drive live worker audio during a drag.
//
// The element says where its shape lives (see uiElement.elValue), so the same
// view draws a Curve's own and one lane of an Automation.  A lane declares
// `song`: it runs on the transport rather than on a play head of its own, and
// clicking one opens the whole stack at once, since a lane is only worth
// anything against the others (see components/AutomationEditor.vue).
export default {
  name:       'Curve',
  components: {CurveEditor, KnobCtrl, AutomationEditor},
  mixins:     [liveInputs, mediaHolder, panelView],
  liveInputs: ['rate', 'bipolar'],
  mediaKind:  'curve',
  mediaType:  'Curve',
  inheritAttrs: false,                       // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {heads: null}},   // one head per voice


  watch: {
    data:         {handler() {this.draw()}, deep: true},
    bipolarOn()   {this.draw()},
    logTime()     {this.draw()},
    // Per-frame: blit the cached shape and draw the heads over it.  Watched on
    // the marks rather than on `heads`, since a lane's come from the transport
    // and never touch it.
    playheads()   {this.paint()},
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.draw())
    this.ro.observe(this.$refs.preview)

    if (this.config?._index != undefined)
      this.$root.engine.addMsgListener(this.config._index, this.onPlayhead)

    this.draw()
  },


  unmounted() {
    this.ro?.disconnect()

    if (this.config?._index != undefined)
      this.$root.engine.removeMsgListener(this.config._index, this.onPlayhead)
  },


  computed: {
    name()            {return this.comp.name || 'Curve'},
    autoName()        {return this.comp.name || 'Automation'},
    viewLabel()       {return this.song ? this.autoName : this.name},
    viewIcon()        {return this.song ? 'fa-sliders' : 'fa-line-chart'},
    data()            {return elValue(this.comp, this.ui)},
    points()          {return this.data?.points ?? []},
    // Where each sounding voice's head is, the newest last (see voiceValues).
    // An Automation lane has no head of its own -- it runs over its own number
    // of bars on the transport -- so that one shows the song's position in the
    // lane's length instead.  Clamped: the whole shape is on this preview
    // whatever its length, so there is nowhere off the end to put the line.
    playheads() {
      if (!this.ui.song) return marksOf(this.heads)

      const bars = this.data?.bars || this.$root.songBars
      return [{value: clamp(this.$root.posBars / bars, 0, 1), vo: 0, live: true}]
    },
    // Whether the shape is read against a CLOCK.  Map draws the same kind of
    // curve but reads it against the signal itself, so it has no time base, no
    // rate and no play mode -- and the toolbar has to leave those out rather
    // than hand a KnobCtrl an undefined port.
    timed()           {return !!this.comp.inputs?.timebase},
    timebaseChoices() {return this.comp.inputs.timebase?.choices ?? []},
    timebase() {return this.comp.inputs.timebase?.value ?? this.timebaseChoices[0]},
    rateVal()         {return this.live('rate', 1)},
    // No bipolar switch on the component means there is nothing to be bipolar
    // about: an Automation lane is 0..1 and is drawn from the bottom
    bipolarOn() {
      return !!this.comp.inputs?.bipolar && 0.5 < this.live('bipolar', 1)
    },
    playChoices()     {return this.comp.inputs.play?.choices ?? []},
    play()            {return this.comp.inputs.play?.value ?? this.playChoices[0]},

    // Persisted editor prefs (config.data)
    // An Automation lane: on the song's own axis, and edited with its siblings
    song()            {return !!this.ui.song},
    logTime()         {return this.data?.logTime ?? false},
    snap()            {return this.data?.snap ?? true},
    gridDiv()         {return this.data?.gridDiv ?? 16},


    // Effective time scale, shown at the bottom of the editor.  A transfer
    // curve has no time axis at all, so it says what its axis IS instead.
    scaleLabel() {
      if (!this.timed) return 'in → out'

      const r = this.rateVal
      return this.timebase == 'Hz' ?
        `${r.toFixed(2)} Hz` : `${this.timebase} × ${r.toFixed(2)}`
    },
  },


  methods: {
    // Ctrl is the grid's copy drag: leave the press alone so it gets there
    grabbed(e) {return !e.ctrlKey && !e.metaKey},
    onDown(e)  {if (this.grabbed(e)) e.stopPropagation()},
    onClick(e) {if (this.grabbed(e)) this.open()},


    // A palette preview has no component behind it, so there is nothing to edit
    open() {if (this.compID) this.openView()},


    setValue(port, end) {
      const start = this.comp.inputs[port]?.value
      if (start === end) return
      this.$root.command('set-value', {id: this.compID, port, start, end})
    },


    toggle(port) {this.setValue(port, this.comp.inputs[port]?.value ? 0 : 1)},


    // Persist an editor pref into config.data (undoable, survives reload)
    setData(key, value) {
      const prev = this.data?.[key]
      if (prev === value) return
      const at = this.dataPath()
      this.$root.command('edit', {id: this.compID, port: this.port, desc: key,
        patch:   [['set', [...at, key], value]],
        inverse: [['set', [...at, key], prev]]})
    },


    // Committed edit: replace the whole point set (few points; keeps undo simple)
    onChange(pts, desc = 'edit curve') {
      const at    = this.dataPath()
      const prev  = this.points.map(p => ({...p}))
      const patch = [['set', [...at, 'points'], pts]]
      const inv   = [['set', [...at, 'points'], prev]]
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse: inv, desc})
    },


    // What a library curve replaces (see mediaHolder): the shape, and nothing
    // else -- the timing is the patch's, not the file's
    async mediaData(uri) {
      try {
        const {points} = await registry.json(uri)
        return points?.length ? {points} : null

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    // Live, worker-only shape while dragging (no undo entry)
    onPreview(pts) {
      this.$root.engine?.previewEdit(this.compID,
        [['set', [...this.dataPath(), 'points'], pts]], this.port)
    },


    onPlayhead(msg) {this.heads = msg.data},


    // Rebuild the cached shape, then paint it plus the playhead.  Runs only
    // when the curve changes -- NOT on every playhead frame.
    draw() {
      const c = this.$refs.preview
      if (!c) return
      const w = c.clientWidth, h = c.clientHeight
      if (!w || !h) return
      if (c.width != w || c.height != h) {c.width = w; c.height = h}

      let s = this.scene
      if (!s) s = this.scene = document.createElement('canvas')
      if (s.width != w || s.height != h) {s.width = w; s.height = h}

      this.renderScene(s.getContext('2d'), w, h)
      this.paint()
    },


    // Blit the cached shape, then overlay the progress line.  Cheap enough to
    // run every update frame.
    paint() {
      const c = this.$refs.preview
      if (!c || !this.scene) return
      const ctx = c.getContext('2d')
      ctx.drawImage(this.scene, 0, 0)

      // One line per voice, each at its own head: every voice runs the curve on
      // its own gate, so a chord is several notes at several points in it
      for (const m of this.playheads) {
        const t = this.logTime ? timeWarp(m.value) : m.value
        const x = Math.round(t * c.width) + 0.5

        voicePen(ctx, m.vo, m.live)
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, c.height)
        ctx.stroke()
      }
    },


    renderScene(ctx, w, h) {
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
.curve(v-bind="$attrs")
  canvas.curve-preview(ref="preview", @pointerdown="onDown", @click="onClick",
    title="Click to edit")
  MediaGallery(v-if="browsing && !song", :kind="mediaKind", @pick="onPickMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")

//- The editor opens in the bottom panel (see panelView.js).  An Automation lane
//- opens the whole stack instead: a lane is only worth anything against the
//- others (see components/AutomationEditor.vue).
teleport(v-if="expanded", :to="viewSlot")
  AutomationEditor(v-if="song", :compID="compID", :comp="comp",
    :lane="ui.index ?? 0")
  .curve-view(v-else)
    .curve-bar
      select.curve-sel(v-if="timed", :value="timebase",
        @change="setValue('timebase', $event.target.value)")
        option(v-for="m in timebaseChoices", :value="m") {{m}}
      .curve-knob(v-if="timed")
        KnobCtrl(:compID="compID", port="rate", :config="comp.inputs.rate",
          :ui="{label: 'Rate', format: 'float'}")
      .curve-knob(v-if="comp.inputs.mix")
        KnobCtrl(:compID="compID", port="mix", :config="comp.inputs.mix",
          :ui="{label: 'Mix'}")
      button(:class="{on: bipolarOn}", @click="toggle('bipolar')",
        title="Bipolar / unipolar") +/-
      select.curve-sel(v-if="timed", :value="play",
        title="What a gate edge starts",
        @change="setValue('play', $event.target.value)")
        option(v-for="m in playChoices", :value="m") {{m}}
      .curve-tools
        i.fa.fa-folder-open(@click="browsing = true",
          title="Browse the library")
        i.fa.fa-floppy-o(@click="saveToLibrary", title="Save to the library")
    CurveEditor(:points="points", :bipolar="bipolarOn", :name="name",
      :scaleLabel="scaleLabel", :playheads="playheads",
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

// The editor, as a tab of the bottom panel
.curve-view
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0

  > .curve-editor
    flex 1
    min-height 0

  .curve-bar
    display flex
    align-items center
    gap 10px
    padding 6px 10px
    background #111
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

    // The library pair, at the far end: it acts on the whole shape, where the
    // rest of the bar is what is being edited
    .curve-tools
      display flex
      gap 12px
      margin-left auto

      i
        color #9cf
        cursor pointer

        &:hover
          color #fff
</style>
