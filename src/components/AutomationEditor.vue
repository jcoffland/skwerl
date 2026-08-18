<script>
import Dialog       from './Dialog.vue'
import TimeRuler    from './TimeRuler.vue'
import CurveEditor  from '../ui/CurveEditor.vue'
import mediaHolder  from '../ui/mediaHolder.js'
import registry     from '../engine/MediaRegistry.js'
import {barBeats, unitsPerBar, unitsPerBeat, snapPos, ticks, clamp,
  fmtBar, fmtTime, secondsAt, NO_END} from '../engine/transport.js'

// The lane column's own margins.  None left or right -- the ruler above labels
// the shared axis and the readout below is the stack's, so a lane is only its
// plot -- but enough top and bottom to clear a point handle, so one at 1 and one
// at 0 on the next lane down are two whole handles apart.  The gap between the
// rows (GAP) sits between them and is what actually shows.
const LANE = {l: 0, r: 0, t: 6, b: 6}
const GAP  = 4        // px between lane rows, drawn as the dialog's own dark

// Lane height, in px.  Kept in config.data like the Curve editor's own prefs,
// so it survives closing and reload.
//
// A notch is a PROPORTION, not a number of px: a fixed step is a fraction of a
// tall lane and a doubling of a short one, so the same flick of the wheel does
// almost nothing at one end of the range and overshoots the other.  Every notch
// moves the height by the same quarter, which is what makes it feel even.
const LANE_H = 60
const MIN_H  = 22
const MAX_H  = 400
const STEP   = 1.25

const clampH = h => Math.max(MIN_H, Math.min(MAX_H, Math.round(h)))

const FLAT = [{t: 0, v: 0, c: 0}, {t: 1, v: 0, c: 0}]


