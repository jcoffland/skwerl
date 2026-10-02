<script>
import CurveCanvas from './CurveCanvas.vue'
import PanelTools  from '../../PanelTools.vue'
import PopupMenu   from '../../../components/PopupMenu.vue'
import EditorBar   from '../../editor/EditorBar.vue'
import {makeTools} from '../../panelTools.js'
import mediaHolder from '../../mediaHolder.js'
import docEditor   from '../../docEditor.js'
import editorKeys  from '../../editorKeys.js'
import registry    from '../../../engine/MediaRegistry.js'
import prefs       from '../../editor/prefs.js'
import {elValue, elDataPath, elPort} from '../../../components/uiElement.js'
import {stripDest, fmtOf}    from '../../portDests.js'
import {PHOSPHOR}  from '../../voiceColor.js'
import {MIN_LEN, clampClip, regionOf, regionTo}
  from '../../../engine/clips.js'
import {kindOf} from '../../../engine/kinds/index.js'
import {MAX_BARS, barBeats} from '../../../engine/MusicalTime.js'
import {doublePoints, resizeCurve, deleteSpan, insertSpan, duplicateSpan}
  from './curveEdit.js'
import {TIME_MENU} from '../../editor/tools.js'

const FLAT = [{t: 0, v: 0}, {t: 1, v: 0}]

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const raw   = o => JSON.parse(JSON.stringify(o))


