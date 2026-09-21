<script>
import LaneView    from '../ui/LaneView.vue'
import PanelSteps  from '../ui/PanelSteps.vue'
import PanelTools  from '../ui/PanelTools.vue'
import PanelFile   from '../ui/PanelFile.vue'
import {makeTools} from '../ui/panelTools.js'
import mediaHolder from '../ui/mediaHolder.js'
import docEditor   from '../ui/docEditor.js'
import editorKeys  from '../ui/editorKeys.js'
import registry    from '../engine/MediaRegistry.js'
import {elValue, elDataPath} from './uiElement.js'
import {stripDest, fmtOf}    from '../ui/portDests.js'
import {PHOSPHOR}  from '../ui/voiceColor.js'
import {MIN_LEN, spanOf, offOf, clampClip, regionOf, regionTo}
  from '../engine/clips.js'
import {kindOf}    from '../engine/clipKinds.js'
import {MAX_BARS, barBeats} from '../engine/MusicalTime.js'
import {MARK_H, SB} from '../ui/curvePaint.js'
import {doublePoints, resizeCurve} from '../ui/curveEdit.js'

const FLAT = [{t: 0, v: 0}, {t: 1, v: 0}]

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const raw   = o => JSON.parse(JSON.stringify(o))


// ONE clip's curve, filling the panel.
//
// A separate view from the lane stack and not a mode of it (Joseph,
// 2026-09-19): the two edit different things over different axes and want
// different toolbars, and sharing one left every Automation control on the bar
// with no lanes under it to act on.  The panel shows whichever is being worked
// on (see ui/panels/Lanes.vue).
//
// What it draws is the shape over its OWN length -- 0..1 of the curve, labelled
// in the bars that is -- rather than a slice of the timeline.  So this is the
// place with room for Bezier handles, for a grid fine enough to aim at, and for
// the two lengths a clip has:
//
//   bars   how long the CURVE is, and so how often it repeats
//   len    how far the clip runs on the lane
//
// Both are editable here, which is the other half of why it is its own view:
// on the stack a clip's length is a drag and there is nowhere to type one.
export default {
  name:       'ClipEditor',
  components: {LaneView, PanelSteps, PanelTools, PanelFile},
  mixins:     [mediaHolder, editorKeys, docEditor],
  mediaKind:  'curve',
  mediaType:  'Curve',
  histMax:    100,

  provide() {return {editHost: this, panelTools: this.toolBar}},

  props: {
    compID: {type: String},
    comp:   {type: Object},
    lane:   {type: Number, default: 0},
    at:     {type: Number, default: 0},     // which clip on it

    // Where the clip lives, which the panel hands to every clip editor.  This
    // one addresses its own through `ui`, as every element view does; declared
    // so it does not fall through onto the root element as an attribute.
    clipAt: {type: Array, default: null},
  },

  emits: ['close'],


  computed: {
    toolBar() {return makeTools()},

    // The clip this is editing, addressed exactly as the stack addresses one
    // (see components/LanesEditor.clipUI).  `lane` is a SLOT here, not a
    // row: the stack resolves the one to the other when it opens this, so the
    // clip being edited cannot move under it when the lanes are reordered.
    ui()   {return {data: ['lanes', this.lane, 'clips'], index: this.at}},
    port() {return undefined},

    clip()   {return elValue(this.comp, this.ui)},

    // A clip is saved as a CURVE, and called what it is called.  The
    // component's name is the stack's, which is not this shape's.
    mediaFormat() {return 'curve'},
    mediaName()   {return this.clip?.name || 'unnamed'},
    points() {return this.clip?.points ?? FLAT},
    hue()    {return PHOSPHOR.cyan},

    // Its two lengths.  `bars` is the curve's own and `len` how far the clip
    // runs; apart, the shape repeats.
    bars()  {return 0 < this.clip?.bars ? this.clip.bars : (this.clip?.len ?? 1)},
    len()   {return 0 < this.clip?.len ? this.clip.len : this.bars},
    name() {return this.clip?.name || `Lane ${this.lane + 1}`},

    // Where the clip SITS, which is the other thing there was no way to set
    // from here: the stack has a drag for it and this had nothing at all
    start() {return this.clip?.at ?? 0},

    // Tighter than the default: the panel can be dragged down to 80px and the
    // stock margins spend 38 of them on axis labels, which leaves no curve at
    // all (see ui/LaneView.MARGINS)
    // ...with room at the TOP for the marker flags, which live in a gutter
    // above the plot so they never land on a point (see paintMarkers)
    // Wide enough on the left for a label in the destination's units, and deep
    // enough below for the scrollbar's reserved room AND the time labels under
    // it (see ui/LaneView.area, curvePaint.paintLabels)
    margins() {return {l: 44, r: 10, t: MARK_H + 2, b: SB + 15}},

    // How much of the curve plays before it starts over, in bars (see
    // engine/clips.spanOf)
    span() {return spanOf(this.clip ?? {bars: 1, len: 1})},


    // The CURVE, edge to edge, and nothing either side of it.
    //
    // It used to span the clip as well, padded -- which put a band of dead
    // space at each end AND made the view depend on the markers, so moving one
    // slid the whole picture under the pointer (Joseph, 2026-09-19).  The
    // region is a window INSIDE the curve now, so the curve is the whole
    // subject and the axis is fixed.
    axis() {return {start: 0, end: 1}},



    // One lane filling the box.  Bezier handles ON: this is the view with room
    // for them, which is the whole reason a lane in the stack has none.
    //
    // The axis runs over the whole extent rather than the curve alone, so a
    // shape that does not fill its clip -- or runs past it -- is drawn where it
    // actually falls and its markers with it.
    lanes() {return [{points: this.points, bezier: true, axis: this.axis}]},


    // TWO, and they are the PLAY REGION: the window into the curve that the
    // clip plays and repeats -- which is exactly the stretch of it you can see
    // on the lane.  Moving one changes what PLAYS and nothing else: not the
    // curve's length, not a point in it, and not the clip's size either.
    //
    // There were four -- these and a gold pair for the clip's own bounds -- and
    // the gold ones are gone (Joseph, 2026-09-19).  A clip's size is its edges
    // on the LANE; a second way to set it from in here was two controls over
    // one number, and moving one of these appeared to move the other pair.
    markers() {
      // In the CURVE's own t, which is what they bound: the region is a window
      // into the shape, so its markers live on the shape and not on the lane.
      // A curve's own unit IS 0..1 of itself, which is why the conversion these
      // read through looks like none at all here -- it is the same one a wave
      // editor's selection goes through in frames (see clips.regionOf).
      const {from, to} = this.clip ? regionOf(this.clip, this.units)
        : {from: 0, to: 1}

      // White: the curve is the coloured thing here, and a marker in the same
      // phosphor reads as part of it (Joseph, 2026-09-19)
      return [
        {id: 'rs', at: from, side: 'l', color: '#fff'},
        {id: 're', at: to,   side: 'r', color: '#fff'},
      ]
    },


    // How long this clip's content is in the units it is authored in, which is
    // the one thing that differs between the four kinds of region (see
    // clipKinds.ClipKind.units)
    units() {
      return kindOf(this.clip ?? {}).units(this.clip,
        {beats: barBeats(this.$root.timeSig)})
    },

    // --- the session (see ui/docEditor.js) ------------------------------------
    docBag()   {return this.comp.data},
    docStamp() {return JSON.stringify(this.clip ?? null).length},
    docDesc()  {return 'edit curve'},

    // Editor prefs, kept on the component as the stack's are
    snap()    {return this.comp.data?.snap ?? true},
    gridDiv() {return this.comp.data?.curveGrid ?? 16},

    // One BAR as a share of this axis, which is the whole curve.  `gridDiv` is
    // a note division and divides a bar, not the shape: on a 90-bar clip the
    // two differ by ninety, which is why 1/8 used to move a marker eleven bars
    // (Joseph, 2026-09-20).  See ui/curveLane.Lane.gridStep.
    gridBase() {return 0 < this.bars ? 1 / this.bars : 1},

    // ...and what that is worth in axis t, which is what a marker snaps to
    gridStep() {return this.gridBase / Math.max(1, this.gridDiv)},
    logTime() {return this.comp.data?.logTime ?? false},
  },


  methods: {
    path() {return elDataPath(this.comp, this.ui)},

    docOpen() {return raw(this.clip ?? null)},

    docExit(was) {
      const at = this.path()
      return {patch: [['set', at, raw(this.clip ?? null)]],
        inverse: [['set', at, was]]}
    },


    // The units the lane this clip drives reads in, which is what its values
    // are worth (see ui/portDests.js)
    valueFmt(v) {
      const fmt = fmtOf(stripDest(this.comp, this.compID, this.lane), this.$fmts)
      return fmt ? fmt(v) : v.toFixed(2)
    },


    // ...and the time axis in BARS, which is what 0..1 of this shape IS.  The
    // fraction said nothing a reader could act on.
    //
    // To as many places as the GRID can reach, so two labels a division apart
    // never round to the same text: 1/8 of a bar is 0.125, which two decimals
    // cannot tell from 1/16.  The unary + drops what that leaves trailing, so a
    // whole bar still reads as one (Joseph, 2026-09-20).
    //
    // The whole curve decides whether it counts in bars or in beats, not the
    // label -- deciding per label made the first one on a 90-bar clip read in
    // beats and the rest in bars.
    timeFmt(t) {
      const b = this.bars * t
      if (this.bars < 1) return `${+(b * 4).toFixed(2)}b`

      return `${+b.toFixed(Math.ceil(Math.log2(Math.max(1, this.gridDiv))))}`
    },


    set(next, desc) {
      const at = this.path()
      this.hostEdit([['set', at, next]], [['set', at, raw(this.clip)]], desc)
    },


    onChange(list) {
      if (list.length) this.set({...raw(this.clip), points: list[0].points},
        'edit curve')
    },


    onPreview(list) {
      if (list.length)
        this.hostPreview([['set', this.path(),
          {...raw(this.clip), points: list[0].points}]])
    },


    // A marker let go.  `at` is in the curve's own t, and the two of them are
    // the PLAY REGION: where in the curve the clip starts, and how much of it
    // goes by before it starts over.
    //
    // `off` and `span`, and NOTHING else.  Not the curve -- its length and its
    // points are untouched -- and not the clip, which is as long on the lane as
    // it was (Joseph, 2026-09-19).  A region shorter than the clip simply
    // repeats more often inside it.
    onMarker({id, at, live}) {
      const c = this.clip
      if (!c || live) return              // live is the view's own preview

      // The edge that moved, against the one that did not -- in the CONTENT's
      // own units, whatever they are, so the clamping reads the same for a
      // curve's t as it does for a wave editor's frames
      const u    = this.units
      const was  = regionOf(c, u)
      const thin = MIN_LEN / this.bars * u        // the shortest region there is
      const b    = clamp(at * u, 0, u)

      const next = id == 'rs'
        ? {from: Math.min(b, was.to - thin), to: was.to}
        : {from: was.from, to: Math.max(b, was.from + thin)}

      this.set({...raw(c), ...regionTo(c, next, u)},
        id == 'rs' ? 'region start' : 'region end')
    },



    // The curve again after itself, in twice the time: the shape is unchanged
    // where it already played and the repeat boundary moves out to make room
    // for the copy.  Which is what doubling has to mean for a thing that
    // repeats -- doubling `bars` alone would halve its rate.
    double() {
      const c = this.clip
      if (!c) return

      this.set({...raw(c), bars: Math.min(MAX_BARS, this.bars * 2),
        points: doublePoints(this.points)}, 'double curve')
    },


    // A different LENGTH for the curve, in the two ways that can mean (Joseph,
    // 2026-09-20).  The tick decides which:
    //
    //   scaled     the shape stretches with it -- the same curve, faster or
    //              slower
    //   otherwise  the shape stays where it is in time: room added at the end
    //              is silent, and room taken away is chopped off
    //
    // The clip is not touched either way.  A shorter curve simply repeats more
    // often inside it.
    async resize() {
      const c = this.clip
      if (!c) return

      const got = await this.$root.prompt(
        {title: 'Curve length', label: 'Bars', value: `${+this.bars.toFixed(3)}`,
          check: 'Scale', checked: false})

      const bars = clamp(+got?.value, MIN_LEN, MAX_BARS)
      if (!got || !(0 < bars) || bars == this.bars) return

      const next = {...raw(c), bars,
        points: resizeCurve(this.points, this.bars, bars, got.checked)}

      // The region is a window into the curve, so it moves with what it is a
      // window INTO: stretched with the shape when the shape stretches, and
      // otherwise left where it is in time.  `clampClip` is what holds it
      // inside the new length -- the one rule, rather than a second copy of it
      // here that clamped the START first and squeezed the span to a 64th of a
      // bar, which reads as one held value (Joseph, 2026-09-20).
      const k = got.checked ? bars / this.bars : 1

      if (c.span) next.span = c.span * k
      if (c.off)  next.off  = c.off * k

      this.set(clampClip(next), got.checked ? 'scale curve' : 'resize curve')
    },



    // What a marker snaps to: the same grid the stack snaps a clip to, in the
    // same units the view hands over (window units across this editor's axis).
    // Alt is the view's and never calls here.
    clipSnap(n) {
      if (!this.snap) return n

      // The SAME grid the points snap to (see curveLane.Lane.snapT): a note
      // division of a BAR, never a share of the whole shape, and never what
      // the zoom happens to have coarsened the drawn lines to -- the same drag
      // has to land in the same place at every zoom.
      return Math.round(n / this.gridStep) * this.gridStep
    },


    setPref(key, value) {
      this.hostSetAt(['data', key], value, this.comp.data?.[key], key)
    },


    clear() {
      this.set({...raw(this.clip), points: FLAT.map(p => ({...p}))},
        'clear curve')
    },


    // A library curve loaded over this one: the CURVE changes and the clip's
    // placement does not (see components/LanesEditor.mediaData)
    async mediaData(uri) {
      try {
        const {points, bars} = await registry.json(uri)
        if (!points?.length) return null

        return {points, bars: 0 < bars ? bars : 1}

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },
  },
}
</script>


<template lang="pug">
.clip-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  .clip-bar.panel-bar(v-help)
    button(@click="$emit('close')", title="Back to the lanes")
      ChevronLeftIcon(:size="14")
    .clip-name {{name}}
    .pb-rule
    PanelFile(openTitle="Open a curve into this clip",
      saveTitle="Save this clip to the library",
      @open="browsing = 'open'", @save="saveToLibrary")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    .pb-rule
    button(v-help="'tool.double'", @click="double",
      title="The curve again after itself, in twice the time")
      | 2x
    button(v-help="'tool.scale'", @click="resize",
      title="Change how long the curve is, stretching it or not")
      ScalingIcon(:size="14")
    //- The view's own tools -- its snap, its grid, its fit -- on this bar
    PanelTools

  LaneView(:lanes="lanes", ownsView, :hue="hue", :name="name",
    :margins="margins", :markers="markers", :clipSnap="clipSnap",
    @marker="onMarker",
    :valueFmt="valueFmt", :timeFmt="timeFmt",
    :snap="snap", @update:snap="v => setPref('snap', v)",
    :gridDiv="gridDiv", @update:gridDiv="v => setPref('curveGrid', v)",
    :gridBase="gridBase",
    :logTime="logTime", @update:logTime="v => setPref('logTime', v)",
    @preview="onPreview", @change="onChange")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", :format="mediaFormat", @pick="onPickMedia",
    @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
.clip-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  outline none

  .clip-bar
    gap 6px
    padding 4px 8px
    border-bottom 1px solid #333

    .clip-name
      color #ccc
      font-size 12px
      max-width 14em
      overflow hidden
      text-overflow ellipsis
      white-space nowrap

    .clip-num
      display flex
      align-items center
      gap 4px
      color #aaa
      font-size 12px

      input
        width 4.5em
        background #2e2e2e
        color #ccc
        border 1px solid #444
        border-radius 3px
        padding 2px 4px
        font-size 12px
        text-align left
</style>