// Every Automation lane in one dialog, on one time axis.  That is the whole
// point of it: lanes are only worth anything against each other and against the
// arrangement, so they share a ruler, a cursor, the play head and the loop
// region -- all of them the transport's own (see engine/transport.js).
//
// A lane row is a CurveEditor with the host's axis pushed into it; nothing here
// knows how a breakpoint curve is drawn or edited.
export default {
  name:       'AutomationEditor',
  components: {Dialog, TimeRuler, CurveEditor},
  mixins:     [mediaHolder],
  mediaKind:  'curve',
  mediaType:  'Curve',


  props: {
    compID: {type: String},
    comp:   {type: Object},
    lane:   {type: Number, default: 0},   // which one was clicked
  },


  // `zoomH` is the live lane height while zooming, before it is committed
  data() {return {sel: this.lane, hoverPos: null, width: 600, zoomH: null}},


  mounted() {
    // Only for choosing how many bars to label: the lanes themselves are laid
    // out by the grid, not by this
    this.ro = new ResizeObserver(([e]) => this.width = e.contentRect.width)
    this.ro.observe(this.$refs.grid)
  },


  unmounted() {
    this.ro?.disconnect()
    clearTimeout(this._zoomT)
  },


  computed: {
    margins() {return LANE},
    flat()    {return FLAT},

    // The bag mediaHolder browses and saves: the selected lane's, addressed
    // exactly as its face element addresses it (see uiElement.elPath)
    ui()   {return {data: 'curves', index: this.sel}},
    port() {return undefined},         // a class component ignores it
    name() {return this.comp.name || 'Automation'},
    lanes() {return this.comp.data?.lanes ?? 1},
    snap()  {return this.comp.data?.snap ?? true},

    // How tall a lane is drawn: the live value while zooming, else what the
    // component holds
    laneH() {return this.zoomH ?? clampH(this.comp.data?.laneH ?? LANE_H)},
    gap()   {return GAP},
    canShrink() {return MIN_H < this.laneH},
    canGrow()   {return this.laneH < MAX_H},


    // What a lane spans, and so what its 0 and 1 are: the song, as the DSP has
    // it (see audio/Automation.js).  No paging here even for a song with no
    // end -- a lane's shape is fixed to its span, so the view has to be too.
    span() {return this.$root.songLength || NO_END},


    view() {
      return {
        timed: this.$root.timedLength,
        bpm:   this.$root.bpm || 120,
        beats: barBeats(this.$root.timeSig),
        start: 0,
        end:   this.span,
      }
    },


    loop() {
      return {on: this.$root.loop, start: this.$root.loopStart,
        end: this.$root.loopEnd}
    },


    // The same region and cursor as fractions of the span, which is what a lane
    // is drawn in
    laneLoop() {
      return {on: this.loop.on, start: this.loop.start / this.span,
        end: this.loop.end / this.span}
    },


    hoverT() {
      return this.hoverPos == null ? null : this.hoverPos / this.span
    },


    playheads() {
      return [{value: clamp(this.$root.pos / this.span, 0, 1), vo: 0, live: true}]
    },


    // Bar lines down every lane, so a point can be put on a bar by eye.  Beat
    // lines too while they are far enough apart to read as lines.
    gridLines() {
      const v    = this.view
      const span = this.span
      const per  = unitsPerBar(v)
      const beat = unitsPerBeat(v)
      const {step, bars, beats} = ticks(v, this.width)
      const out  = []

      for (let b = 0; b * per <= span; b++) {
        const major = !(b % step)
        if (major || bars) out.push({t: b * per / span, major})
        if (!beats) continue

        for (let i = 1; i < v.beats; i++)
          out.push({t: (b * v.beats + i) * beat / span})
      }

      return out
    },


    // Bars, since that is what the ruler shows and what a lane is read against
    snapTo() {return t => snapPos(this.view, t * this.span) / this.span},


    // The cursor, or the play head when there is none
    readout() {
      const at = this.hoverPos ?? this.$root.pos
      return `${fmtBar(this.view, at)}   ${fmtTime(secondsAt(this.view, at))}`
    },
  },


  methods: {
    open() {return this.$refs.dialog.open()},


    points(i) {return this.comp.data?.curves?.[i]?.points ?? FLAT},
    label(i)  {return this.comp.data?.labels?.[i] ?? ''},


    // A lane's bag, detached from Vue's proxies so it can go to the worker.
    // Undefined for a lane that has never been drawn on -- which is why edits
    // replace the whole bag: a patch op cannot create one on the way past (see
    // engine/Patch.js), and `curves` starts empty.
    bag(i) {
      const at = this.comp.data?.curves?.[i]
      return at == undefined ? undefined : JSON.parse(JSON.stringify(at))
    },


    edit(patch, inverse, desc) {
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse, desc})
    },


    setLabel(i, text) {
      const prev = this.label(i)
      if (prev === text) return
      this.edit([['set', ['data', 'labels', i], text]],
        [['set', ['data', 'labels', i], prev]], 'name lane')
    },


    // Committed edit: the lane's whole bag (see bag)
    onChange(i, pts) {
      const prev = this.bag(i)
      this.edit([['set', ['data', 'curves', i], {...prev, points: pts}]],
        [['set', ['data', 'curves', i], prev]], 'edit lane')
    },


    // Live worker-only shape while dragging (no undo entry)
    onPreview(i, pts) {
      this.$root.engine?.previewEdit(this.compID,
        [['set', ['data', 'curves', i], {...this.bag(i), points: pts}]],
        this.port)
    },


    // The loop region is the project's, so editing it here is editing it in the
    // toolbar.  Live while dragging; stored once, when it is let go.
    onLoop(r) {this.$root.setLoop(r.start, r.end, this.$root.loop, false)},
    onCommit() {this.$root.setLoop(this.$root.loopStart, this.$root.loopEnd)},


    // An editor pref on the component (undoable, survives reload)
    setData(key, value, desc = key) {
      const prev = this.comp.data?.[key]
      if (prev === value) return
      this.edit([['set', ['data', key], value]],
        [['set', ['data', key], prev]], desc)
    },


    setSnap(on) {this.setData('snap', on)},


    // Vertical zoom, `dir` notches up or down.  The height moves at once so the
    // wheel feels live, and one edit lands when it settles -- otherwise a single
    // gesture would fill the undo stack with a step per notch.
    zoom(dir) {
      const h = clampH(dir < 0 ? this.laneH / STEP : this.laneH * STEP)
      this.zoomH = h
      clearTimeout(this._zoomT)

      this._zoomT = setTimeout(() => {
        this.zoomH = null
        this.setData('laneH', h, 'lane height')
      }, 350)
    },


    zoomOut() {this.zoom(-1)},
    zoomIn()  {this.zoom(1)},


    // Ctrl/Cmd-wheel zooms; a plain wheel scrolls the stack as it always did
    onWheel(e) {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      this.zoom(e.deltaY < 0 ? 1 : -1)
    },


    resetLane() {this.onChange(this.sel, FLAT.map(p => ({...p})))},


    // What a library curve replaces on the selected lane (see mediaHolder)
    async mediaData(uri) {
      try {
        const {points} = await registry.json(uri)
        return points?.length ? {points} : null

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },
  },
}
</script>