// ONE clip's curve, filling the panel.
//
// A separate view from the lane stack and not a mode of it (Joseph,
// 2026-09-19): the two edit different things over different axes and want
// different toolbars, and sharing one left every stack control on the bar
// with no lanes under it to act on.  The panel shows whichever is being worked
// on (see ui/panels/Lanes.vue).
//
// What it draws is the shape over its OWN length -- 0..1 of the curve, in the
// beats that is, under a bar ruler -- rather than a slice of the timeline (see
// CurveCanvas).  So this is the place with room for Bezier handles, for a grid
// fine enough to aim at, and for the two lengths a clip has:
//
//   bars   how long the CURVE is, and so how often it repeats
//   len    how far the clip runs on the lane
//
// Both are editable here, which is the other half of why it is its own view:
// on the stack a clip's length is a drag and there is nowhere to type one.
export default {
  name:       'CurveEditor',
  components: {CurveCanvas, PanelTools, EditorBar, PopupMenu},
  mixins:     [mediaHolder, prefs, editorKeys, docEditor],
  prefsKind:  'curve',
  mediaKind:  'curve',
  mediaType:  'Curve',

  provide() {return {editHost: this, panelTools: this.toolBar}},

  // What every editor is handed (see docs/Clip_Kinds.md): the component, the
  // element naming the clip, and where it is playing as 0..1 of the curve
  props: {
    compID: {type: String},
    comp:   {type: Object},
    el:     {type: Object, default: {}},
    head:   {type: Number, default: -1},
  },

  emits: ['close'],


  // The time range its menu was opened on, and whether the menu has been laid
  // down: Popup teleports to the body, so it is not until it is first wanted
  data() {return {span: null, menuOn: false}},


  computed: {
    toolBar() {return makeTools()},

    // The clip this is editing, `['lanes', slot, 'clips', at]` -- by SLOT, not
    // row: the stack resolves the one to the other when it opens this, so the
    // clip being edited cannot move under it when the lanes are reordered
    ui()   {return this.el},
    port() {return elPort(this.el)},
    lane() {return this.el.data?.[1] ?? 0},

    clip()   {return elValue(this.comp, this.ui)},

    // A clip is saved as a CURVE, and called what it is called.  The
    // component's name is the stack's, which is not this shape's.
    mediaFormat() {return 'curve'},
    mediaName()   {return this.clip?.name || 'unnamed'},
    points() {return this.clip?.points ?? FLAT},
    flat()   {return FLAT},
    hue()    {return PHOSPHOR.cyan},

    // The host's play head, where it is in this clip: one on the curve, as a
    // voice's is drawn (see CurveCanvas.playheads)
    heads()  {return 0 <= this.head ? [{value: this.head, vo: 0, live: true}] : []},

    // Its two lengths.  `bars` is the curve's own and `len` how far the clip
    // runs; apart, the shape repeats.
    bars()  {return 0 < this.clip?.bars ? this.clip.bars : (this.clip?.len ?? 1)},
    len()   {return 0 < this.clip?.len ? this.clip.len : this.bars},
    name() {return this.clip?.name || `Lane ${this.lane + 1}`},

    // Where the clip SITS, which is the other thing there was no way to set
    // from here: the stack has a drag for it and this had nothing at all
    start() {return this.clip?.at ?? 0},

    // How many beats the whole curve is, which is what the editor counts in:
    // its ruler, its grid and its snap are the song's bars
    beats() {return this.bars * barBeats(this.$root.timeSig)},


    // The PLAY REGION, in the curve's own t: the window into the curve that
    // the clip plays and repeats -- which is exactly the stretch of it you can
    // see on the lane.  Moving an edge changes what PLAYS and nothing else: not
    // the curve's length, not a point in it, and not the clip's size either.
    // Drawn as every content editor draws its loop (see ui/editor/loopPaint.js).
    //
    // A curve's own unit IS 0..1 of itself, which is why the conversion this
    // reads through looks like none at all here -- it is the same one a wave
    // editor's selection goes through in frames (see clips.regionOf).
    region() {
      if (!this.clip) return {from: 0, to: 1}
      const u = this.units, {from, to} = regionOf(this.clip, u)
      return {from: from / u, to: to / u}
    },


    // How long this clip's content is in the units it is authored in, which is
    // the one thing that differs between the four kinds of region (see
    // ClipKind.units)
    units() {
      return kindOf(this.clip ?? {}).units(this.clip,
        {beats: barBeats(this.$root.timeSig)})
    },

    timeMenu() {return TIME_MENU},


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // The clip and nothing else, so Ctrl-Z here never reaches another lane's
    docPath() {return this.path()},
    docDesc() {return 'edit curve'},

    // Editor prefs, kept on the host per kind (see ui/editor/prefs.js).  They
    // were the stack's own `snap`, so switching one switched the other.
    snap()    {return this.prefs.snap ?? true},
    gridDiv() {return this.prefs.gridDiv ?? 16},

    // One BAR as a share of this axis, which is the whole curve.  `gridDiv` is
    // a note division and divides a bar, not the shape: on a 90-bar clip the
    // two differ by ninety, which is why 1/8 used to move a marker eleven bars
    // (Joseph, 2026-09-20).  See Lane.gridStep.
    gridBase() {return 0 < this.bars ? 1 / this.bars : 1},

    logTime() {return this.prefs.logTime ?? false},
  },


  methods: {
    path() {return elDataPath(this.comp, this.ui)},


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


    // A committed edit of the clip, undone to the clip as it was; the history
    // keeps what changed in it (see Patch.lean)
    set(next, desc, was = raw(this.clip)) {
      const at = this.path()
      this.hostEdit([['set', at, next]], [['set', at, was]], desc)
    },


    // ...and the points, whole, since the previews left the worker on the
    // drag's last shape.  Undone to the shape the gesture started from, which
    // counts an edit still on its way through the worker (see
    // ui/editor/echo.js).
    onChange({points, prev, desc}) {
      if (!this.clip) return

      const was = raw(this.clip)
      this.set({...was, points}, desc, {...was, points: prev ?? was.points})
    },


    onPreview(points) {
      if (this.clip)
        this.hostPreview([['set', this.path(), {...raw(this.clip), points}]])
    },


    // An edge of the play region let go.  Its two ends are in the curve's
    // own t, and they are where in the curve the clip starts and how much of it
    // goes by before it starts over.
    //
    // `off` and `span`, and NOTHING else.  Not the curve -- its length and its
    // points are untouched -- and not the clip, which is as long on the lane as
    // it was (Joseph, 2026-09-19).  A region shorter than the clip simply
    // repeats more often inside it.
    onRegion({from, to}, desc) {
      const c = this.clip
      if (!c) return

      // In the CONTENT's own units, whatever they are, so the clamping reads
      // the same for a curve's t as it does for a wave editor's frames
      const u    = this.units
      const thin = MIN_LEN / this.bars * u        // the shortest region there is
      const f    = clamp(from * u, 0, u), t = clamp(to * u, 0, u)

      this.set({...raw(c), ...regionTo(c,
        {from: Math.min(f, t - thin), to: Math.max(t, f + thin)}, u)},
      desc == 'loop start' ? 'region start' : desc == 'loop end' ? 'region end'
        : desc)
    },


    // --- time ----------------------------------------------------------------
    // The right button in a Time range: what can be done TO the span, as the
    // piano roll offers it (see ui/editor/tools.TIME_MENU)
    onTime(e, span) {
      this.span = span
      if (this.menuOn) return this.$refs.menu.open(e)
      this.menuOn = true
      this.$nextTick(() => this.$refs.menu?.open(e))
    },


    onTimeMenu(item) {if (item.fn) this[item.fn]()},


    loopToSel() {
      const s = this.span
      if (s) this.onRegion({from: s.t0, to: s.t1}, 'set loop region')
    },


    // The three that move time itself, and the curve's length with it (see
    // curveEdit.deleteSpan).  The play region moves as a point there would, so
    // it keeps playing the same stretch -- less what was deleted, plus what was
    // inserted -- and it all comes back as one step.
    deleteTime() {
      const {t0, t1} = this.span
      const at = t => t <= t0 ? t : t < t1 ? t0 : t - (t1 - t0)
      this.spanEdit(deleteSpan, 'delete time', ({from, to}) =>
        ({from: at(from), to: at(to)}))
    },


    // An insert AT the region's start is inside it, and so is one at its end:
    // the time goes into the region either way
    insertTime() {
      const {t0, t1} = this.span, by = t1 - t0
      this.spanEdit(insertSpan, 'insert time', ({from, to}) =>
        ({from: t0 < from ? from + by : from, to: t0 <= to ? to + by : to}))
    },


    // ...and the region reaches the copy, if it did not already
    duplicateTime() {
      const {t0, t1} = this.span, by = t1 - t0
      this.spanEdit(duplicateSpan, 'duplicate time', ({from, to}) =>
        ({from: t1 < from ? from + by : from,
          to: Math.max(t1 < to ? to + by : to, t1 + by)}))
    },


    // A span edit of the curve, the region carried: `moved` is where it goes,
    // as times in the old curve over the old length
    spanEdit(fn, desc, moved) {
      const c = this.clip, s = this.span
      const out = c && s && fn(this.points, s.t0, s.t1, this.bars)
      if (!out || MAX_BARS < out.len) return

      const k    = this.bars / out.len
      const next = {...raw(c), bars: out.len, points: out.points}
      const u    = kindOf(next).units(next, {beats: barBeats(this.$root.timeSig)})
      const reg  = moved(this.region)
      const from = reg.from * k * u
      const to   = Math.max(reg.to * k * u, from + MIN_LEN / out.len * u)

      this.span = null
      this.set(clampClip({...next, ...regionTo(next, {from, to}, u)}), desc)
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



    clear() {
      this.set({...raw(this.clip), points: FLAT.map(p => ({...p}))},
        'clear curve')
    },


    // A library curve loaded over this one: the CURVE changes and the clip's
    // placement does not (see ui/lanes/LanesEditor.mediaData)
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
    EditorBar(back, openTitle="Open a curve into this clip",
      saveTitle="Save this clip to the library", @back="$emit('close')",
      @open="browsing = 'open'", @save="saveToLibrary")
    .clip-name {{name}}
    .pb-rule
    button(v-help="'tool.double'", @click="double",
      title="The curve again after itself, in twice the time")
      | 2x
    button(v-help="'tool.scale'", @click="resize",
      title="Change how long the curve is, stretching it or not")
      ScalingIcon(:size="14")
    //- The view's own tools -- its snap, its grid, its fit -- on this bar
    PanelTools

  CurveCanvas(:points="points", :hue="hue", :beats="beats", :gutter="44",
    :region="region", @region="onRegion", timeOps, @time="onTime",
    :valueFmt="valueFmt", :timeFmt="timeFmt",
    :snap="snap", @update:snap="v => setPref('snap', v)",
    :gridDiv="gridDiv", @update:gridDiv="v => setPref('gridDiv', v)",
    :gridBase="gridBase", :defaultPoints="flat",
    :playheads="heads", @preview="onPreview", @change="onChange")

  //- What a time range can be done to, on the right button inside it
  PopupMenu(v-if="menuOn", ref="menu", label="Time", :menu="timeMenu",
    @select="onTimeMenu")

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
    border-bottom 1px solid var(--bar-edge)

    .clip-name
      color var(--bar-ink)
      font-size 12px
      max-width 14em
      overflow hidden
      text-overflow ellipsis
      white-space nowrap

    .clip-num
      display flex
      align-items center
      gap 4px
      color var(--bar-label)
      font-size 12px

      input
        width 4.5em
        background var(--button)
        color var(--bar-ink)
        border 1px solid var(--button-edge)
        border-radius 3px
        padding 2px 4px
        font-size 12px
        text-align left
</style>
