<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import CurveCanvas from './CurveCanvas.vue'
import PanelTools  from '../../PanelTools.vue'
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
import {MIN_LEN, clampClip} from '../../../engine/clips.js'
import {CurveKind} from '../../../engine/kinds/CurveKind.js'
import {CurveUI}   from './CurveUI.js'
import {MAX_BARS, barBeats} from '../../../engine/MusicalTime.js'
import {scaleTimes} from '../../../algo/CurveShape.js'
import {doublePoints, deleteSpan, insertSpan, duplicateSpan}
  from './curveEdit.js'
import {TIME_TOOLS} from '../../editor/tools.js'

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
// What it draws is the curve from its start, under a bar ruler, rather than a
// slice of the timeline (see CurveCanvas).  So this is the place with room for
// Bezier handles and for a grid fine enough to aim at.
//
// A curve reaches its furthest point, or its loop's end where that runs
// further (see engine/kinds/CurveKind), so how far is not set here: it is
// drawn.  The view reaches TWICE that, as the roll's does past its notes, and
// a point written out there is the curve made longer.  The LOOP is the clip's
// own and stays where it is put, whatever the points do (Joseph, 2026-10-04).
// The canvas edits 0..1 of the room and the clip keeps bars, so everything
// crossing between the two is scaled.
export default {
  name:       'CurveEditor',
  components: {CurveCanvas, PanelTools, EditorBar},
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


  // The time the time buttons act on, as the canvas reports it
  data() {return {span: null}},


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
    hue()    {return PHOSPHOR.cyan},

    // The curve in bars, as the clip keeps it; how far that reaches, and the
    // ROOM the view reaches, twice it; and the loop, in bars
    stored() {return this.clip?.points ?? []},
    reach()  {return CurveKind.extent(this.clip) || this.clip?.len || 1},
    room()   {return 2 * this.reach},
    loop()   {return CurveKind.loopOf(this.clip)},

    // ...and as the canvas edits it, 0..1 of the room
    points() {return CurveKind.shape(this.clip ?? {}, this.roomBox)},
    roomBox() {return {from: 0, bars: this.room}},
    flat()   {return [{t: 0, v: 0}, {t: this.reach / this.room, v: 0}]},

    // The host's play head, where it is in this clip: one on the curve, as a
    // voice's is drawn (see CurveCanvas.playheads).  Handed over as 0..1 of
    // the loop.
    heads() {
      const {from, bars} = this.loop
      return 0 <= this.head ? [{value: (from + this.head * bars) / this.room,
        vo: 0, live: true}] : []
    },

    name() {return this.clip?.name || `Lane ${this.lane + 1}`},

    // How many beats the room is, which is what the editor counts in: its
    // ruler, its grid and its snap are the song's bars
    beats() {return this.room * barBeats(this.$root.timeSig)},


    // The LOOP, in the room's 0..1: the stretch of the curve the clip plays
    // and repeats, which is exactly what you can see on the lane.  Drawn as
    // every content editor draws its loop (see ui/editor/loopPaint.js).
    region() {
      const {from, bars} = this.loop
      return {from: from / this.room, to: (from + bars) / this.room}
    },

    timeTools() {return TIME_TOOLS},


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // The clip and nothing else, so Ctrl-Z here never reaches another lane's
    docPath() {return this.path()},
    docDesc() {return 'edit curve'},

    // Editor prefs, kept on the host per kind (see ui/editor/prefs.js).  They
    // were the stack's own `snap`, so switching one switched the other.
    snap()    {return this.prefs.snap ?? true},
    gridDiv() {return this.prefs.gridDiv ?? 16},

    // One BAR as a share of this axis, which is the room.  `gridDiv` is a note
    // division and divides a bar, not the shape: on a 90-bar clip the two
    // differ by ninety, which is why 1/8 used to move a marker eleven bars
    // (Joseph, 2026-09-20).  See Lane.gridStep.
    gridBase() {return 1 / this.room},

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
      const b = this.room * t
      if (this.reach < 1) return `${+(b * 4).toFixed(2)}b`

      // Numbered from 1, as the ruler above counts them
      const places = Math.ceil(Math.log2(Math.max(1, this.gridDiv)))
      return `${+(b + 1).toFixed(places)}`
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
    // ui/editor/echo.js).  Out of the room's 0..1 into bars.
    onChange({points, prev, desc}) {
      if (!this.clip) return

      const was = raw(this.clip)
      this.set({...was, points: this.inBars(points)}, desc,
        {...was, points: prev ? this.inBars(prev) : was.points})
    },


    onPreview(points) {
      if (this.clip) this.hostPreview([['set', this.path(),
        {...raw(this.clip), points: this.inBars(points)}]])
    },


    inBars(points) {return CurveKind.unshape(this.clip, points, this.roomBox)},


    // An edge of the loop let go.  Its two ends are in the room's 0..1, and
    // they are where in the curve the clip starts and how much of it goes by
    // before it starts over.
    //
    // The loop and NOTHING else: not a point of the curve, and not the clip,
    // which is as long on the lane as it was (Joseph, 2026-09-19).  A loop
    // shorter than the clip simply repeats more often inside it -- and one
    // reaching past the furthest point holds its last value out to it.
    onRegion({from, to}, desc) {
      const c = this.clip
      if (!c) return

      const r = this.room
      const f = clamp(from * r, 0, r), t = clamp(to * r, 0, r)
      const a = Math.max(0, Math.min(f, t - MIN_LEN))
      const b = Math.max(t, a + MIN_LEN)

      this.set(clampClip({...raw(c), play: {from: a, bars: b - a}}),
        desc == 'loop start' ? 'region start' : desc == 'loop end'
          ? 'region end' : desc)
    },


    // --- time ----------------------------------------------------------------
    // What can be done TO a span of time, on the bar as the piano roll has it
    // (see ui/editor/tools.TIME_TOOLS): the canvas says which span, as it
    // changes (see CurveCanvas.timeSpan)
    runTime(t) {this[t.fn]()},
    onSpan(s)  {this.span = s},


    loopToSel() {
      const s = this.span
      if (s) this.onRegion({from: s.t0, to: s.t1}, 'set loop region')
    },


    // The three that move time itself, and the curve's length with it (see
    // curveEdit.deleteSpan).  The play region moves as a point there would, so
    // it keeps playing the same stretch -- less what was deleted, plus what was
    // inserted -- and it all comes back as one step.  In bars, `a` to `b`.
    deleteTime() {
      this.spanEdit(deleteSpan, 'delete time', (t, a, b) =>
        t <= a ? t : t < b ? a : t - (b - a))
    },


    // An insert AT the region's start is inside it, and so is one at its end:
    // the time goes into the region either way
    insertTime() {
      this.spanEdit(insertSpan, 'insert time', (t, a, b, end) =>
        a < t || end && a <= t ? t + b - a : t)
    },


    // ...and the region reaches the copy, if it did not already
    duplicateTime() {
      this.spanEdit(duplicateSpan, 'duplicate time', (t, a, b, end) =>
        end ? Math.max(b < t ? t + b - a : t, 2 * b - a)
          : b < t ? t + b - a : t)
    },


    // A span edit of the curve, the loop carried: `moved(t, a, b, end)` is
    // where a time of the loop goes, `end` for its end, all in bars.  Over
    // what the points cover, which is what the span functions work on; past
    // the furthest point there is no curve to take time out of.
    spanEdit(fn, desc, moved) {
      const c = this.clip, s = this.span
      if (!c || !s) return

      const pts = this.stored, P = pts[pts.length - 1]?.t
      const a   = s.t0 * this.room, b = Math.min(s.t1 * this.room, P)
      const out = 0 < P && a < b && fn(scaleTimes(pts, 1 / P), a / P, b / P, P)
      if (!out || MAX_BARS < out.len) return

      const {from, bars} = this.loop
      const f = moved(from, a, b, false), t = moved(from + bars, a, b, true)

      this.$refs.canvas.clearSpan()
      this.set(clampClip({...raw(c), points: scaleTimes(out.points, out.len),
        play: {from: f, bars: Math.max(MIN_LEN, t - f)}}), desc)
    },


    // The curve again after itself, from where it reaches: the shape is
    // unchanged where it already played.  A loop of all of it takes in the
    // copy, which is what doubling has to mean for a thing that repeats;
    // one of part of it stays where it was put.
    //
    // Where time is selected it is Duplicate time over it (Joseph,
    // 2026-10-06).
    double() {
      if (this.span) return this.duplicateTime()

      const c = this.clip, L = this.reach, {from, bars} = this.loop
      if (!c || MAX_BARS < 2 * L) return

      const twice = doublePoints(scaleTimes(this.stored, 1 / L))
      const whole = !from && L - 1e-9 <= bars
      this.set({...raw(c), points: scaleTimes(twice, 2 * L),
        ...(whole ? {play: {from: 0, bars: 2 * L}} : {})}, 'double curve')
    },


    clear() {
      this.set(CurveUI.clear(raw(this.clip)), 'clear curve')
    },


    // A library curve loaded over this one: the CURVE changes and the clip's
    // placement does not (see ui/lanes/LanesEditor.mediaData).  A file is 0..1
    // of the length beside it, and the clip keeps bars (see CurveKind.load).
    async mediaData(uri) {
      try {
        const file = await registry.json(uri)
        if (!file?.points?.length) return null

        return CurveKind.load(file, CurveKind.barsOf(file))

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },


    // ...and saved as one (see engine/mediaSave.SAVABLE.Curve)
    mediaComp() {return {type: 'Curve', data: CurveUI.saveData(this.clip)}},
  },
}
</script>


