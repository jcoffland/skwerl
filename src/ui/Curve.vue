<script>
import {sampleCurve, timeWarp, timeUnwarp} from '../algo/CurveShape.js'
import registry      from '../engine/MediaRegistry.js'
import {docPoints}   from '../engine/frameDoc.js'
import LaneView      from './LaneView.vue'
import liveInputs    from './liveInputs.js'
import mediaHolder   from './mediaHolder.js'
import elBox         from './elBox.js'
import stateSub      from './stateSub.js'
import viewTools     from './panelTools.js'
import {marksOf}     from './voiceValues.js'
import {destFmt, destOf} from './portDests.js'
import {voicePen, soloColor, elHue} from './voiceColor.js'
import {elValue}     from '../components/uiElement.js'
import {sortClips} from '../engine/clips.js'
import {bagKey}      from '../engine/MediaResolve.js'
import {barBeats}    from '../engine/MusicalTime.js'
import {Lane, sampleBuf} from './curveLane.js'
import {paintOf, clipSpec} from './clipPaint.js'
import {paintPlot}   from './curvePaint.js'

// The whole of a clip's axis across its rect, and 0..1 up it: the face has no
// zoom of its own (see LaneView, which has the same window when it does not own
// its view)
const FULL = {t0: 0, t1: 1, v0: 0, v1: 1}
import {clamp}       from '../engine/transport.js'


