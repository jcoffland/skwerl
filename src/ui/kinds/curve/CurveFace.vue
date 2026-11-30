<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import {timeWarp}    from '../../../algo/CurveShape.js'
import registry      from '../../../engine/MediaRegistry.js'
import {docPoints}   from '../../../engine/frameDoc.js'
import CurveCanvas   from './CurveCanvas.vue'
import liveInputs    from '../../liveInputs.js'
import prefs         from '../../editor/prefs.js'
import mediaHolder   from '../../mediaHolder.js'
import elBox         from '../../elBox.js'
import stateSub      from '../../stateSub.js'
import viewTools     from '../../panelTools.js'
import {marksOf}     from '../../voiceValues.js'
import {destFmt, destOf} from '../../portDests.js'
import {voicePen, elHue} from '../../voiceColor.js'
import {elValue}     from '../../../components/uiElement.js'
import {drawClip}    from '../index.js'
import {fitCanvas, Scene, rescaling} from '../../Canvas.js'
import T             from '../../theme.js'


// The `curve` face element: the shape, and nothing about the component around
// it.  A thumbnail in a grid cell, the curve editor wherever there is room for
// one (see CurveCanvas) -- in the bottom panel, or on a grid component made big enough
// (see elBox.js).  Editor `change` events become undoable `edit` commands;
// `preview` events drive live worker audio during a drag.
//
// The timing controls are NOT here: they belong to the component, which is
// what a panel is a panel for, and a Map has none of them at all.  Its panel
// puts them around this (see panels/Curve.vue).
//
// The element says where its shape lives (see uiElement.elValue).  A lane of a
// Lanes is drawn by a face of its own (see ui/lanes/LanesFace.vue).
export default {
  name:       'CurveFace',
  panel:      true,             // worth a panel of its own (see panels/index.js)
  panelIcon:  'fa-line-chart',
  components: {CurveCanvas},
  mixins:     [liveInputs, mediaHolder, prefs, elBox, viewTools, stateSub,
    rescaling()],
  prefsKind:  'curve',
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
    bipolarOn()   {this.draw()},
    logTime()     {this.draw()},
    // Per-frame: blit the cached shape and draw the heads over it
    playheads()   {this.paint()},
  },


  mounted() {this.draw()},


  computed: {
    name()            {return this.comp.name || 'Curve'},
    // The phosphor the face element asked for (see voiceColor.js): a Map reads
    // gold where a Curve reads green
    hue()             {return elHue(this.ui)},
    data()            {return elValue(this.comp, this.ui)},
    // The shape, rendered from the document that IS the shape: frame 0, which is
    // a copy where it was drawn and a fit where it was authored as bars or as
    // an expression (see engine/frameDoc.docPoints)
    points() {return this.data ? docPoints(this.data) : []},
    // Where each sounding voice's head is, the newest last (see voiceValues)
    playheads() {return marksOf(this.heads)},

    // Whether the shape is read against a CLOCK.  Map draws the same kind of
    // curve but reads it against the signal itself, so it has no time base, no
    // rate and no play mode -- and the toolbar has to leave those out rather
    // than hand a KnobCtrl an undefined port.
    timed()           {return !!this.leaf.inputs?.timebase},
    timebaseChoices() {return this.leaf.inputs.timebase?.choices ?? []},
    timebase() {return this.leaf.inputs.timebase?.value ?? this.timebaseChoices[0]},
    rateVal()         {return this.live('rate', 1)},
    // No bipolar switch on the component means there is nothing to be bipolar
    // about
    // What the y axis is worth where `env` goes: a curve is drawn over 0..1
    // whatever it drives, so the axis can only say 0..1 until it is told (see
    // ui/portDests.js).  Null where it drives nothing, which is the old axis.
    envFmt() {return destFmt(this.compID, this.ui, 'env', this.$fmts)},


    // ...and what to call it, where the name is not already the shape's own
    envName() {return destOf(this.compID, this.ui, 'env')?.label},


    bipolarOn() {
      return !!this.leaf.inputs?.bipolar && 0.5 < this.live('bipolar', 1)
    },
    // An editor pref: the axis, the snap and the grid say how the curve is
    // WORKED ON and nothing about its shape, so they persist without an undo
    // entry (see ui/editor/prefs.js)
    logTime()         {return this.prefs.logTime ?? false},
    snap()            {return this.prefs.snap ?? true},
    gridDiv()         {return this.prefs.gridDiv ?? 16},


    // The library pair, published to whatever toolbar is above -- which is the
    // one the panel already has, so a Curve gets an Open where a Wavetable has
    // one (Joseph, 2026-09-02).  Only where there is a component to load into.
    tools() {
      if (!this.roomy || !this.compID) return []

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
      if (!this.timed) return ''

      const r = this.rateVal
      return this.timebase == 'Hz' ?
        `${r.toFixed(2)} Hz` : `${this.timebase} × ${r.toFixed(2)}`
    },
  },


  methods: {
    // Where the shape LIVES, and in what form: the one-frame document a Curve
    // and a Map store.  A drag writes a DRAWN frame, which is what dragging an
    // expression curve in the panel does to it too (see frameDoc.asKind) --
    // there is no polyline that stands for an equation.
    //
    // The whole `frames` array rather than entry 0: an array a patch can invert
    // whole, where an index that may not exist yet has nothing to put back (see
    // uiElement.elListPath).
    shapePath() {return [...this.dataPath(), 'frames']},
    shapeOf(points) {return [{kind: 'spline', points}]},


    // What the stored shape was, for an inverse.  The DOCUMENT and not the
    // render of it: a polyline on the undo stack is the same cache as a polyline
    // in the file, and it drifts the same way (Joseph, 2026-09-05).
    shapeWas() {
      const at = this.data?.frames
      return at ? JSON.parse(JSON.stringify(at)) : null
    },


    // Committed edit: replace the whole shape (few points; keeps undo simple)
    onChange({points, desc = 'edit curve'}) {
      const at = this.shapePath()
      this.hostEdit([['set', at, this.shapeOf(points)]],
        [['set', at, this.shapeWas()]], desc)
    },


    // What a library curve replaces (see mediaHolder): the shape, and nothing
    // else -- the timing is the patch's, not the file's.
    //
    // Its FRAMES where the file has them -- a curve file, or a wavetable set's
    // first item -- so a curve authored as an expression arrives as one and can
    // go on being edited as one; its polyline otherwise, which is what an older
    // file and a foreign writer carry.
    async mediaData(uri) {
      try {
        const file = await registry.json(uri)
        const {frames, points} = file.items?.[0] ?? file
        if (frames?.length) return {frames}

        return points?.length ? {frames: this.shapeOf(points)} : null

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    // Live, worker-only shape while dragging (no undo entry)
    onPreview(points) {
      this.hostPreview([['set', this.shapePath(), this.shapeOf(points)]])
    },


    onMessage(msg) {this.heads = msg.data},


    // Rebuild the cached shape, then paint it plus the playhead.  Runs only
    // when the curve changes -- NOT on every playhead frame.
    draw() {
      const c = this.$refs.preview
      if (!c) return
      // Drawn in CSS px on a bitmap at the display's resolution, `w` by `h`
      // (see ui/Canvas.fitCanvas)
      const {w, h, scale} = fitCanvas(c)
      if (!w || !h) return

      this.scale = scale
      this.cw    = w
      this.ch    = h

      this.scene ??= new Scene
      this.renderScene(this.scene.begin(c, this.scale).ctx, w, h)
      this.paint()
    },


    // Blit the cached shape, then overlay the progress line.  Cheap enough to
    // run every update frame.
    paint() {
      const c = this.$refs.preview
      if (!c?.width || this.scene?.el.width != c.width) return
      const ctx = c.getContext('2d')
      this.scene.blit(ctx)
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      // One line per voice, each at its own head: every voice runs the curve on
      // its own gate, so a chord is several notes at several points in it
      for (const m of this.playheads) {
        const t = this.logTime ? timeWarp(m.value) : m.value
        const x = Math.round(t * this.cw) + 0.5

        voicePen(ctx, m.vo, m.live, this.hue)
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, this.ch)
        ctx.stroke()
      }
    },


    renderScene(ctx, w, h) {
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = T.face
      ctx.fillRect(0, 0, w, h)

      if (this.bipolarOn) {
        ctx.strokeStyle = T.faceZero
        ctx.beginPath()
        ctx.moveTo(0, h / 2)
        ctx.lineTo(w, h / 2)
        ctx.stroke()
      }

      if (!this.points.length) return

      // The shape, drawn by the curve painter every clip is drawn by, with this
      // element's own hue -- which is the whole of how its face was coloured
      this._ys = drawClip(ctx, {points: this.points}, {x: 0, y: 1, w, h: h - 2},
        {hue: this.hue, bipolar: this.bipolarOn, logTime: this.logTime,
          buf: this._ys})
    },
  },
}
</script>