<template lang="pug">
.clip-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  .clip-bar.panel-bar(v-help)
    EditorBar(back, openTitle="Open a curve into this clip",
      saveTitle="Save this clip to the library", @back="$emit('close')",
      @open="browsing = 'open'", @save="saveToLibrary")

    //- The view's own tools -- its snap, its grid, its fit -- on this bar
    PanelTools
    button(v-help="'tool.double'", @click="double",
      title="Duplicate the selected time, else the curve after itself") 2x
    .pb-rule

    //- What a span of time can be done to: the Select span, else the time the
    //- selected points cover (ui/editor/tools.TIME_TOOLS)
    button(v-for="t in timeTools", :key="t.fn", v-help="`tool.${t.fn}`",
      :disabled="!span", :title="t.title", @click="runTime(t)")
      component(v-if="t.icon", :is="`${t.icon}Icon`", :size="14")
      template(v-else) {{t.label}}
    label.clip-name {{name}}

  CurveCanvas(:points="points", :hue="hue", :beats="beats", :gutter="44",
    openEnd, :extent="reach / room",
    ref="canvas", :region="region", @region="onRegion",
    @span="onSpan",
    :valueFmt="valueFmt", :timeFmt="timeFmt",
    :snap="snap", @update:snap="v => setPref('snap', v)",
    :gridDiv="gridDiv", @update:gridDiv="v => setPref('gridDiv', v)",
    :gridBase="gridBase", :defaultPoints="flat",
    :playheads="heads", @preview="onPreview", @change="onChange")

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
      flex 1
      min-width 0
      text-align right
      overflow hidden
      text-overflow ellipsis
      white-space nowrap
</style>