// The `curve` face element: the shape, and nothing about the component around
// it.  A thumbnail in a grid cell, the reusable LaneView wherever there is
// room for one -- in the bottom panel, or on a grid component made big enough
// (see elBox.js).  Editor `change` events become undoable `edit` commands;
// `preview` events drive live worker audio during a drag.
//
// The timing controls are NOT here: they belong to the component, which is
// what a panel is a panel for, and a Map has none of them at all.  Its panel
// puts them around this (see panels/Curve.vue).
//
// The element says where its shape lives (see uiElement.elValue), so the same
// view draws a Curve's own and one lane of an Automation.  A lane declares
// `song`: it runs on the transport rather than on a play head of its own, and
// its whole stack is edited together (see components/LanesEditor.vue).
export default {
  name:       'Curve',
  panel:      true,             // worth a panel of its own (see panels/index.js)
  panelIcon:  'fa-line-chart',
  components: {LaneView},
  mixins:     [liveInputs, mediaHolder, elBox, viewTools, stateSub],
  liveInputs: ['rate', 'bipolar'],
  mediaKind:  'curve',
  mediaType:  'Curve',


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {heads: null}},   // one head per voice


  // Where its tools go on the bar above (see ui/panelTools.js).  After the
  // curve editor's own, since these act on the whole SHAPE -- loading one,
  // saving one -- where those are what is being edited.
  toolKey: '00:curve-media',


  watch: {
    data:         {handler() {this.draw()}, deep: true},
    // The whole LANE, not just the clip this element addresses: the face draws
    // every clip on it, so a change to any of them is a redraw -- and so is the
    // song's length, which is what they are placed against (see faceBars)
    clips:        {handler() {this.draw()}, deep: true},
    faceBars()    {this.draw()},
    lanes()       {this.draw()},
    bipolarOn()   {this.draw()},
    logTime()     {this.draw()},
    // Per-frame: blit the cached shape and draw the heads over it.  Watched on
    // the marks rather than on `heads`, since a lane's come from the transport
    // and never touch it.
    playheads()   {this.paint()},
  },


  mounted() {this.draw()},


  computed: {
    name()            {return this.comp.name || 'Curve'},
    // The phosphor the face element asked for (see voiceColor.js): a Map reads
    // gold where a Curve and an Automation lane read cyan
    hue()             {return elHue(this.ui)},
    data()            {return elValue(this.comp, this.ui)},
    // The shape, rendered from the document that IS the shape.  A lane keeps its
    // polyline (an Automation stores no document); everything else renders frame
    // 0, which is a copy where it was drawn and a fit where it was authored as
    // bars or as an expression (see engine/frameDoc.docPoints).
    points() {
      if (this.song) return this.data?.points ?? []
      return this.data ? docPoints(this.data) : []
    },
    // Where each sounding voice's head is, the newest last (see voiceValues).
    // An Automation lane has no head of its own -- it runs over its own number
    // of bars on the transport -- so that one shows the song's position in the
    // lane's length instead.  Clamped: the whole shape is on this preview
    // whatever its length, so there is nowhere off the end to put the line.
    playheads() {
      if (!this.ui.song) return marksOf(this.heads)

      // An Automation lane reads against the SONG: the face shows the whole
      // arrangement with the lane's clips placed on it, so the head is where
      // the transport is in that (see clips)
      return [{value: clamp(this.$root.posBars / this.faceBars, 0, 1),
        vo: 0, live: true}]
    },


    // What the face spans, in bars: the song, or far enough to show a clip that
    // runs past its end -- shortening the song must not hide what is drawn
    faceBars() {
      const song = this.$root.songBars || 1
      return Math.max(song, ...this.clips.map(c => c.at + c.len), 1)
    },


    // The lane's clips.  The element addresses ONE of them -- that is what a
    // load, a save and a drop act on -- but what it DRAWS is the whole lane, so
    // this reads the list the element's own path sits in (see
    // audio/Automation.LANE_UI and uiElement.elPath).
    clips() {
      if (!this.song) return []

      const list = elValue(this.comp, {data: this.ui.data})
      return sortClips((list ?? []).filter(c => c && 0 < c.len))
    },
    // One lane, filling its box, with the room for Bezier handles that a stacked
    // one has not (see ui/LaneView.vue).
    //
    // The heads are NOT in here.  This is watched deeply, and they arrive every
    // frame while anything sounds -- so a head in the spec is a full rebuild of
    // the picture 47 times a second.  They go down as their own prop, which is
    // the cheap repaint path (see ui/LaneView.paint).
    lanes() {
      if (!this.song) return [{points: this.points, bezier: true}]

      // A lane of clips: one entry each, placed on the song's own axis, and
      // each drawn by ITS KIND -- a sample as its audio, a pattern as its notes
      // -- exactly as the panel draws it, at a few dozen pixels (see
      // ui/clipPaint.clipSpec, components/LanesEditor.laneSpecs).
      //
      // A computed and not worked out in the draw: a sample's picture is the
      // audio that went to the DSP, which arrives after the clip does, and
      // reading it here is what redraws the face when it lands (see
      // MediaResolve.sentPeaks).
      const total = this.faceBars
      const opts  = {beats: barBeats(this.$root.timeSig), bpm: this.$root.bpm,
        rate: this.$root.engine?.ctx?.sampleRate ?? 48000}

      return this.clips.map(c => ({
        ...clipSpec(c, {...opts, key: bagKey(this.compID, c)}), row: 0,
        span: {start: c.at / total, end: (c.at + c.len) / total}}))
    },


    // Whether the shape is read against a CLOCK.  Map draws the same kind of
    // curve but reads it against the signal itself, so it has no time base, no
    // rate and no play mode -- and the toolbar has to leave those out rather
    // than hand a KnobCtrl an undefined port.
    timed()           {return !!this.leaf.inputs?.timebase},
    timebaseChoices() {return this.leaf.inputs.timebase?.choices ?? []},
    timebase() {return this.leaf.inputs.timebase?.value ?? this.timebaseChoices[0]},
    rateVal()         {return this.live('rate', 1)},
    // No bipolar switch on the component means there is nothing to be bipolar
    // about: an Automation lane is 0..1 and is drawn from the bottom
    // What the y axis is worth where `env` goes: a curve is drawn over 0..1
    // whatever it drives, so the axis can only say 0..1 until it is told (see
    // ui/portDests.js).  Null where it drives nothing, which is the old axis.
    envFmt() {return destFmt(this.compID, this.ui, 'env', this.$fmts)},


    // ...and what to call it, where the name is not already the shape's own
    envName() {return destOf(this.compID, this.ui, 'env')?.label},


    bipolarOn() {
      return !!this.leaf.inputs?.bipolar && 0.5 < this.live('bipolar', 1)
    },
    // Persisted editor prefs (config.data)
    // An Automation lane: on the song's own axis, and edited with its siblings
    song()            {return !!this.ui.song},
    logTime()         {return this.data?.logTime ?? false},
    snap()            {return this.data?.snap ?? true},
    gridDiv()         {return this.data?.gridDiv ?? 16},


    // The library pair, published to whatever toolbar is above -- which is the
    // one the panel already has, so a Curve gets an Open where a Wavetable has
    // one (Joseph, 2026-09-02).  Only where there is a component to load into,
    // and never for an Automation lane: its shape is one of a stack the dialog
    // saves together.
    tools() {
      if (!this.roomy || !this.compID || this.song) return []

      return [
        // First on the bar, ahead of Undo and Redo, wherever this view is
        // drawn -- the leading run is reserved for it (see ui/PanelTools.vue).
        // No separator: it opens the bar rather than closing it.
        {key: 'open', icon: 'folder-open',
          title: 'Open a curve from the library',
          act: () => this.browsing = 'open'},
        {key: 'save', icon: 'floppy-o',
          title: 'Save this curve to the library',
          act: () => this.saveToLibrary()},
      ]
    },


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
    // An editor pref: the axis, the snap and the grid say how the curve is
    // WORKED ON and nothing about its shape, so they persist without an undo
    // entry (see ui/editHost.js)
    setData(key, value) {
      this.hostSetAt([...this.dataPath(), key], value, this.data?.[key], key)
    },


    // Where the shape LIVES, and in what form.  A Curve and a Map store the
    // one-frame document; an Automation lane stores the polyline, since a lane
    // has no document (see audio/Automation.js).  A drag writes a DRAWN frame,
    // which is what dragging an expression curve in the panel does to it too
    // (see frameDoc.asKind) -- there is no polyline that stands for an equation.
    //
    // The whole `frames` array rather than entry 0: an array a patch can invert
    // whole, where an index that may not exist yet has nothing to put back (see
    // uiElement.elListPath).
    shapePath() {return [...this.dataPath(), this.song ? 'points' : 'frames']},
    shapeOf(points) {return this.song ? points : [{kind: 'spline', points}]},


    // What the stored shape was, for an inverse.  The DOCUMENT and not the
    // render of it: a polyline on the undo stack is the same cache as a polyline
    // in the file, and it drifts the same way (Joseph, 2026-09-05).
    shapeWas() {
      const at = this.song ? this.data?.points : this.data?.frames
      return at ? JSON.parse(JSON.stringify(at)) : null
    },


    // Committed edit: replace the whole shape (few points; keeps undo simple)
    // One lane, so one entry: the view reports every lane an edit touched,
    // which is what makes a cross-lane edit a single undo step in a stack (see
    // ui/LaneView.commitAll)
    onChange([{points}], desc = 'edit curve') {
      const at = this.shapePath()
      this.hostEdit([['set', at, this.shapeOf(points)]],
        [['set', at, this.shapeWas()]], desc)
    },


    // What a library curve replaces (see mediaHolder): the shape, and nothing
    // else -- the timing is the patch's, not the file's.
    //
    // Its FRAMES where the file has them, so a curve authored as an expression
    // arrives as one and can go on being edited as one; its polyline otherwise,
    // which is what an older file and a foreign writer carry (see
    // frameDoc.docFile, which writes both for exactly that reason).
    async mediaData(uri) {
      try {
        const {frames, points} = await registry.json(uri)
        if (this.song) return points?.length ? {points} : null
        if (frames?.length) return {frames}

        return points?.length ? {frames: this.shapeOf(points)} : null

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    // Live, worker-only shape while dragging (no undo entry)
    onPreview([{points}]) {
      this.hostPreview([['set', this.shapePath(), this.shapeOf(points)]])
    },


    onMessage(msg) {this.heads = msg.data},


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

        voicePen(ctx, m.vo, m.live, this.hue)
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

      if (this.song) return this.renderClips(ctx, w, h)

      const pts = this.points
      if (!pts.length) return

      const yOf   = v => (1 - v) * (h - 2) + 1
      const yBase = yOf(this.bipolarOn ? 0.5 : 0)
      const tAt   = px => this.logTime ? timeUnwarp(px / w) : px / w
      const vAt   = px => sampleCurve(pts, tAt(px))

      // Filled area between the curve and zero
      ctx.beginPath()
      ctx.moveTo(0, yBase)
      for (let px = 0; px <= w; px++) ctx.lineTo(px, yOf(vAt(px)))
      ctx.lineTo(w, yBase)
      ctx.closePath()
      ctx.fillStyle = soloColor(this.hue, 0.18)
      ctx.fill()

      ctx.strokeStyle = soloColor(this.hue)
      ctx.lineWidth   = 1.5
      ctx.lineJoin    = 'round'
      ctx.beginPath()
      for (let px = 0; px <= w; px++) {
        const y = yOf(vAt(px))
        if (px) ctx.lineTo(px, y)
        else ctx.moveTo(px, y)
      }
      ctx.stroke()
    },


    // A lane: every clip where it sits on the song, each drawn by its KIND's
    // painter -- the same call the panel makes, into a rect of the face -- and
    // NOTHING between them.  This used to sample the lane's curve value across
    // the whole song, which is Automation's picture: a sample or a pattern has
    // no curve, so it drew as a line along the bottom, and a gap drew as the
    // value held over it (Joseph, 2026-09-23).
    renderClips(ctx, w, h) {
      for (const s of this.lanes) {
        const x0   = Math.round(s.span.start * w)
        const x1   = Math.round(s.span.end * w)
        const rect = {x: x0, y: 1, w: Math.max(1, x1 - x0), h: h - 2}
        const lane = new Lane({rect, view: FULL, axis: s.axis, points: s.points,
          notes: s.notes, seq: s.seq, peaks: s.peaks, beats: s.beats,
          repeat: s.repeat, loop: s.loop})

        // Behind it, the plot's own grey -- the panel's, by the panel's call --
        // so a clip reads as a block against the black between clips
        paintPlot(ctx, {x: rect.x, y: 0, w: rect.w, h})

        ctx.save()
        ctx.beginPath()
        ctx.rect(rect.x, 0, rect.w, h)
        ctx.clip()

        const paint = paintOf(s.kind)
        const arg   = {lane, rect, hue: this.hue, bipolar: this.bipolarOn}

        this._ys = sampleBuf(rect.w, this._ys)
        paint.body(ctx, {...arg, buf: this._ys, beats: s.beats})

        // ...and what is at its own t, once per repetition -- a note clip's
        // notes, a sequence's steps.  Not its `handles`: nothing is grabbed on
        // a face (see ui/clipPaint.ClipPaint)
        const first = lane.xOf(0)

        for (const k of lane.repeat ? lane.reps(2) : [0]) {
          ctx.save()
          if (k) ctx.translate(lane.xOf(k) - first, 0)
          paint.overlay(ctx, arg)
          ctx.restore()
        }

        ctx.restore()
      }
    },
  },
}
</script>


