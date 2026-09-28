<script>
import LaneView     from './LaneView.vue'
import mediaHolder  from './mediaHolder.js'
import framePos     from './framePos.js'
import viewTools    from './panelTools.js'
import registry     from '../engine/MediaRegistry.js'
import {pointsOf}   from '../algo/CurveShape.js'
import {doublePoints} from './curveEdit.js'
import {elHue}      from './voiceColor.js'
import {elValue, elDataPath} from '../components/uiElement.js'
import {frameOf, framePoints} from '../engine/frameDoc.js'

const raw = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o))


// The `framespline` element: one frame of a document, DRAWN.
//
// Which is the reusable curve editor and nothing else -- the same one a Curve, a
// Map and a curve clip are edited with -- because a `spline` frame stores
// exactly the list those store: `t` and `v` in 0..1, read here on the -1..1 axis
// (see algo/CurveShape.js).  So a shape moves between a lane and a frame without
// being converted, and the two default handles are the identity transfer curve.
//
// A frame authored some other way is shown as the FEWEST points that describe
// its shape, and dragging one replaces the description with them (see
// frameDoc.framePoints).  That is the same gesture-switches-mode rule the bar row
// follows, and it is exact to undo because the whole old description is the
// inverse.
//
// The editor's own prefs are local and are not persisted: snapping is not worth
// an undo entry, and there is no time axis here to warp -- this one is amplitude
// in, amplitude out.
export default {
  name:       'FrameSpline',
  components: {LaneView},
  mixins:     [mediaHolder, framePos, viewTools],
  mediaKind:  'curve',
  mediaType:  'Curve',
  // Where its tools go on the bar above (see ui/panelTools.js)
  toolKey:    '00:spline-media',
  inheritAttrs: false,                     // teleport root; forwarded below


  props: {
    compID: {type: String},
    port:   {type: String},
    comp:   {type: Object},
    config: {type: Object, default: {}},
    ui:     {type: Object, default: {}},
  },


  data() {return {snap: true, gridDiv: 16}},


  computed: {
    // The phosphor the entry asked for (see voiceColor.js)
    hue() {return elHue(this.ui)},


    // The library pair, on whatever toolbar is above.  Published rather than
    // handed to the curve editor's own bar, because that bar only exists where
    // there is no toolbar above it (see ui/panelTools.js).
    tools() {
      return [
        // First on the bar, ahead of Undo and Redo, wherever this view is
        // drawn -- the leading run is reserved for it (see ui/PanelTools.vue).
        // No separator: it opens the bar rather than closing it.
        {key: 'open', icon: 'folder-open',
          title: 'Open a curve from the library',
          act: () => this.browsing = 'open'},
        {key: 'save', icon: 'floppy-o',
          title: 'Save this shape to the library',
          act: () => this.saveToLibrary()},
        // The same verb a curve clip has, and the same arithmetic: what
        // reads the length from outside -- a clip's repeat boundary, a Curve's
        // time base -- then runs the shape twice in the span it ran once
        // (Joseph, 2026-09-20; see ui/curveEdit.doublePoints).
        {key: 'double', label: '2x', sep: true,
          title: 'The shape again after itself, in the same span',
          act: () => this.double()},
      ]
    },


    frame() {return frameOf(elValue(this.comp, this.ui))},


    points() {
      return framePoints(this.frame, this.framePos.m, undefined,
        this.framePos.i)
    },


    // One lane, with the room for Bezier handles that a stacked one has not
    // (see ui/LaneView.vue)
    lanes() {return [{points: this.points, bezier: true}]},
  },


  methods: {
    splineFrame(points) {return {kind: 'spline', points}},


    // Committed edit: the whole FRAME, so one drag is one undo step -- and so
    // that a frame authored another way becomes a drawn one, with its old
    // description as the inverse.
    //
    // One lane, so one entry: the view reports every lane an edit touched, which
    // is what makes a cross-lane edit a single undo step in a stack (see
    // ui/LaneView.commitAll).
    double() {
      const pts = pointsOf(doublePoints(this.points))
      if (pts) this.onChange([{points: pts}], 'double shape')
    },


    onChange([{points}], desc = 'draw curve') {
      const at = elDataPath(this.comp, this.ui)

      this.hostEdit([['set', at, this.splineFrame(points)]],
        [['set', at, raw(this.frame)]], desc)
    },


    // Live, worker-only while dragging (no undo entry)
    onPreview([{points}]) {
      this.hostPreview([['set', elDataPath(this.comp, this.ui),
        this.splineFrame(points)]])
    },


    // A `.skwerl-curve` landing on a frame, which in this mode is EXACT: the file
    // holds the same list the frame does, so nothing is analyzed and no corner is
    // rounded off.  That is the difference from dropping one on the bar row (see
    // ui/HarmBars.vue).
    async mediaData(uri) {
      try {
        const points = pointsOf((await registry.json(uri)).points)
        return points ? this.splineFrame(points) : null

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    // ...and out again as an ordinary curve file, so a shape drawn here can be
    // dropped on a Curve or a Map
    mediaComp() {return {type: 'Curve', data: {points: this.points}}},
  },
}
</script>


<template lang="pug">
teleport(to="body")
  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")

LaneView.frame-spline(v-bind="$attrs", :lanes="lanes", ownsView, bipolar,
  :timeAxis="false", scaleLabel="in → out", :hue="hue",
  :snap="snap", @update:snap="v => snap = v",
  :gridDiv="gridDiv", @update:gridDiv="v => gridDiv = v",
  @preview="onPreview", @change="onChange", @cancel="hostCancel")
</template>


<style lang="stylus">
.frame-spline
  width 100%
  height 100%
  min-width 0
</style>