<template lang="pug">
Dialog.automation-dialog(ref="dialog")
  template(#header)
    h2
      .fa.fa-sliders
      span {{name}}
    .md-tools
      i.fa.fa-folder-open(@click="browsing = true",
        :title="`Browse the library for lane ${sel + 1}`")
      i.fa.fa-floppy-o(@click="saveToLibrary",
        :title="`Save lane ${sel + 1} to the library`")

  .auto-bar
    button(:class="{on: snap}", @click="setSnap(!snap)",
      title="Snap to bars") snap
    button(@click="resetLane", :title="`Clear lane ${sel + 1}`") Reset lane
    button.zoom(@click="zoomOut", :disabled="!canShrink",
      title="Shorter lanes (Ctrl-wheel)")
      .fa.fa-search-minus
    button.zoom(@click="zoomIn", :disabled="!canGrow",
      title="Taller lanes (Ctrl-wheel)")
      .fa.fa-search-plus
    .auto-sep
    .auto-readout {{readout}}

  .auto-grid(ref="grid", @wheel="onWheel",
    :style="{gridAutoRows: laneH + 'px', rowGap: gap + 'px'}")
    .auto-corner
    .auto-ruler
      TimeRuler(:view="view", :pos="$root.pos", :loop="loop", :hover="hoverPos",
        @seek="$root.seek($event)", @hover="hoverPos = $event",
        @loop="onLoop", @commit="onCommit")

    template(v-for="i in lanes", :key="i")
      .auto-label(:class="{on: sel == i - 1}", @pointerdown="sel = i - 1")
        input(:value="label(i - 1)", :placeholder="`${i}`",
          @change="setLabel(i - 1, $event.target.value)")
      .auto-lane(@pointerdown="sel = i - 1")
        CurveEditor(:points="points(i - 1)", :bare="true", :margins="margins",
          :handles="0.5",
          :gridLines="gridLines", :snapTo="snapTo", :snap="snap",
          :loop="laneLoop", :hoverT="hoverT", :playheads="playheads",
          :defaultPoints="flat",
          @hover="hoverPos = $event == null ? null : $event * span",
          @preview="onPreview(i - 1, $event)",
          @change="onChange(i - 1, $event)")

  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.automation-dialog
  width 88vw
  max-width none
  height 76vh
  max-height none

  .dialog-content
    display flex
    flex-direction column
    padding 0
    overflow hidden

  .auto-bar
    display flex
    align-items center
    gap 6px
    padding 4px 8px
    background #111
    border-bottom 1px solid #333

    button
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 2px 8px
      font-size 12px
      cursor pointer

      &:hover
        background #3a3a3a

      &.on
        background #00ccff
        color #000
        border-color #00ccff

    .auto-sep
      flex 1

    .auto-readout
      font-family monospace
      font-size 11px
      color #aaa

  // One column of labels and one of lanes, so every lane and the ruler above
  // them land on exactly the same x
  .auto-grid
    flex 1
    min-height 0
    display grid
    grid-template-columns 7em 1fr
    grid-template-rows 30px         // the shared ruler; lanes are what they are
    align-content start             // ...so they do not stretch to fill
    overflow-y auto
    background #000                 // what the gap between lanes shows

  .auto-corner, .auto-ruler
    height 30px

  .auto-ruler
    border-bottom 1px solid #333

  .auto-corner
    border-right 1px solid #333

  .auto-label
    display flex
    align-items center
    padding 0 4px
    border-right 1px solid #333
    border-top 1px solid #222
    background #141414
    cursor pointer

    &.on
      background #1d2530

    input
      width 100%
      background transparent
      border 0
      color #ccc
      font-size 11px
      outline none

  .auto-lane
    border-top 1px solid #222
    min-height 0

    .curve-editor
      height 100%
</style>