<template lang="pug">
.curve.el-stack
  //- With room, the editor itself -- the same one the panel and the Automation
  //- stack use.  The library pair goes at the far end of its bar: the shape is
  //- what this element owns, so loading and saving one belongs here, and the
  //- timing controls do not (see panels/Curve.vue).
  LaneView(v-if="roomy", :lanes="lanes", ownsView, :hue="hue",
    :bipolar="bipolarOn", :name="envName ?? name", :scaleLabel="scaleLabel",
    :valueFmt="envFmt",
    :playheads="playheads",
    :logTime="logTime", @update:logTime="v => setData('logTime', v)",
    :snap="snap", @update:snap="v => setData('snap', v)",
    :gridDiv="gridDiv", @update:gridDiv="v => setData('gridDiv', v)",
    @preview="onPreview", @change="onChange")

  template(v-else)
    canvas.curve-preview(ref="preview", title="Click to edit")
    //- On the FACE, where there is no toolbar to put it on -- the same folder in
    //- the same corner a wavetable and a sample plot carry (see Wavetable3D,
    //- WaveformPlot).  In a panel it is a toolbar tool instead (see `tools`),
    //- and it is the same gallery either way.
    //-
    //- OPEN alone (Joseph, 2026-09-02): loading is a thing you do while looking
    //- at a component, and saving is a thing you do having finished editing one
    //- -- which is in the panel, where the disk is.
    .cv-tools(v-if="compID && !song", @pointerdown.stop)
      i.fa.fa-folder-open(title="Open a curve from the library",
        @click.stop="browsing = 'open'")

  MediaGallery(v-if="browsing && !song", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.curve
  display flex
  flex 1
  min-height 0
  min-width 0
  width 100%
  height 100%
  position relative
  background #000

  > .lane-view
    flex 1
    min-height 0
    min-width 0

  .curve-preview
    flex 1
    min-height 0
    height 100%
    width 100%
    display block
    cursor pointer

  // As a wavetable's, in the same corner and at the same size (see Wavetable3D)
  .cv-tools
    position absolute
    right 5px
    top 3px
    z-index 2
    display flex
    gap 10px

    i
      color #9cf
      cursor pointer
      text-shadow 0 0 3px #000

      &:hover
        color #fff

</style>