<template lang="pug">
.curve.el-stack
  //- With room, the editor itself -- the same one the panel and the Lanes
  //- editor use.  The library pair goes at the far end of its bar: the shape is
  //- what this element owns, so loading and saving one belongs here, and the
  //- timing controls do not (see panels/Curve.vue).
  CurveCanvas(v-if="roomy", :points="points", :hue="hue",
    :bipolar="bipolarOn", :scaleLabel="scaleLabel", :timed="timed",
    :valueFmt="envFmt",
    :playheads="playheads",
    :logTime="logTime", @update:logTime="v => setPref('logTime', v)",
    :snap="snap", @update:snap="v => setPref('snap', v)",
    :gridDiv="gridDiv", @update:gridDiv="v => setPref('gridDiv', v)",
    @preview="onPreview", @change="onChange")

  template(v-else)
    canvas.curve-preview(ref="preview", title="Click to edit")
    //- On the FACE, where there is no toolbar to put it on -- the same folder in
    //- the same corner a wavetable and a sample plot carry (see Wavetable3D,
    //- SampleFace).  In a panel it is a toolbar tool instead (see `tools`),
    //- and it is the same gallery either way.
    //-
    //- OPEN alone (Joseph, 2026-09-02): loading is a thing you do while looking
    //- at a component, and saving is a thing you do having finished editing one
    //- -- which is in the panel, where the disk is.
    .cv-tools(v-if="compID", @pointerdown.stop)
      i.fa.fa-folder-open(title="Open a curve from the library",
        @click.stop="browsing = 'open'")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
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
  background var(--face)

  > .curve-canvas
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
      color var(--face-tool)
      cursor pointer
      text-shadow 0 0 3px var(--face-tool-shadow)

      &:hover
        color var(--face-tool-hot)

</style>
