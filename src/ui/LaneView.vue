<script>
import {handleMode, MAX_POINTS} from '../algo/CurveShape.js'
import PanelTools   from './PanelTools.vue'
import {makeTools, withHelp} from './panelTools.js'
import {zAxis, thumbOf} from './curveZoom.js'
import {PHOSPHOR}   from './voiceColor.js'
import {typing}     from './keys.js'
import {KINDS}      from '../engine/clipKinds.js'
import {Lane, Rows, contentOf, sampleBuf, HR, EPS}
  from './curveLane.js'
import {fitCanvas, Scene, devRect, snapPx, paintBox, rescaling} from './Canvas.js'
import {Timeline, TIP} from './timeline.js'
import T          from './laneTheme.js'
import {sampleCurve} from '../algo/CurveShape.js'
import {clonePoints, insertPoint, movePoint, removeAt, removeSet, groupBounds,
  applyGroup, runOf, copyBounds, copyRun, setBend, straighten, setHandle,
  cycleHandles} from './curveEdit.js'
import {paintPlot, paintEdge, paintHold, paintLoop, paintGrid, paintZero,
  paintBand, paintCursor,
  paintHead, paintBars, paintLabels, paintScale, paintHover, paintClip,
  paintGaps, paintMarkers, paintLabel, paintGroup, paintStrips, badgeOf,
  paintAdd, paintAllFolds, addBox, allBoxes, ADD_H, CLIP_BAR, MARK_H,
  TICKS, SB, OFF, FOLD_W} from './curvePaint.js'
import {paintOf, drawClip} from './clipPaint.js'
import {wheelAct, wheelPx, freeform, isPrimary, isPan, isRemove,
  extend, ctrlKey} from './pointer.js'
import {CURSORS}   from './toolCursor.js'
import {dragKinds, mediaURIs, draggedURIs, previewing}
  from '../components/mediaDrag.js'
import {parse}     from '../engine/MediaRegistry.js'

// Default margins, for a view that is one lane filling its box: the axis labels
// go in them.  A stack passes its own -- the ruler and the readouts are the
// host's, drawn once above -- so a lane in it keeps only the plot.
const MARGINS = {l: 34, r: 14, t: 12, b: 26}
const NO_BARS = {h: false, v: false}
const FULL    = {t0: 0, t1: 1, v0: 0, v1: 1}

// How close together a grid line and a LABEL may be drawn.  A line is a line at
// any spacing; a label has to clear the text either side of it, so the two pick
// different steps off the same ladder and the labelled ones come out heavy (see
// timeStep).
const GRID_PX  = 9
const LABEL_PX = 46

// Wheel zoom: exponential in wheel distance, held at the pointer.  The rate and
// the deltaMode normalization are the Lanes editor's, so one notch means
// the same everywhere (see components/LanesEditor.vue); the window
// arithmetic is in ui/curveZoom.js.
const ZOOM = 0.002

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const EMPTY = new Set()

// How near a clip's vertical edge a press has to be to take hold of it, in px.
// Wider than it looks: the frame is a hairline, and an edge that can only be
// grabbed on its own pixel cannot be grabbed at all.
const EDGE = 5

// How soon and how near a second press on a step is the second half of a
// double-click (see onDown)
const DBL_MS = 500
const DBL_PX = 4

// The label column's buttons (see gutterAt), and what each says it does
const BUTTONS = new Set(['add', 'foldAll', 'openAll'])
const TIPS    = {add: 'Add a lane at the bottom',
  foldAll: 'Fold every lane and group', openAll: 'Open every lane and group'}

// The closest two markers may be brought, on the axis.  Not zero: a region of
// no width is one nothing can be dragged back out of.
const MARK_GAP = 1e-3

// The selection, copied: lane -> the point indexes picked in it.  Deep, since
// the Sets are what a band extends and a Set held by reference would extend the
// selection a gesture is supposed to be able to abandon.
const copyPicks = m => new Map([...m].map(([k, s]) => [k, new Set(s)]))

// Whether two lanes' slices of the axis are the same one.  This is what tells an
// edit echoing back from a window that MOVED, and so whether one row is stale or
// all of them are (see echoed).
const sameAxis = (a, b) =>
  a === b || (!!a && !!b && a.start === b.start && a.end === b.end)


// One or more breakpoint lanes, on one shared axis, on ONE canvas.
//
// Which is the whole point of it.  A Curve, a Map and a transfer curve are this
// with a single lane filling its box; a Lanes is this with N of them
// stacked under a ruler -- and it is the same component, so there is one
// implementation of the gestures, the selection and the drawing rather than one
// per host (see ui/curveLane.js, ui/curveEdit.js, ui/curvePaint.js).
//
// A stack of separate canvases could not do three things this can:
//
//  - A band select is a box over the CANVAS.  Per lane it was clipped at every
//    lane boundary, which looked like a bug, and it could only ever reach the
//    points of the one lane it started in.
//  - The selection spans lanes, so Delete over a band takes all of it -- and
//    takes it as ONE edit, which is one step to undo (see commitAll).
//  - Only the rows on screen are drawn.  A canvas per lane repaints whether it
//    is scrolled into view or not, and a stack can be a hundred lanes deep.
//
// THE CANVAS IS THE VIEWPORT, not the stack.  A hundred lanes at a few hundred
// px is past the largest canvas a browser will allocate, so the host scrolls a
// spacer of the full height and this draws at an offset into it (`scrollTop`).
//
// Everything shared arrives in WINDOW units -- 0..1 across the plot -- because
// that is what "one axis" means: the grid, the loop region and the cursor land
// on the same x in every lane, so they are mapped once here.  A lane's own
// `axis` is what puts its t on that window, which is how lanes of different
// lengths line up (see the `lanes` prop).
export default {
  name:       'LaneView',
  mixins:     [rescaling('resize')],
  components: {PanelTools},
  inject:     {panelTools: {default: null}},


  // Its tools go on the toolbar above where there is one, and on a bar of its
  // own where there is not -- and that bar is a HOST like any other, so they are
  // declared once and rendered by one component either way (see
  // ui/panelTools.js).
  provide() {return {panelTools: this.bar}},


  props: {
    // One entry per lane, in order down the stack:
    //
    //   points     the shape, [{t, v}] with the optional per-segment parameters
    //   axis       the slice of this lane's OWN t on show, {start, end}.  This
    //              is what shares the window: a lane half the length of what is
    //              on screen has an axis of 0..2, so its whole shape draws in
    //              the left half and the rest of the row is its hold.  Past 0..1
    //              is shaded, since out there the curve holds its last value --
    //              exactly what the DSP does.
    //   row        which ROW it draws in.  Its own index by default, so a view
    //              of N lanes says nothing; a stack with CLIPS on it puts
    //              several entries in one row (see `rowCount`)
    //   span       the slice of the window it occupies, {start, end} in window
    //              units.  The whole row by default.  What this DOES not say is
    //              where it is on screen: a clip reaching off either edge is
    //              clamped to the plot here, and its `axis` narrowed to match,
    //              so the sampled buffer is never wider than what is on show.
    //   kind       what the entry HOLDS, which decides how its body and its
    //              grabbable overlay are drawn (see ui/clipPaint.js).  Absent
    //              is a curve, which is what every host without clips means
    //   color      its LANE's color, '#rrggbb', which tints its header -- or
    //              absent, for the header every clip had before lanes had one
    //   mode       which of its kind's values a clip shows and edits, by key:
    //              what its header badge says (see ClipPaint.modes)
    //   snapTo     what this lane's time axis snaps to, where it is not the
    //              value grid's divisions (a lane on the song's bars)
    //   bezier     whether this lane has Bezier handles at all.  A stacked lane
    //              does not: a handle is an offset reaching up to a whole axis
    //              away, so on a row a few dozen px tall it belongs outside the
    //              lane, which is nowhere.  Shapes that already hold handles
    //              still draw and still play; they are edited where there is
    //              room for them (Joseph, 2026-09-03).
    //
    // Nothing that moves per FRAME belongs in here: the whole array is watched
    // deeply, so a head arriving 47 times a second would rebuild the picture
    // that often.  Those get their own props below (see `head`, `playheads`).
    lanes: {type: Array, required: true},

    // How many ROWS the entries are spread over.  Zero is one row per entry,
    // which is every view but a clip stack.
    rowCount:  {type: Number, default: 0},

    // Row height in px, and the space between one row's plot and the next.  Zero
    // is the other layout entirely: one lane, filling the box.
    rowH:      {type: Number, default: 0},
    gap:       {type: Number, default: 0},
    // Rows of their own heights, by row: `{h, head}` -- `h` that row's `rowH`,
    // 0 for one not drawn, and `head` the px of a band above it that no plot
    // owns (see ui/curveLane.Rows.layout).  Null is every row `rowH` tall.
    rowSizes:  {type: Array, default: null},
    // How far the host has scrolled its spacer.  The canvas stays put (it is the
    // viewport) and the rows move under it.
    scrollTop: {type: Number, default: 0},

    // --- the shared axis, all in window units (0..1 across the plot) ---------
    // Vertical grid lines as [{at, major}].  Null derives them from `gridDiv`,
    // which is fractions of the lane's own span -- a Lanes lane is on the
    // song's bars instead, and those are the host's to place.
    gridLines: {type: Array,  default: null},
    loop:      {type: Object, default: null},   // {on, start, end}
    cursor:    {type: Number, default: null},   // another surface's pointer
    head:      {type: Number, default: null},   // the transport's play head
    // A TIMELINE across the top margin, pinned while the rows scroll under it:
    // {view, loop, snap} in the song's own units (see ui/timeline.js).  On this
    // canvas, so the head and the cursor through it are the lanes' own lines
    // -- on a canvas of its own it was a second pixel grid, and the head across
    // the two never quite lined up (Joseph, 2026-09-30).  Its gestures come
    // out as `ruler` (name, value).
    ruler:     {type: Object, default: null},
    // ...and what its readout says of the cursor: {at, label}, the song
    // position and what the host has under it
    readout:   {type: Object, default: null},
    // One {value, vo, live} per sounding VOICE -- each runs the curve on its own
    // gate, so a chord is several notes at several points in it (see
    // ui/voiceValues.js).  The fill layout's alone: a stacked lane runs on the
    // transport and shows `head` instead.  Its own prop, and its own shallow
    // watch, because it arrives every frame while anything sounds.
    playheads: {type: Array, default: () => []},

    // --- what this view owns ------------------------------------------------
    // Whether the zoom window, the scrollbars and the wheel are this view's.
    // False leaves all three to the host: a stack owns the timeline, and a lane
    // in it must not be able to scroll or zoom out of step with the one beside
    // it.  The wheel is not even swallowed, so the host's own handler sees it.
    ownsView: {type: Boolean, default: false},

    margins:    {type: Object,  default: () => MARGINS},
    bipolar:    {type: Boolean, default: false},
    name:       {type: String,  default: 'curve'},
    scaleLabel: {type: String,  default: ''},
    // What a window value -- 0..1 up a lane -- is worth where that lane's
    // curve is going, and how to write it.  Called `(v, lane)`: a stack drives
    // a port per lane, so one answer for all of them would be wrong for all
    // but one.  A curve is drawn over 0..1 whatever it drives, so without this
    // an axis can only say 0..1 (see valueText).
    valueFmt:   {type: Function, default: null},
    // What the TIME axis reads in, where 0..1 is not what it means -- a clip's
    // shape runs over bars (see ui/curvePaint.paintLabels)
    timeFmt:    {type: Function, default: null},
    readonly:   {type: Boolean, default: false},
    // Rows switched OFF, by row: greyed, and nothing on one can be taken hold
    // of.  The right button still opens the menu, which is where one is
    // switched back on.
    offRows:    {type: Array, default: () => []},
    // A column of lane LABELS in the left margin, one per row: `rows` of
    // {text, hint, on, drop, off, color, folded, indent, group, band}, `group`
    // the {color, on} of the group's header it is indented onto, `band`
    // what the row's band says ({text, color, folded, on, off, drop, n}), `n`
    // the rows from this one that it draws in little.  `add` ({off}) puts a
    // button under the last label, and `all` the fold-all pair in the corner
    // above them (see gutterAt).  Drawn
    // with the rows and from the same scroll, so it cannot lag them; a press on
    // it is the host's (`gutter`), the right button opens the lane's menu, and
    // hovering it says which part of it the help should explain (`help`).
    gutter:     {type: Object, default: null},
    // Where a CLIP may be put, in window units: the host's, since what a clip
    // snaps to is the grid and the other clips, and only the host knows either.
    // Called `(at, free)` -- `free` is Alt held, which turns the snap off for
    // the gesture exactly as it does for a point.
    clipSnap:   {type: Function, default: null},
    // What the left button does on a clip: the host's tool (see ui/rollTools
    // CLIP_MODES).  'point' is what every other view has and never changes.
    tool:       {type: String, default: 'point'},
    // Clips waiting to be PUT somewhere, end to end: [{span, name, kind,
    // view}].  They follow the pointer, snapping, and the next click deposits
    // them -- which is what a curve opened into a lane does, there being no drop
    // position in a file (see docs/Automation_Clips.md).  A library drag shows
    // what it carries the same way (see onMediaOver).
    ghost:      {type: Array, default: null},
    // Which kinds of library item a drag may drop onto a lane, to land where it
    // was let go (see `media`).  None by default: only a host with clips to
    // make of them takes any.
    mediaKinds: {type: Array, default: null},
    // The earliest a clip may land, be moved or be trimmed to, in window units.
    // The host's to say: the view has no idea where the arrangement starts in
    // a window it may have scrolled (see LanesEditor.barsAt).
    minAt:      {type: Number,  default: -Infinity},
    // Region markers, as [{id, at, side, color}] -- `at` in the lane's own t,
    // `side` 'l' or 'r' for which way the flag points.  Draggable, and what
    // they MEAN is the host's (see ui/curvePaint.paintMarkers).
    markers:    {type: Array, default: null},

    // Whether the t axis is TIME.  A transfer curve's is amplitude, so there is
    // nothing there to compress logarithmically and the toggle for it would be a
    // control that means nothing (see ui/FrameSpline.vue).
    timeAxis:   {type: Boolean, default: true},
    // Editor prefs; the host owns them (persists per component)
    logTime:    {type: Boolean, default: false},
    snap:       {type: Boolean, default: true},
    gridDiv:    {type: Number,  default: 16},
    // How much of the axis ONE BAR is, which is what `gridDiv` divides.  1 for
    // a shape whose length is a unit of its own; 1/bars for a clip, where the
    // grid is a note division and the shape is 90 of them (see
    // curveLane.Lane.gridStep).
    gridBase:   {type: Number,  default: 1},
    defaultPoints: {type: Array, default: () => [{t: 0, v: 0}, {t: 1, v: 1}]},
    // Handle radius, relative: a lane a few dozen px tall wants smaller dots
    // than a dialog-sized editor.  What can be GRABBED does not shrink with
    // them -- the reach stays the same whatever they are drawn at.
    handles:    {type: Number,  default: 1},
    // The phosphor the shapes are drawn in, which is the HOST's: the same view
    // is a Curve's cyan and a Map's gold (see voiceColor.js)
    hue:        {type: Number,  default: PHOSPHOR.cyan},
    // A sequence's steps painted on its clip, and the badge that picks what
    // they show: only where a host writes them (see LanesEditor.onSteps).  A
    // view that does not is left looking at what it cannot change.
    editSteps:  {type: Boolean, default: false},
  },


  emits: ['preview', 'change', 'hover', 'pick', 'clips', 'clip', 'newclip',
    'menu', 'drop', 'marker', 'gutter', 'help', 'update:logTime',
    'update:snap', 'update:gridDiv', 'openclip', 'steps', 'mode', 'cancel',
    'media', 'dragging', 'ruler'],


  // What the TOOLBAR needs to know, and nothing else: whether the wheel has
  // zoomed in, and how many points are selected.  The window and the selection
  // themselves are not reactive -- both are rewritten per pointer move -- and
  // none of that should re-render anything, since this view draws by hand (see
  // created).  Every write to either goes through a setter that keeps these in
  // step and redraws, which is also what stops a path from quietly forgetting
  // to.
  data() {return {zoomed: false, nPicked: 0}},


  watch: {
    offRows: {handler() {this.wantDraw()}, deep: true},
    gutter:  {handler() {this.wantDraw()}, deep: true},
    rowSizes: {handler() {this.wantDraw()}, deep: true},

    // An edit echoing back is one row; a window that moved is all of them.  An
    // empty answer means nothing this could account for, so the whole picture
    // is rebuilt rather than trusted (see echoed).
    lanes: {handler() {
      const rows = this.echoed()
      this.wantDraw(rows?.size ? rows : undefined)
    }, deep: true},

    bipolar()    {this.wantDraw()},
    logTime()    {this.wantDraw()},
    hue()        {this.wantDraw()},
    handles()    {this.wantDraw()},
    scaleLabel() {this.wantDraw()},
    valueFmt()   {this.wantDraw()},
    snap()       {this.wantDraw()},
    gridDiv()    {this.wantDraw()},
    gridLines()  {this.wantDraw()},
    rowH()       {this.wantDraw()},
    gap()        {this.wantDraw()},
    scrollTop()  {this.wantDraw()},
    margins:     {handler() {this.resize()}, deep: true},
    loop:        {handler() {this.wantDraw()}, deep: true},
    // ...and the clip on the pointer, whose picture may arrive after it does
    ghost()      {this.wantDraw()},
    cursor()     {this.wantPaint()},   // per-frame: blit the cache, then these
    head()       {this.wantPaint()},
    playheads()  {this.wantPaint()},
    ruler:       {handler() {this.wantDraw()}, deep: true},
    readout:     {handler() {this.wantPaint()}, deep: true},

    // ...and the tools onto whatever bar they belong on.  Keyed so they sit
    // left of what a host's own views add (see ui/panelTools.js).
    tools: {immediate: true,
      handler(items) {this.bar.set('20:curve', withHelp(this, items))}},
  },


  // Not reactive: the shapes committed but not yet echoed back (see commitAll),
  // the frame a draw is waiting on, the per-pixel sample buffer, the selection,
  // and the zoom window -- everything here redraws by hand.
  created() {
    this.pending  = new Map    // lane -> the shape the host has been told
    this.cw = this.ch = 0      // the canvas in CSS px, and its bitmap's scale
    this.scale    = 1          // (see resize)
    this.scene    = new Scene  // the picture between frames (see draw)
    this.raf      = null
    this.want     = null
    this._ys      = null
    this.drag     = null
    this.selected = null       // {lane, index}, whose handles are drawn
    this.picked   = new Map    // lane -> Set of point indexes
    this.zwin     = null       // {t0, t1, v0, v1}, null = the whole content
    this.free     = false      // Alt held: this gesture ignores the snap
    this.hover    = null       // where the pointer is, for the readout
    this.hot      = null       // ...and the dot it is ON (see hotTo)
    this.dragId   = null       // the pointer a drag has captured
    this.seen     = null       // the shapes last seen from the host (see echoed)
    this.seenAx   = null       // ...and their axes, which a pan moves
    this.dirty    = null       // which rows are stale; null = all (see wantDraw)
    this.pendClip = null       // a committed clip placement, until it echoes back
    this.pendCopy = null       // ...and a committed Ctrl-drag copy, likewise
    this.clipSel  = new Set    // which CLIPS are selected, by entry index
    this.seenSel  = null       // ...and the entries that was true of (see below)
    this.ghostAt  = null       // ...and where a clip waiting to be put down is
    this.cutAt    = null       // ...and where the Cut tool would cut
    this.pendMark = null       // a committed marker, until it echoes back
    this.pendSeq  = new Map    // committed step values, likewise (see seqOf)
    this.helpPart = null       // what the help was last told (see helpTo)
    this.lastStep = null       // the last press on a step (see onDown)
    this.marks    = []         // what the overlay drew last frame (see paint)
    this.tl       = new Timeline((name, v) => this.$emit('ruler', name, v))
    this.inTL     = false      // a gesture on the timeline is under way
  },


  mounted() {
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(this.$refs.root)
    this.resize()
  },


  unmounted() {
    this.ro?.disconnect()
    if (this.raf) cancelAnimationFrame(this.raf)
    this.bar.drop('20:curve')
  },


  computed: {
    // Where each row starts, worked out once per change of sizes rather than
    // on every read of the rows (see rows)
    rowLayout() {return Rows.layout(this.rowSizes, this.rowH, this.gap)},


    // What the entries ARE, as the clips they name.  The clip selection is held
    // as indexes into them, and an index only means anything while the list
    // still names the same clips in the same order (see selectClips).
    //
    // A VALUE and not the array's identity: `lanes` is rebuilt for any change
    // of view -- a zoom, a pan, a resize -- and every one of those handed over
    // a new array naming exactly the same clips.  Measuring identity meant a
    // wheel zoom cleared the selection (Joseph, 2026-09-21).
    //
    // Computed, so it is worked out once per rebuild rather than once per
    // entry per frame: `clipPicked` is asked for every block that is drawn.
    entryStamp() {
      return (this.lanes ?? []).map(l => `${l?.lane}:${l?.at}`).join()
    },


    // The toolbar these tools go on: the host's where there is one, else the one
    // drawn below.  A COMPUTED because `provide` reads it and that runs before
    // `created` -- and cached, so it is one registry and not one per read
    // (nothing reactive is in it).
    bar() {return this.panelTools ?? makeTools()},


    // What this view puts on the toolbar above it, wherever that is.
    //
    // The view tools go up only where the view is this one's to move: a stack
    // owns its timeline and its own bar already carries the snap and the zoom,
    // so publishing a second set would be two controls for one thing.  The
    // ERASE tool goes up either way -- the selection is what only this view can
    // know, so nothing else could offer it.
    tools() {
      const own = this.ownsView
      const div = [4, 8, 16, 32, 64, 128]

      return [
        own && this.timeAxis && {key: 'log-time', icon: 'line-chart',
          title: 'Logarithmic time display', on: () => this.logTime,
          act: () => this.$emit('update:logTime', !this.logTime)},
        own && {key: 'snap', icon: 'lock', title: 'Snap to grid',
          on: () => this.snap,
          act: () => this.$emit('update:snap', !this.snap)},
        own && {key: 'grid', choices: div, title: 'Grid size',
          labels: Object.fromEntries(div.map(d => [d, `1/${d}`])),
          value: () => this.gridDiv,
          act: v => this.$emit('update:gridDiv', +v)},
        own && {sep: true},
        own && {key: 'fit', icon: 'search-minus', title: 'Fit the whole shape',
          off: () => !this.zoomed, act: () => this.fit()},
        {key: 'erase', icon: 'eraser', title: 'Delete the selected points',
          off: () => !this.canErase, act: () => this.removePicked()},
        own && {key: 'reset', icon: 'undo', title: 'Reset to the default shape',
          act: () => this.reset()},
      ].filter(Boolean)
    },


    // Whether the erase tool has anything to act on.  Reactive, so the button is
    // dead until something is selected -- which is also what says the selection
    // is a thing the toolbar knows about.
    canErase() {return 0 < this.nPicked},


    // Horizontal grid lines: always fractions of the value range, which every
    // lane shares, so they are one list whatever the stack holds
    hLines() {
      const out = []
      for (let i = 1; i < this.gridDiv; i++) out.push({v: i / this.gridDiv})
      for (const v of TICKS) out.push({v, major: true})

      return out
    },
  },


  methods: {
    // --- the shapes ----------------------------------------------------------
    // The last shape lane `i`'s host has been TOLD about, which is what the next
    // edit starts from and what abandoning a drag goes back to.
    //
    // Not the prop outright: a commit is a worker round trip, so it still holds
    // the shape from before the last edit for a frame or more.  Cloning the prop
    // to edit silently threw the last edit away if the two came in quick
    // succession, and could index past the end of it where that edit had added a
    // point (see commitAll).
    settled(i) {return this.pending.get(i) ?? this.lanes[i]?.points ?? []},


    // ...and the one to render and hit-test: the live working copy while a drag
    // is touching that lane, else the settled one.  A method, not a computed, so
    // it re-reads the non-reactive drag state every draw -- a cached computed
    // froze the curve mid-drag.
    shape(i) {return this.drag?.works.get(i) ?? this.settled(i)},


    // How much of a lane's own t one window's width is worth.  This is what
    // makes a group draggable ACROSS lanes: they are different lengths, so the
    // delta that is shared between them is a distance along the WINDOW, and each
    // lane converts it by this (see onMove's group branch).
    spanOf(i) {
      const a = this.lanes[i]?.axis
      return a ? a.end - a.start : 1
    },


    // --- the geometry --------------------------------------------------------
    // The whole drawing area: the canvas less the margins the host asked for,
    // less whatever the scrollbars take.  Inside the plot rather than outside,
    // so nothing about those margins changes when a zoom appears.
    area() {
      const m = this.margins

      // The scrollbars' room is reserved WHENEVER they can appear, not only
      // while they are there: taken as they appeared, the plot shrank and
      // everything in it jumped up -- the axis labels landing under the bar
      // that had just displaced them (Joseph, 2026-09-20).
      const sb = this.ownsView ? SB : 0

      return {x: m.l, y: m.t,
        w: this.cw - m.l - m.r - sb,
        h: this.ch - m.t - m.b - sb}
    },


    // Where the rows are: all of it pure arithmetic, and none of it here (see
    // ui/curveLane.Rows).  Rebuilt per read for the same reason a Lane is --
    // it captures the area and the scroll offset, so everything one handler
    // does is against one snapshot.
    rows() {
      return new Rows({area: this.area(), rowH: this.rowH, gap: this.gap,
        count: this.nRows(), scrollTop: snapPx(this.scrollTop, this.scale),
        layout: this.rowLayout, scale: this.scale})
    },


    // How many rows there are, and which one an ENTRY is in.  One row per entry
    // unless the host says otherwise, which is what keeps every view but a clip
    // stack exactly as it was.
    nRows()    {return this.rowCount || this.lanes.length},
    // Which row an entry draws in -- the row a clip is being dragged INTO while
    // that is happening, so the preview follows the pointer between lanes
    rowIdx(i) {
      const d = this.drag
      if (d?.clip === i && d.row != null) return d.row

      if (d?.group?.has(i) && d.drow)
        return clamp((this.lanes[i]?.row ?? i) + d.drow, 0, this.nRows() - 1)

      const p = this.pendNow()
      if (p?.entry === i && p.row != null) return p.row

      if (p?.group?.has(i) && p.drow)
        return clamp((this.lanes[i]?.row ?? i) + p.drow, 0, this.nRows() - 1)

      return this.lanes[i]?.row ?? i
    },


    // A clip's placement while it is being dragged: its own until the gesture
    // moves it.  The preview lives HERE and not in the `lanes` prop, because
    // that prop is watched deeply -- rebuilding it per pointer move would
    // redraw the whole canvas for a gesture that moves one clip.
    //
    // The content rides along: a move takes its axis with it untouched, and an
    // edge moved by `dn` in window units moves the axis by `dn * cpw` -- the
    // same arithmetic as engine/clips.edgeTo, in the units this view works in.
    // The host commits the authoritative version on release.
    dragSpan(i) {
      const d = this.drag

      if (d?.clip === i && d.at != null && !d.copy) return d.span

      // Every other clip in the gesture, by the one delta.  Not for a COPY:
      // the originals stay put and what follows the pointer is drawn beside
      // them (see the overlay).
      if (d?.group?.has(i) && d.dn && !d.copy) {
        const s = this.lanes[i]?.span
        if (s) return {start: s.start + d.dn, end: s.end + d.dn}
      }

      const p = this.pendNow()
      if (p?.entry === i) return p.span

      // ...and every other clip the COMMIT carried, by that same delta, until
      // the round trip lands
      if (p?.group?.has(i) && p.dn) {
        const s = this.lanes[i]?.span
        if (s) return {start: s.start + p.dn, end: s.end + p.dn}
      }

      return null
    },


    // ...and the axis that goes with it, for an edge drag
    dragAxis(i) {
      const d = this.drag
      if (d?.clip === i && d.axis) return d.axis

      return this.pend(i)?.axis ?? null
    },


    // The commit still waiting on its round trip, or null.  NOT `pending`,
    // which is the Map of committed SHAPES this view already had -- an instance
    // field wins over a method of the same name, so the method was simply not
    // there (Joseph, 2026-09-21).
    //
    // Retired the moment
    // the host hands over a different `lanes` -- which is the round trip
    // arriving, whatever it turned that clip into: a move can split a
    // neighbour, so the entry INDEX after it is not the one that went out.
    pendNow() {
      const p = this.pendClip
      if (!p) return null

      if (p.seen !== this.lanes) {
        this.pendClip = null
        return null
      }

      return p
    },


    // ...for the clip the pointer had.  Every OTHER clip the gesture carried is
    // held by the same DELTA the drag drew it with (see dragSpan, rowIdx): only
    // this one was, so a move of several snapped the rest back to where the
    // prop still said they were, for the frame or more the round trip takes
    // (Joseph, 2026-09-21).
    pend(i) {
      const p = this.pendNow()
      return p?.entry === i ? p : null
    },

    // Which entries draw in row `r`, in the order the host listed them
    inRow(r) {
      const out = []
      for (let i = 0; i < this.lanes.length; i++)
        if (this.rowIdx(i) == r) out.push(i)

      return out
    },


    plotOf(i)  {return this.rows().plot(this.rowIdx(i))},
    rowOf(i)   {return this.rows().row(this.rowIdx(i))},


    // An entry's own rect and the slice of its shape that rect shows.
    //
    // An entry spanning part of the row is CLAMPED to the plot, and its axis
    // narrowed by however much was cut off.  Two reasons it has to be here
    // rather than in what the host passes: the host works in window units and
    // does not know where the plot is, and an unclamped rect would be sampled
    // per pixel across its whole width -- a clip a thousand bars long, zoomed
    // in, is a buffer nobody can allocate.
    //
    // Null where none of it is on screen at all.
    entryOf(i) {
      const p = this.plotOf(i)
      const s = this.dragSpan(i) ?? this.lanes[i]?.span

      if (!s) return {rect: p, axis: this.lanes[i]?.axis}

      // Its edges on the pixel grid the plot is on (see curveLane.Rows.onGrid),
      // and its axis the slice of the shape that rect shows
      const x0 = this.xAt(s.start), x1 = this.xAt(s.end)
      const cx = Math.max(snapPx(x0, this.scale), p.x)
      const cw = Math.min(snapPx(x1, this.scale), p.x + p.w) - cx

      if (cw <= 0 || x1 <= x0) return null

      const a  = this.dragAxis(i) ?? this.lanes[i]?.axis ?? {start: 0, end: 1}
      const sc = (a.end - a.start) / (x1 - x0)

      return {
        rect: {x: cx, y: p.y, w: cw, h: p.h},
        axis: {start: a.start + (cx - x0) * sc,
          end: a.start + (cx + cw - x0) * sc},
      }
    },
    // What the shared axis runs over: the plot's extent, which is the area less
    // the pad at either end (see ui/curveLane.Rows.span)
    span()     {return this.rows().span()},
    stack()    {return this.rows().box()},
    laneAt(y)  {return this.rows().at(y)},
    rowOff(y)  {return !!this.offRows[this.laneAt(y)]},

    // Which part of the label column a point is on: a lane's fold box or the
    // rest of its label, a band's fold box or the rest of it, or none of them.
    // A member's box is indented as its label is, and the indent is its
    // group's header, which runs down beside its lanes (Joseph, 2026-09-29).
    //
    // ...and its buttons: the pair in the corner above it, and the one under
    // the last label.  Anywhere else there is none of them.
    gutterAt(x, y) {
      const g = this.gutter, w = this.margins.l
      if (!g || x < 0 || w <= x) return null

      const on = r => r.x <= x && x < r.x + r.w && r.y <= y && y < r.y + r.h
      if (y < this.margins.t)
        return g.all && allBoxes(this.cornerCell()).find(on)?.part || null

      const b = this.stack()
      if (b.y + b.h <= y)
        return g.add && on(addBox(this.addCell())) ? 'add' : null

      const band = this.rows().bandAt(y)
      if (0 <= band) return x < FOLD_W ? 'gfold' : 'group'

      const x0 = this.gutter.rows?.[this.laneAt(y)]?.indent ?? 0
      return x < x0 ? 'group' : x < x0 + FOLD_W ? 'fold' : 'label'
    },


    // Where the label column's buttons go: the corner above it, and the row
    // under its last label
    cornerCell() {return {x: 0, y: 0, w: this.margins.l, h: this.margins.t}},

    addCell() {
      const b = this.stack()
      return {x: 0, y: b.y + b.h, w: this.margins.l, h: ADD_H}
    },


    // A press on the timeline under a band: nothing there is any lane's
    inBand(y) {return 0 <= this.rows().bandAt(y)},


    // The pointer over the label column: a fold box lights and the cursor says
    // what a press does.  True where it handled it.
    hoverGutter(x, y, e) {
      const part = this.gutterAt(x, y)
      const fold = part == 'fold' || part == 'gfold'
      const btn  = fold || BUTTONS.has(part)
      const hot  = fold ? `${part}:${this.laneAt(y)}` : btn ? part : null
      const c    = this.$refs.canvas

      if (hot !== this.gutterHot) {
        this.gutterHot = hot
        this.wantDraw()
      }

      const tip = TIPS[part] ?? ''
      if (c && c.title != tip) c.title = tip
      if (!part) return false

      const want = btn ? 'pointer' : e?.buttons ? 'grabbing' : 'grab'
      if (c && c.style.cursor != want) c.style.cursor = want

      return true
    },


    // Which part of the canvas the help should explain -- a part of the label
    // column, a clip's mode badge, its steps, or null for the view at large --
    // told once, as that changes, since the canvas is one element and the
    // help's own hover never fires again inside it (see help/panel.helpAt)
    helpTo(part) {
      if (part === this.helpPart) return
      this.helpPart = part
      this.$emit('help', part)
    },


    // ...and which part of a clip that is
    clipPart(x, y) {
      const on = this.clipUnder(x, y)
      if (this.onBadge(on, x, y)) return 'mode'

      return this.stepsAt(on, x, y) ? 'steps' : null
    },


    // Which clips are selected.  The GRID's rules, because a clip is an object
    // on a surface exactly as a component is (see components/GridSelection.vue
    // and docs/Mouse_Input.md):
    //
    //   plain press   what is under it, replacing the selection -- but not
    //                 until the RELEASE where it is already in one, so a drag
    //                 of a group does not collapse it first
    //   Ctrl          toggles that one and leaves the rest
    //   empty space   clears it
    //
    // Held as entry indices, and dropped when those indices stop meaning what
    // they meant: an edit can split, merge or delete clips, so an index that
    // survives the round trip is not something this can assume.
    //
    // Against `entryStamp` and not against the ARRAY -- `lanes` is rebuilt for
    // any change of view at all, so measuring identity meant a wheel zoom
    // cleared the selection (Joseph, 2026-09-21).
    selectClips(set) {
      const was = this.clipSel

      this.clipSel = set
      this.seenSel = this.entryStamp

      const rows = new Set
      for (const i of [...was, ...set]) rows.add(this.rowIdx(i))

      this.wantRows(rows)
      this.$emit('clips', [...set])
    },


    clipPicked(i) {
      if (this.seenSel !== this.entryStamp) return false

      return this.clipSel.has(i)
    },


    toggleClip(i) {
      const next = new Set(this.clipPicked(i) ? this.clipSel : [])
      if (this.clipPicked(i)) next.delete(i)
      else next.add(i)

      // Ctrl keeps what was there; a fresh set means the old one had lapsed
      if (this.seenSel === this.entryStamp)
        for (const k of this.clipSel) if (k != i) next.add(k)

      this.selectClips(next)
    },


    // What part of a CLIP a press landed on: its name strip is the grip, its
    // vertical edges are the trims, and everything else is the shape inside it.
    // Nothing at all for an entry that is not a clip -- a view of one lane a row
    // has no chrome and never had (see entryOf).
    clipHit(i, x, y) {
      const e = this.lanes[i]?.span && this.entryOf(i)
      if (!e) return null

      const r = e.rect
      const h = this.headerOf(i)

      if (y < h.y || r.y + r.h < y) return null

      // The edges first: they overlap the header, and a press in the corner is
      // far more likely to be aiming at the edge than at the name
      if (Math.abs(x - r.x) <= EDGE) return 'l'
      if (Math.abs(x - (r.x + r.w)) <= EDGE) return 'r'

      // ...then the REPEAT boundary, which is a handle under either tool and
      // means a different thing in each (see startEdge)
      if (this.repEdge(i, x)) return 'bars'

      return y < r.y ? 'move' : null
    },


    // Where the first repeat falls, if the pointer is on it.  Only the FIRST:
    // it is the one that says how long the curve is, and the rest are copies of
    // that answer -- dragging the fourth to mean the same thing would move it
    // four times as far per pixel.
    repEdge(i, x) {
      const L = this.laneOf(i)
      if (!L.repeat) return false

      const at = L.xOf(Math.floor(L.axis.start) + 1)

      return Math.abs(x - at) <= EDGE &&
        at < (this.entryOf(i)?.rect.x ?? 0) + (this.entryOf(i)?.rect.w ?? 0)
    },


    // A clip's header: the space between the top of its row and the top of its
    // plot, which is the row GAP and is not part of any lane's axis.
    //
    // There rather than over the plot (Joseph, 2026-09-19): over it, a point
    // near the top of a clip sits under the grip and the two fight for every
    // press.  In the gap there is nothing to collide with -- the points cannot
    // reach it, because it is not plot.
    headerOf(i) {
      const r = this.entryOf(i)?.rect ?? this.plotOf(i)
      const w = this.rows().row(this.rowIdx(i))

      return {x: r.x, y: w.y, w: r.w, h: Math.max(1, r.y - w.y)}
    },


    // What a gesture on entry `i`'s body edits in place (see
    // ui/clipPaint.ClipPaint.edit): 'points' for a curve, which is every entry
    // of a view without clips, 'steps' for a sequence, and null for a clip
    // that only opens
    editOf(i) {
      const e = paintOf(this.lanes[i]?.kind).edit
      return e == 'steps' && !this.editSteps ? null : e
    },


    // Whether its content has a phase to slide -- what the Time tool acts on.
    // A sequence has none: its steps start with the clip (see clipKinds).
    phasedOf(i) {return KINDS[this.lanes[i]?.kind]?.phased ?? true},


    // Which of its values a clip shows and edits, as the mode itself
    modeOf(i) {return paintOf(this.lanes[i]?.kind).modeOf(this.lanes[i])},


    // What its header badge says, or null for a kind with nothing to cycle
    badge(i) {
      const m = this.editSteps && this.modeOf(i)

      return m && 1 < paintOf(this.lanes[i]?.kind).modes.length
        ? m.short ?? m.label[0] : null
    },


    // Whether the pointer is on that badge.  Not on a clip switched off, which
    // offers nothing (see cursorAtOf).
    onBadge(i, x, y) {
      const b = 0 <= i && !this.lanes[i].off && this.badge(i) &&
        badgeOf(this.headerOf(i))

      return !!b && b.x <= x && x <= b.x + b.w && b.y <= y && y <= b.y + b.h
    },


    // Whether a press here paints a clip's STEPS: on its plot, under Pointer,
    // on a clip and a lane that are switched on.  Its edges yield to them (see
    // gripAt).
    stepsAt(i, x, y) {
      if (i < 0 || this.editOf(i) != 'steps' || this.tool != 'point' ||
          this.lanes[i].off || this.rowOff(y)) return false

      const r = this.entryOf(i)?.rect
      return !!r && r.x <= x && x <= r.x + r.w && r.y <= y && y <= r.y + r.h
    },


    // The sequence entry `i` shows: the drag's working values while one is
    // painting it, and what was committed until the echo brings it back -- the
    // round trip `settled` holds a shape across (see commitSteps)
    seqOf(i) {
      const s = this.lanes[i]
      const d = this.drag
      if (!s?.seq) return s?.seq

      if (d?.mode == 'steps' && d.lane === i) return {...s.seq, [d.key]: d.vals}

      let out = s.seq
      for (const [k, p] of this.pendSeq) {
        if (p.lane !== s.lane || p.at !== s.at) continue

        if (s.seq[p.key] !== p.was) this.pendSeq.delete(k)
        else out = {...out, [p.key]: p.vals}
      }

      return out
    },


    // The clip a point is actually ON, or -1.  `entryAt` falls back to the
    // row's first entry so a press always names something to edit; this is the
    // question with no fallback -- is there a clip here at all.
    clipUnder(x, y) {
      for (const i of this.inRow(this.laneAt(y))) {
        const e = this.lanes[i]?.span && this.entryOf(i)
        if (e && e.rect.x <= x && x <= e.rect.x + e.rect.w) return i
      }

      return -1
    },


    // Which marker a press landed on, or null.  Only in the top band, where the
    // flag is: the line runs the height of the plot and grabbing it anywhere
    // would take every press meant for the curve behind it.
    markerAt(x, y) {
      if (!this.markers?.length) return null

      const L = this.laneOf(0)
      const r = L.rect

      // The flag, and the LINE under it.  Both: the flag is the sure grab and
      // the line is where the eye goes, so refusing the line made the marker
      // feel stuck (Joseph, 2026-09-19).
      //
      // On the line it yields to a point -- over the plot the two overlap, and
      // the point is the thing that can only be grabbed there.
      if (y < r.y - MARK_H || r.y + r.h < y) return null

      if (r.y < y && (0 <= L.hitPoint(x, y) || L.hitHandle(x, y))) return null

      let at = null, best = MARK_H

      for (let i = 0; i < this.markers.length; i++) {
        const d = Math.abs(x - L.xOf(this.markers[i].at))
        if (d < best) {best = d; at = i}
      }

      return at
    },


    // ...and held on its own side of the others.  A start cannot pass an end,
    // nor an end a start: clamped HERE rather than on the commit, or the drag
    // draws it somewhere the host will not put it and it snaps back on release
    // (Joseph, 2026-09-19).
    markBound(id, at) {
      const me = this.markers.find(m => m.id == id)
      if (!me) return at

      let lo = -Infinity, hi = Infinity

      for (const m of this.markers) {
        if (m.id == id || m.side == me.side) continue

        const at = this.pendAt(m.id) ?? m.at

        if (m.side == 'r') hi = Math.min(hi, at - MARK_GAP)
        else lo = Math.max(lo, at + MARK_GAP)
      }

      return clamp(at, lo, hi)
    },


    // Where a marker was PUT, until the host says so itself.  Retired by the
    // prop being handed over again, whatever it then says: the host may clamp
    // what it was given, and its answer is the one that stands.
    pendAt(id) {
      const p = this.pendMark
      if (!p) return null

      if (p.seen !== this.markers) {
        this.pendMark = null
        return null
      }

      return p.id == id ? p.at : null
    },


    // A marker's position snapped, in the LANE's t: the host snaps in its own
    // units, so this goes out through the window and back
    markSnap(t) {
      const L = this.laneOf(0)
      return L.rawT(this.xAt(this.clipSnap(this.atOf(L.xOf(t)))))
    },


    // Whether this view is a stack of clips at all, which is what decides
    // whether empty lane space is somewhere to MAKE one
    hasClips() {return this.lanes.some(l => l?.span)},


    // Which ENTRY a point is on: the row it is in, then the entry in that row
    // whose span covers it -- the last one that does, so an entry drawn over
    // another is the one that answers, as it is the one that is seen.
    //
    // Falls back to the row's first entry where nothing covers it, so a press
    // in a gap still names the lane it is in and a stack of one entry a row is
    // the same question it always was.
    entryAt(x, y) {
      const r  = this.laneAt(y)
      const in_ = this.inRow(r)
      let out  = in_.length ? in_[0] : 0

      for (const i of in_) {
        const e = this.entryOf(i)
        if (e && e.rect.x <= x && x <= e.rect.x + e.rect.w) out = i
      }

      return out
    },
    visible()  {return this.rows().visible(this.ch)},


    // What a row is putting out where no clip is: between them, and past the
    // last one.  Derived from the entries HERE rather than handed over by the
    // host, because the entries carry the live drag -- a gap taken from a prop
    // only moved when the edit committed, so the lines sat where the clips used
    // to be for the whole of a drag (Joseph, 2026-09-19).
    gapsIn(ri, row) {
      const on = this.inRow(ri)
        .filter(i => this.lanes[i]?.span)
        .map(i => ({i, s: this.dragSpan(i) ?? this.lanes[i].span}))
        .sort((a, b) => a.s.start - b.s.start)

      const out = []
      let prev  = null

      for (const {i, s} of on) {
        if (prev && prev.s.end < s.start - 1e-9)
          out.push({x0: this.xAt(prev.s.end), x1: this.xAt(s.start),
            v: this.endValue(prev.i)})

        if (!prev || prev.s.end < s.end) prev = {i, s}
      }

      // ...and past the last clip, out to the end of the row
      if (prev && prev.s.end < 1)
        out.push({x0: this.xAt(prev.s.end), x1: row.x + row.w,
          v: this.endValue(prev.i)})

      // ...but not where that is zero, which is only a line along the bottom
      // (or the middle) of the lane saying nothing (Joseph, 2026-09-29)
      const zero = this.bipolar ? 0.5 : 0
      return out.filter(g => 1e-6 < Math.abs(g.v - zero))
    },


    // What entry `i` is putting out as it ENDS, which is what the gap after it
    // holds.  The limit from INSIDE: a clip that ends exactly on a repeat wraps
    // to 0, and reading that literally would hold its first value (see
    // engine/clips.endValues, which says the same thing in bars).
    endValue(i) {
      const L = this.laneOf(i)
      const t = L.axis.end - Math.floor(L.axis.end)

      return sampleCurve(L.points, t || 1)
    },


    // The ENTRIES on those rows, which is what a band select and anything else
    // walking what is on screen wants: a row can hold several clips, so the
    // rows are not the things to iterate (see inRow).
    visibleEntries() {
      const out = []
      // ...drawn, and not just shown for a band over them
      for (const r of this.visible())
        if (this.rows().row(r).h) out.push(...this.inRow(r))

      return out
    },


    // Lane i's geometry, built from where everything stands NOW (see
    // ui/curveLane.js).  Once per lane per draw and once per gesture, rather
    // than derived per call: that is what captures the rect and the window, and
    // it means the pointer code cannot observe a half-changed view -- everything
    // one handler does is against one snapshot.
    laneOf(i) {
      const s   = this.lanes[i] ?? {}
      const hot = this.hot?.lane === i ? this.hot : null
      const e   = this.entryOf(i) ?? {rect: this.plotOf(i), axis: s.axis}

      // Repeating is a fact about the axis, not a flag the host sets: a drag
      // that takes a clip past its curve's length starts repeating THEN, and
      // waiting for the commit drew the shape shrinking into the clip instead
      // (Joseph, 2026-09-19).
      // ...or because the drag has taken it across one: a clip repeats the
      // moment its slice CROSSES a boundary, which a clip started part-way into
      // its curve does before it is a whole curve long
      // A loop makes the period the loop's width, so "crosses a boundary" is
      // asked in those units (see curveLane.Lane.period)
      const w   = s.loop ? Math.max(1e-9, s.loop.to - s.loop.from) : 1
      const rep = !!s.repeat || (!!s.span && e.axis &&
        Math.floor((e.axis.end - 1e-9) / w) > Math.floor((e.axis.start + 1e-9) / w))

      // The loop slides with the AXIS, and a drag moves the axis before
      // anything is committed.  Both are built from the clip's offset into its
      // curve -- they are the same number (see LanesEditor.laneSpecs) --
      // so taking the loop from the committed spec left it standing still for
      // the whole of a left-edge drag, and the repeat boundaries only moved on
      // the drop.  A right-edge drag looked right by luck: its axis START never
      // moves (Joseph, 2026-09-20).
      //
      // Off the UNCLIPPED axis: `e.axis` is cut to what is on screen, so a clip
      // running off the left of the window would put the loop's origin at the
      // window edge instead of at the clip's own start.
      const a0   = this.dragAxis(i) ?? s.axis
      const loop = s.loop && a0
        ? {from: a0.start, to: a0.start + (s.loop.to - s.loop.from)} : s.loop

      return new Lane({rect: e.rect, view: this.view(), axis: e.axis,
        // The shape is the DRAG's working copy where there is one; everything
        // else a painter reads comes off the spec, which the host filled from
        // the kind (see clipKinds.ClipKind.view)
        //
        // Points only where points are what it edits: every clip carries a
        // flat line for the gap after it (see clipPaint.clipSpec), and its two
        // endpoints, drawn nowhere, took the presses meant for a sequence's
        // steps or a pattern's block.
        points: this.editOf(i) == 'points' ? this.shape(i) : [],
        notes: s.notes, seq: this.seqOf(i), peaks: s.peaks, audio: s.audio,
        mode: s.mode,
        beats: s.beats, logTime: this.logTime && !rep,
        repeat: rep, loop, snap: this.snap,
        free: this.free, snapTo: s.snapTo, gridDiv: this.gridDiv,
        gridBase: this.gridBase,
        handles: this.handles, inset: !!this.rowH && this.editOf(i) == 'points',
        bezier: !!s.bezier,
        selected: this.selected?.lane === i ? this.selected.index : null,
        hotPoint: hot?.point, hotBend: hot?.bend})
    },


    // --- the shared axis -----------------------------------------------------
    // Window position (0..1 across the plot) <-> canvas x.  A lane's own `axis`
    // is what puts its t on this, so these two and Lane.xOf agree by
    // construction -- which is why a grid line mapped once lands on the same x
    // in every lane.  Over the SPAN and not the area: the pad at either end is
    // painted lane but holds no position (see span).
    xAt(n) {
      const s = this.span(), z = this.view()
      return s.x + (n - z.t0) / (z.t1 - z.t0) * s.w
    },


    // Unclamped: a host sharing one cursor down a stack gets where the pointer
    // actually is, even past the end of a lane shorter than the window -- or in
    // the pad, which is where a press at the very start or end of it lands
    atOf(x) {
      const s = this.span(), z = this.view()
      return z.t0 + (x - s.x) / s.w * (z.t1 - z.t0)
    },


    // --- the zoom window -----------------------------------------------------
    // What the view has to be able to REACH (see ui/curveLane.contentOf).  Not
    // off a lane, and it cannot be: which scrollbars there are decides the plot
    // rect, and a lane is built FROM that rect.
    content() {
      if (!this.ownsView) return FULL
      const at = this.selected?.lane ?? 0

      return contentOf(this.shape(at), this.selected?.index ?? null,
        !!this.lanes[at]?.bezier)
    },


    // ...and the part of it on show: the zoom window where there is one, and
    // otherwise the SHAPE's own box and not the content.
    //
    // Which is the difference between resizing the plot and rescaling it
    // (Joseph, 2026-09-02).  Defaulted to the content, a handle dragged off the
    // top shrank the whole curve to fit it in -- the shape moved because
    // something beside it did.  The scale is the shape's, the content is what
    // the scrollbars scroll over, and a handle out there is reached by scrolling
    // to it (see bars).
    view() {return this.zwin ?? FULL},


    // Which scrollbars there are: one per axis whose view is a proper part of
    // the content.  Measured off the two rather than off a flag, so the bar that
    // appears when a handle leaves the box appears for the same reason the
    // zoom's does.
    //
    // NEVER where the host owns the view.  A bar is drawn INSIDE the plot (see
    // area), so one appearing takes 9px off the width -- and a stack a few px
    // narrower than the ruler above it maps every position to a slightly
    // different x, which is a shape that visibly disagrees with the timeline.
    bars() {
      if (!this.ownsView) return NO_BARS
      const c = this.content(), v = this.view()

      return {h: EPS < (c.t1 - c.t0) - (v.t1 - v.t0),
        v: EPS < (c.v1 - c.v0) - (v.v1 - v.v0)}
    },


    // Client -> canvas-buffer coords (rect may be CSS-scaled)
    ex(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientX - r.left) * (this.cw / r.width)
    },


    ey(e) {
      const c = this.$refs.canvas, r = c.getBoundingClientRect()
      return (e.clientY - r.top) * (this.ch / r.height)
    },


    // Synchronous, alone among these: setting a canvas's width CLEARS it, so
    // waiting a frame to draw is a frame of blank canvas.  Everything else is
    // queued (see wantDraw).
    //
    // Everything is drawn in CSS px, `cw` by `ch`, on a bitmap at the display's
    // resolution (see ui/Canvas.fitCanvas) -- and again when that moves.  The
    // canvas's own box, which the layout gives what the toolbar leaves.
    resize() {
      const {w, h, scale} = fitCanvas(this.$refs.canvas)

      this.scale = scale
      this.cw    = w
      this.ch    = h

      this.dirty = null       // a new box or new margins: all of it is stale
      this.draw()
    },


    // --- the selection -------------------------------------------------------
    // Set through here and nowhere else: the map is not reactive, so its SIZE is
    // what the toolbar reads, and going through one place is what stops a path
    // from changing the selection without redrawing the rings on it (see data).
    pickSet(next) {
      // The rings are drawn, so both the rows losing them and the rows gaining
      // them are stale -- and nothing else is
      const rows = new Set([...this.picked.keys(), ...next.keys()])

      this.picked  = next
      this.nPicked = [...next.values()].reduce((n, s) => n + s.size, 0)
      this.wantDraw(rows)
    },


    pickClear() {this.pickSet(new Map)},


    pickedIn(i) {return this.picked.get(i) ?? EMPTY},


    // Drop the committed copies once the host has echoed them back -- and ONLY
    // then.  A pan rebuilds the lane specs too (every lane's `axis` moves), and
    // clearing on that would flash the canvas back to the pre-edit shape for as
    // long as the round trip takes.
    //
    // Told apart by the IDENTITY of each lane's point array: an edit replaces
    // it, never mutates one in place, so a changed reference is exactly "an edit
    // arrived" and a moved window leaves every reference alone.
    //
    // Returns WHICH rows those were, so a commit into a twenty-lane stack
    // rebuilds one of them -- or null for "the view moved", where every lane's
    // axis went with it and all of them are stale.
    // Which lanes' SHAPES arrived is one question and whether the WINDOW moved is
    // another.  They have to stay apart: a copy is retired by its own shape
    // coming back and by nothing else, so answering the first with the second
    // would drop a committed shape on any pan that landed mid-round-trip -- and
    // the canvas would flash back to the pre-edit one for as long as it took.
    echoed() {
      const now = this.lanes.map(l => l.points)
      const ax  = this.lanes.map(l => l.axis)
      const was = this.seen, wax = this.seenAx
      const rows = new Set

      this.seen   = now
      this.seenAx = ax

      // A lane added or taken away and every index is suspect; otherwise it is
      // exactly the lanes whose array was replaced
      if (!was || was.length != now.length) this.pending.clear()
      else for (let i = 0; i < now.length; i++)
        if (now[i] !== was[i]) {
          rows.add(i)
          this.pending.delete(i)
        }

      if (!was || was.length != now.length || rows.size) this.prune()

      // ...and separately: a window that moved took every lane's axis with it,
      // so every row is stale whatever arrived
      const moved = !wax || wax.length != ax.length ||
        !ax.every((a, i) => sameAxis(a, wax[i]))

      return moved ? null : rows
    },


    // Whatever no longer exists leaves the selection, the shapes having changed
    // under it
    prune() {
      const next = new Map

      for (const [li, set] of this.picked) {
        const n = this.settled(li).length
        const keep = new Set([...set].filter(i => i < n))
        if (keep.size) next.set(li, keep)
      }

      const sel = this.selected
      if (sel && this.settled(sel.lane).length <= sel.index) this.selected = null

      this.pickSet(next)
    },


    // One point in or out of the group -- what Shift does to it, and what a Ctrl
    // press that never travelled turns out to have meant (see onDown)
    togglePick(li, i) {
      const next = copyPicks(this.picked)
      const set  = new Set(next.get(li))

      set.has(i) ? set.delete(i) : set.add(i)
      set.size ? next.set(li, set) : next.delete(li)

      this.selected = set.has(i) ? {lane: li, index: i} : null
      this.pickSet(next)
    },


    // --- pressing ------------------------------------------------------------
    onDown(e) {
      this.$refs.root.focus()
      if (this.inRuler(this.ex(e), this.ey(e)))
        return isPrimary(e) && this.downTL(e)

      // Which lane the press landed in, for a host whose own toolbar acts on one
      // of them.  Before the guards and on ANY button, since it is only saying
      // where the pointer is -- which is what the element each lane used to have
      // said with a `pointerdown` of its own.  Not on the label column, whose
      // presses are the host's to make a pick of (see `gutter`).
      if (!this.gutterAt(this.ex(e), this.ey(e)))
        this.$emit('pick', this.entryAt(this.ex(e), this.ey(e)))

      if (this.readonly) return

      // The right button erases steps, and nothing else here: everywhere but
      // on a sequence's steps it is the menu's (see onContext)
      if (isRemove(e)) {
        const x = this.ex(e), y = this.ey(e)
        const on = this.clipUnder(x, y)

        return this.stepsAt(on, x, y) && this.startSteps(e, on, x, y, true)
      }

      // Held for the whole gesture: the snap is bypassed by the key that was
      // down when it STARTED, so letting go of Alt mid-drag does not suddenly
      // snap what is being placed (see Lane.snapT)
      this.free = freeform(e)
      const x = this.ex(e), y = this.ey(e)

      // The middle button pans, wherever there is anywhere to pan to.  Not
      // swallowed where the host owns the view: a stack pans its own timeline
      // from a listener above this (see components/LanesEditor.onGridDown).
      if (isPan(e)) {
        if (!this.ownsView) return
        const b = this.bars()
        if (!b.h && !b.v) return

        e.preventDefault()
        this.drag = {mode: 'pan', x0: x, y0: y, z: {...this.view()},
          works: new Map, origs: new Map}
        return this.capture(e)
      }

      // The label column is the host's: which lane or band, and which part
      const part = this.gutterAt(x, y)
      if (part)
        return this.$emit('gutter', {part, row: this.laneAt(y), event: e})

      if (this.rowOff(y) || this.inBand(y)) return   // switched off: inert

      // A clip waiting to be put down takes the press, and that is all the
      // press does: nothing is selected, nothing is drawn, nothing is dragged
      if (this.ghost && isPrimary(e)) {
        e.preventDefault()
        return this.$emit('drop', this.ghostAtOf(x, y, e))
      }

      if (!isPrimary(e)) return

      // A scrollbar, which is over the plot and so is tested before anything in
      // it (see bars)
      const sb = this.hitBar(x, y)
      if (sb) {
        this.drag = {mode: 'scroll', axis: sb.axis, x0: x, y0: y,
          z: {...this.view()}, works: new Map, origs: new Map}
        // A press off the thumb jumps to it, so the bar works as a bar and not
        // only as a handle
        if (!sb.onThumb) this.scrollTo(sb.axis, sb.at, 0.5)
        return this.capture(e)
      }

      let li  = this.entryAt(x, y)
      const L = this.laneOf(li)

      // A marker, before anything in the lane under it: its flag sits in the
      // top band where a point could also be, and the marker is the thing you
      // can see there (see ui/curvePaint.paintMarkers)
      const mk = this.markerAt(x, y)

      if (mk != null) {
        this.drag = {mode: 'mark', id: this.markers[mk].id, at: this.markers[mk].at,
          x0: x, grab: x - L.xOf(this.markers[mk].at),
          works: new Map, origs: new Map}

        return this.capture(e)
      }

      // A clip's own chrome, before anything about the shape inside it: the
      // name strip moves it and the vertical edges trim it (see clipHit).
      // Selecting it is the `pick` above, which has already happened.
      const on   = this.clipUnder(x, y)
      const grip = this.gripAt(on, x, y)

      // A clip's mode badge is a button, under every tool (see cycleMode)
      if (this.onBadge(on, x, y)) return this.cycleMode(on)

      // A tool changes what the left button MEANS on the material, and nothing
      // else -- middle still pans, right still removes, Alt still ignores the
      // snap (see docs/Mouse_Input.md, Tools)
      if (this.hasClips() && this.tool != 'point') {
        // Time works on the LENGTHS: an edge sizes the clip, and the dashed
        // repeat boundary is where the curve's own length is set -- the one
        // control the toolbar used to carry (Joseph, 2026-09-19).
        // Time slides the clip's PHASE: the curve moves WITHIN the clip, and
        // the clip itself does not move at all -- not its place on the lane,
        // not either of its edges (Joseph, 2026-09-19).  Which is the one thing
        // no other gesture does, and the reason the tool exists.
        if (this.tool == 'time' && 0 <= on && this.phasedOf(on)) {
          this.selectClips(new Set([on]))
          return this.startEdge(e, on, 'phase', x, y)
        }

        if (this.tool == 'erase')
          return 0 <= on && this.$emit('clip', {entry: on, del: true})

        if (this.tool == 'cut')
          return 0 <= on &&
            this.$emit('clip', {entry: on, cut: this.snapClipAt(x, e)})

        // Draw DRAGS a clip out: a click alone is the same gesture with no
        // travel, and the host gives that one a default length (Joseph,
        // 2026-09-19).  Snapped at both ends, Alt off, as everything else is.
        // Draw ignores the grips entirely: dragging from the edge of a clip
        // draws a NEW one over it, which is what the tool is for -- taking the
        // edge instead made Draw behave as Pointer wherever a clip already was
        // (Joseph, 2026-09-19).  What it lands on is `place`'s business.
        if (this.tool == 'draw') {
          this.drag = {mode: 'range', row: this.laneAt(y),
            from: this.snapClipAt(x, e), to: this.snapClipAt(x, e),
            works: new Map, origs: new Map}

          return this.capture(e)
        }
      }

      if (grip) {
        li = on                        // the clip under the pointer, not the row's

        // Ctrl COPIES what is dragged and TOGGLES what is clicked, and which of
        // the two it was is settled on release by whether the pointer travelled
        // -- the pair the whole app uses (see docs/Mouse_Input.md, and the same
        // rule a point already follows above).
        const copy = ctrlKey(e)

        // ...and Shift ADDS, never removes: a graph has no order, so "extend to
        // here" comes to adding this one, and taking things back out is Ctrl's
        // (see docs/Mouse_Input.md, and GridSelection.addSelect, which says the
        // same about components).  It used to REPLACE, so a clip could be added
        // to a group by band but not by clicking (Joseph, 2026-09-21).
        if (extend(e)) this.selectClips(new Set([...this.clipSel, li]))

        // Already in the selection: leave it be, so a drag moves the whole
        // group.  A plain press on anything else replaces the selection.
        else if (!copy && !this.clipPicked(li)) this.selectClips(new Set([li]))

        const s = this.lanes[li].span
        const a = this.lanes[li].axis ?? {start: 0, end: 1}

        // A move carries every selected clip; a TRIM is the one under the
        // pointer alone -- two clips of different lengths cannot share one
        // edge, so there is nothing sensible for the others to do.
        const grp = grip == 'move' || copy ? new Set(this.clipSel) : new Set
        grp.add(li)

        this.drag = {mode: 'clip', clip: li, copy,
          side: copy ? null : grip == 'move' ? null
            : grip == 'bars' ? this.barsMode(e) : grip,
          x0: x, y0: y, at: this.atOf(x), span: {...s}, axis: {...a},
          span0: {...s}, axis0: {...a}, row: this.rowIdx(li), row0: this.rowIdx(li),
          group: grp, dn: 0, drow: 0,
          cpw: (a.end - a.start) / Math.max(1e-9, s.end - s.start),
          works: new Map, origs: new Map}

        this.selected = {lane: li, index: null}
        return this.capture(e)
      }

      // A lane folded to its clips' headers has no body to work on: past them,
      // a press bands
      if (this.flatAt(y)) return this.bandFrom(e, x, y)

      // A sequence's steps take a plain press, which writes the step under it
      // (see startSteps).  The second press of a double-click is left to the
      // double-click, which puts that step back (see onDblClick) -- on the same
      // spot it could only write again what the first press wrote.
      if (this.stepsAt(on, x, y) && !ctrlKey(e) && !extend(e)) {
        const p = this.lastStep
        this.lastStep = {t: e.timeStamp, x, y}

        if (p && e.timeStamp - p.t < DBL_MS &&
            Math.hypot(x - p.x, y - p.y) < DBL_PX) return

        return this.startSteps(e, on, x, y, false)
      }

      // Ctrl COPIES what is dragged and TOGGLES what is clicked -- the pair the
      // whole app uses (see docs/Mouse_Input.md), and which of the two it was is
      // settled on release by whether the pointer travelled, exactly as the
      // graph settles it (see components/DragGridAction).  On nothing it does
      // nothing: a Ctrl press on empty space that added a point would be a copy
      // gesture that quietly drew instead.
      if (ctrlKey(e)) {
        const i = L.hitPoint(x, y)
        if (i < 0) return       // nothing drawn changed either way

        // The format's cap is the format's, and it is PER LANE, so the gesture
        // stops at it rather than laying down points `pointsOf` would drop off
        // the end.  All or nothing: a copy that quietly left one lane out would
        // be worse than one that refused.
        //
        // ...and it SAYS so.  A gesture that does nothing at all, on a shape
        // that already has plenty of room on screen, reads as the copy being
        // broken rather than as a limit being reached (Joseph, 2026-09-19).
        for (const [k, src] of runOf(this.picked, li, i))
          if (MAX_POINTS < this.settled(k).length + src.length)
            return this.tooMany()

        return this.startDrag(e, 'copy', li, i)
      }

      // Shift is SELECTION: it toggles a point in and out of the group, or bands
      // one over empty space, and neither moves anything
      if (extend(e)) {
        const i = L.hitPoint(x, y)

        if (0 <= i) return this.togglePick(li, i)

        // Shift keeps what is selected and ADDS to it -- both kinds of it, since
        // which one a band picks is the view's and not the gesture's
        this.drag = {mode: 'band', x0: x, y0: y, x1: x, y1: y,
          base: copyPicks(this.picked), clips: new Set(this.clipSel),
          works: new Map, origs: new Map}
        return this.capture(e)
      }

      // The selected point's handles are on top of everything, since they are
      // drawn over the curve and often over a neighbouring point
      const h = L.hitHandle(x, y)
      if (h) return this.startDrag(e, 'handle', li, h.index, h.side)

      const i = L.hitPoint(x, y)

      if (0 <= i) {
        // A grouped point drags the group -- the whole group, across every lane
        // it spans.  Anything else is a single move and lets the group go.
        if (this.pickedIn(li).has(i) && 1 < this.nPicked)
          return this.startDrag(e, 'group', li, i)

        this.pickClear()
        return this.startDrag(e, 'move', li, i)
      }

      this.pickClear()
      if (this.hasClips() && this.clipSel.size) this.selectClips(new Set)

      const s = L.hitCurve(x, y)
      if (0 <= s) return this.startDrag(e, 'curve', li, s)

      // Empty space BANDS, and a DOUBLE-click is what creates -- the piano
      // roll's Pointer exactly, and for its reason: creation on the plain drag
      // makes the gesture you aim at a point with draw one instead, every time
      // the aim is off (Joseph, 2026-09-19; see onDblClick, docs/Mouse_Input.md).
      //
      // From nothing rather than from what is picked: Shift is what adds to a
      // selection, so a plain band replaces one -- which `pickClear` above has
      // already done.
      this.bandFrom(e, x, y)
    },


    bandFrom(e, x, y) {
      this.drag = {mode: 'band', x0: x, y0: y, x1: x, y1: y,
        base: new Map, clips: new Set, works: new Map, origs: new Map}
      this.capture(e)
    },


    // Whether the row at `y` has no plot to work on: folded, or a band
    flatAt(y) {return !this.rows().plot(this.laneAt(y)).h},


    // The last row anything is drawn for: its label closes the column (see
    // curvePaint.paintLabel) -- or, where its lanes are folded away, its band
    lastRow() {
      const R = this.rows()
      for (let i = this.nRows() - 1; 0 <= i; i--)
        if (R.row(i).h || R.band(i)) return i

      return -1
    },


    // The row whose band draws row `r` in little, or -1 (see `gutter`)
    bandOf(r) {
      const rows = this.gutter?.rows

      for (let k = r; 0 <= k; k--) {
        const n = rows?.[k]?.band?.n
        if (n) return r < k + n ? k : -1
      }

      return -1
    },


    // Rows `ri` .. `ri + n` in little, in the band over them: a line per clip
    // where it is on the timeline, so a folded group still says what is in it
    // (see ui/curvePaint.paintStrips)
    paintMembers(ctx, band, ri, n) {
      const s    = this.span()
      const rows = []

      for (let r = ri; r < ri + n; r++) {
        const spans = []

        for (const li of this.inRow(r)) {
          const sp = this.dragSpan(li) ?? this.lanes[li]?.span
          if (!sp) continue

          const x0 = Math.max(s.x, this.xAt(sp.start))
          const x1 = Math.min(s.x + s.w, this.xAt(sp.end))
          if (x0 < x1) spans.push({x0, x1, off: this.lanes[li].off || this.offRows[r]})
        }

        rows.push({color: this.lanes[this.inRow(r)[0]]?.color, spans})
      }

      ctx.save()
      ctx.beginPath()
      ctx.rect(s.x, band.y, s.w, band.h)
      ctx.clip()
      paintStrips(ctx, {x: s.x, y: band.y + 2, w: s.w, h: band.h - 4}, rows)
      ctx.restore()
    },


    capture(e) {
      this.$refs.canvas.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
    },


    // `moved` waits for the threshold in onMove, so a plain CLICK selects and
    // commits nothing: it used to snap the point to the grid where it stood.
    // Nothing starts it true any more -- the one press that changed the shape
    // by happening was the insert, and that is a double-click now.
    //
    // A working copy PER LANE, always -- one entry for every gesture but a group
    // drag, which carries every lane the group spans.  Keeping them in a map
    // rather than as one array is what lets `shape` answer for any lane without
    // knowing which kind of drag is in progress.
    startDrag(e, mode, lane, index, side) {
      if (mode != 'curve') this.selected = {lane, index}

      // What the gesture carries, settled at the PRESS: the whole selection
      // where the pressed point is in it, else that point alone.  One rule for
      // both, which is what makes a Ctrl-drag copy exactly what a Delete would
      // remove (see curveEdit.runOf).
      const src = mode == 'group' || mode == 'copy'
        ? runOf(this.picked, lane, index) : null

      const origs = new Map, works = new Map
      const on    = src ? [...src.keys()] : [lane]

      for (const li of on) {
        origs.set(li, clonePoints(this.settled(li)))
        works.set(li, clonePoints(this.settled(li)))
      }

      this.drag = {mode, lane, index, side, src, moved: false,
        x0: e.clientX, y0: e.clientY, origs, works}
      this.capture(e)
      // The press itself changed what is DRAWN -- the point is selected now, and
      // its handles are its alone.  It has to be damaged here: a press that never
      // travels never reaches the branch in onMove that would (see `moved`).
      this.wantDraw(works.keys())
      this.onMove(e)
    },


    // --- dragging ------------------------------------------------------------
    onMove(e) {
      const x = this.ex(e), y = this.ey(e)
      const d = this.drag
      if (this.inTL || !d && this.inRuler(x, y)) return this.moveTL(e, x, y)

      // Read every move, not settled at the press: Alt turns the snap off and
      // on again mid-drag, which is how it works everywhere else and what makes
      // it usable for nudging something into place (Joseph, 2026-09-19)
      this.free = freeform(e)
      // The lane the gesture is in, which for a drag is the one it STARTED in --
      // a point being dragged does not change lanes when the pointer wanders
      // into the row below
      const li = d?.lane ?? this.entryAt(x, y)
      const L  = this.laneOf(li)

      // Where the gesture would LAND, not where the pointer is: a readout that
      // says 89.4 while the thing being dragged is going to 90 is telling you
      // about the mouse, which you can already see (Joseph, 2026-09-20).  Both
      // snaps are the ones the gesture itself uses, so Alt frees the readout
      // with everything else.
      this.hover = {t: L.snapT(L.tOf(x)), v: L.vOf(y), lane: li} // while dragging

      // ...but not from the label column, which is on no lane's axis: it read
      // as bar 1 over the labels, and put the cursor at the start of the lanes
      if (!d && this.gutter && x < this.margins.l)
        this.$emit('hover', null, null, null)
      else this.$emit('hover', this.snapClipAt(x, e), this.hover.v, li)

      // No drag: only the readout moved, which is an overlay -- this used to
      // rebuild every row on screen on every pointer move.  A dot the pointer
      // has arrived on or left is part of the picture and does need one, but
      // only on the frame it changes (see hotTo).
      if (!d) {
        this.helpTo(this.gutterAt(x, y) ?? this.clipPart(x, y))
        if (this.hoverGutter(x, y, e)) return

        // The cursor is wanted in every view that has markers, not only in a
        // stack of clips (see cursorAtOf)
        if (this.markers?.length) this.cursorFor(li, x, y)

        if (this.ghost) {
          this.ghostAt = this.ghostAtOf(x, y, e)
          return this.wantPaint()
        }

        // Where Cut would land, which has to be visible BEFORE the click: a cut
        // you cannot aim is a cut you undo (Joseph, 2026-09-19)
        const cut = this.tool == 'cut' && this.hasClips() &&
          0 <= this.clipUnder(x, y)

        this.cutAt = cut ? {row: this.laneAt(y), at: this.snapClip(this.atOf(x))}
          : null

        this.cursorFor(li, x, y)
        this.hotTo(li, L, x, y)
        return this.wantPaint()
      }

      if (d.mode == 'mark') {
        // Held where it was taken hold of, and snapped through the host: what
        // a marker lands on is the same grid a clip does (see clipSnap)
        const L0 = this.laneOf(0)
        const t  = L0.rawT(x - d.grab)

        d.at = this.markBound(d.id,
          this.clipSnap && !this.free ? this.markSnap(t) : t)

        this.$emit('marker', {id: d.id, at: d.at, live: true})

        return this.wantPaint()
      }

      if (d.mode == 'range') {
        d.to = this.snapClip(this.atOf(x))
        return this.wantPaint()
      }

      if (d.mode == 'clip') return this.clipTo(d, x, y)

      if (d.mode == 'steps') return this.stepsTo(d, x, y)

      if (d.mode == 'band') return this.bandTo(d, x, y)

      if (d.mode == 'pan') {
        const a = this.area(), s = this.span()
        const z = d.z

        return this.panTo(z.t0 - (x - d.x0) / s.w * (z.t1 - z.t0),
          z.v0 + (y - d.y0) / a.h * (z.v1 - z.v0))
      }

      if (d.mode == 'scroll') {
        const b = this.barRect(d.axis)
        const t = this.thumb(d.axis)
        const along = d.axis == 'h' ? (x - b.x) / b.w : (y - b.y) / b.h

        // Held where it was taken hold of, worked out from where the thumb was
        // when the press landed rather than kept as an offset: the thumb's
        // LENGTH is fixed for the drag, so the two are the same thing
        d.grab ??= clamp((clamp(along, 0, 1) - t.at) / t.len, 0, 1)
        return this.scrollTo(d.axis, clamp(along, 0, 1), d.grab)
      }

      // A click is not an edit: nothing moves -- and nothing SNAPS -- until the
      // pointer has actually gone somewhere
      if (!d.moved &&
          Math.abs(e.clientX - d.x0) < 3 && Math.abs(e.clientY - d.y0) < 3)
        return this.wantPaint()
      d.moved = true

      if (d.mode == 'copy') {
        this.copyTo(d, L, x)

      } else if (d.mode == 'handle') {
        const w = d.works.get(d.lane)
        const p = w[d.index]

        // The pair's mode, frozen for the whole drag and stamped back on the
        // point: read per move it could FLIP mid-gesture -- a corner dragged
        // near collinear started moving the other handle -- and a point from
        // before the field existed gets it written on first touch
        d.hmode ??= handleMode(p)
        // RAW, so a handle follows the pointer outside 0..1 -- what the plot
        // then has to reach is the plot's business (see content)
        setHandle(w, d.index, d.side,
          {t: L.rawT(x) - p.t, v: L.rawV(y) - p.v}, d.hmode)
        if (p.out && p.in) p.mode = d.hmode

      } else if (d.mode == 'move') {
        movePoint(d.works.get(d.lane), d.index,
          L.snapT(L.tOf(x)), L.snapV(L.vOf(y)))

      } else if (d.mode == 'group') {
        this.groupTo(d, L, x, y)

      } else {
        const w = d.works.get(d.lane)
        setBend(w[d.index], w[d.index + 1], L.vOf(y), L.tOf(x))
      }

      this.emitPreview()
      // The lanes the drag is touching, and no others
      this.wantDraw(d.works.keys())
    },


    // Which dot the pointer is ON: the point first, exactly as a press resolves
    // it, then the bend dot of the segment.  So what lights up is what a press
    // would take, which is the whole reason to light anything up.
    //
    // A rebuild only where it CHANGED -- the row it left and the row it arrived
    // in -- because the dots are part of the cached picture, and a pointer move
    // that rebuilt every row on screen is the thing that cache exists to stop
    // (see onMove).
    hotTo(li, L, x, y) {
      // Nothing here can be taken in a read-only view, so nothing lights up.
      // Nor under any tool but Pointer: Draw, Erase, Cut and Time all act on
      // the CLIP, and a point lighting up under them offers something that
      // pressing would not do (Joseph, 2026-09-19).
      if (this.readonly || (this.hasClips() && this.tool != 'point'))
        return this.hot && (this.hot = null, this.wantDraw())

      const point = L.hitPoint(x, y)
      const bend  = point < 0 ? L.hitCurve(x, y) : -1
      const now   = 0 <= point || 0 <= bend ? {lane: li, point, bend} : null
      const was   = this.hot

      if (now?.lane === was?.lane && now?.point === was?.point &&
          now?.bend === was?.bend) return

      this.hot = now
      this.wantDraw([now?.lane, was?.lane].filter(i => i != null))
    },


    // Nothing is under the pointer any more -- it left, or what it was on has
    // been taken away
    hotOff() {
      if (!this.hot) return
      const li = this.hot.lane
      this.hot = null
      this.wantDraw([li])
    },


    // The band, over the CANVAS: every lane it covers, not just the one it
    // started in.  This is the gesture a canvas per lane could not have -- the
    // box was clipped at the lane boundary and could only reach that lane's own
    // points.
    bandTo(d, x, y) {
      d.x1 = x
      d.y1 = y

      const lo = Math.min(d.x0, x), hi = Math.max(d.x0, x)
      const to = Math.min(d.y0, y), bo = Math.max(d.y0, y)

      // Over CLIPS wherever there are clips.  A band in the stack picks the
      // blocks it covers, as one on the grid picks components -- the points
      // inside a block belong to the clip editor, and that view has no clips at
      // all, which is what tells the two apart (Joseph, 2026-09-21).
      if (this.hasClips()) return this.bandClips(d, lo, hi, to, bo)

      const next = copyPicks(d.base)

      // Every ENTRY on a visible row, since a band reaches across whatever is
      // drawn -- clips included (see visibleEntries)
      for (const li of this.visibleEntries()) {
        const L   = this.laneOf(li)
        const pts = L.points
        const add = []

        for (let i = 0; i < pts.length; i++) {
          const px = L.xOf(pts[i].t), py = L.yOf(pts[i].v)
          if (lo <= px && px <= hi && to <= py && py <= bo) add.push(i)
        }

        if (!add.length) continue

        const set = new Set(next.get(li))
        for (const i of add) set.add(i)
        next.set(li, set)
      }

      this.pickSet(next)
      this.wantPaint()          // ...and the rectangle itself, which is an overlay
    },


    // Every clip the box TOUCHES, added to what the band started with -- which
    // is the current selection under Shift and nothing otherwise.  Overlap and
    // not containment, and add and never remove, because that is what the
    // grid's band does (see components/SelectGridAction).
    //
    // The header strip counts as part of the block: it is the widest part of a
    // narrow clip and the part you would aim a band at.
    bandClips(d, lo, hi, to, bo) {
      const next = new Set(d.clips)

      for (const li of this.visibleEntries()) {
        if (!this.lanes[li]?.span) continue

        const e = this.entryOf(li)
        if (!e) continue

        const r = e.rect
        const t = Math.min(r.y, this.headerOf(li).y)

        if (!(hi < r.x || r.x + r.w < lo || bo < t || r.y + r.h < to))
          next.add(li)
      }

      this.selectClips(next)
      this.wantPaint()
    },


    // What the pointer says it would do here.  A grip nobody can see is a grip
    // nobody finds: the frame is a hairline and the strip is a dozen pixels, so
    // the cursor is most of what advertises either (Joseph, 2026-09-19).
    cursorFor(li, x, y) {
      const c = this.$refs.canvas
      if (!c) return

      const want = this.readonly ? '' : this.cursorAtOf(li, x, y)
      if (c.style.cursor != want) c.style.cursor = want
    },


    // A clip that is not in the document yet -- one on the pointer, or a copy
    // being dragged out -- drawn where it would land.  Header included: without
    // it the thing following the pointer does not look like the thing it is
    // about to become (Joseph, 2026-09-19).
    ghostRect(row, x0, x1) {
      const r = this.rows().row(row)
      const p = this.rows().plot(row)

      return {x: x0, y: r.y, w: Math.max(2, x1 - x0),
        h: p.y + p.h - r.y, top: p.y - r.y}
    },


    // A clip that is not on the lane yet: one being dragged, or one on the
    // pointer waiting to be put down.  A tinted body, and the header and frame a
    // SELECTED clip has -- by the call that draws those for every clip on a
    // lane, so the two headers cannot come apart (see curvePaint.paintClip).
    //
    // `spec` is what it HOLDS, for one on the pointer: an empty box says a clip
    // is coming but not WHICH, and picking the right file out of a library is
    // the whole reason to carry one.  Drawn as every clip outside the editor is
    // -- what it holds and nothing that can be grabbed, one copy, no repeats
    // (see ui/clipPaint.drawClip).  A clip being dragged has none: it was drawn
    // from a ghost that is not there, as a flat line along its bottom.
    paintGhost(ctx, r, name, spec = null) {
      ctx.save()
      ctx.fillStyle = T.ghost
      ctx.fillRect(r.x, r.y, r.w, r.h)

      if (spec && 2 < r.w)
        this._gys = drawClip(ctx, spec,
          {x: r.x, y: r.y + r.top + 2, w: r.w, h: r.h - r.top - 4},
          {hue: this.hue, bipolar: this.bipolar, buf: this._gys})

      paintClip(ctx, null, {x: r.x, y: r.y + r.top, w: r.w, h: r.h - r.top},
        {x: r.x, y: r.y, w: r.w, h: r.top}, {name, on: true})

      ctx.restore()
    },


    // What the pointer should say here, which depends on the TOOL as much as on
    // what is under it: Pointer's grips do not exist for Draw, and a cursor
    // that promises a resize and then makes a clip is worse than none
    // (Joseph, 2026-09-19).
    //
    // Only over a clip.  It used to answer from `clipHit`, which falls back to
    // the row's first entry -- so the move cursor showed over empty lane and a
    // drag there moved whichever clip was selected.
    cursorAtOf(li, x, y) {
      // A marker first, and whatever else the view holds: a flag is a handle
      // wherever it is drawn
      if (this.markerAt(x, y) != null) return 'ew-resize'

      if (!this.hasClips()) return ''

      const on = this.clipUnder(x, y)
      const t  = this.tool

      // A lane or a clip switched off offers nothing, so the pointer says so,
      // and nor does a band
      if (this.rowOff(y) || this.lanes[on]?.off || this.inBand(y)) return ''

      // The badge is a button, whatever the tool (see onDown)
      if (this.onBadge(on, x, y)) return 'pointer'

      // A tool's own glyph, so what the pointer shows is what the toolbar says
      // (see ui/toolCursor.js).  Draw is armed everywhere -- it draws OVER a
      // clip as readily as beside one -- and the rest only where they have
      // something to act on.
      if (t == 'draw')  return CURSORS.draw
      if (t == 'erase') return 0 <= on ? CURSORS.erase : ''
      if (t == 'cut')   return 0 <= on ? CURSORS.cut : ''
      if (t == 'time')  return 0 <= on && this.phasedOf(on) ? CURSORS.time : ''
      if (on < 0) return ''

      const grip = this.gripAt(on, x, y)

      if (grip == 'l' || grip == 'r') return 'ew-resize'
      if (grip == 'move') return 'grab'
      if (this.stepsAt(on, x, y)) return 'ns-resize'

      // The shape keeps the plain arrow (Joseph, 2026-09-29) -- ON an edge too,
      // where a point has won the press from the trim (see gripAt), and the
      // arrow in place of the resize one is what says so
      return ''
    },


    // Whether the SHAPE is under the pointer: a point, or one of the selected
    // point's handles.  Asked by the press and by the cursor, so the two cannot
    // come to different answers about what a press would do.
    onPoint(on, x, y) {
      if (on < 0) return false
      const C = this.laneOf(on)

      return 0 <= C.hitPoint(x, y) || !!C.hitHandle(x, y)
    },


    // The clip chrome under the pointer, after the shape has had its say.
    //
    // An EDGE yields to a point, exactly as a marker does (see markerAt): the
    // two overlap over the plot, and the point is the thing that can ONLY be
    // grabbed there -- a trim can be taken anywhere along the edge, while a
    // point near either end of a clip could not be moved at all, the trim
    // taking every press (Joseph, 2026-09-20).  The name strip keeps its
    // priority: it is in the header, where there is no shape to be under it.
    //
    // ...and to a sequence's steps, for the same reason: a step can only be
    // edited on the plot, and the header takes the trim across the whole width.
    //
    // One answer for the press and the cursor both, so the pointer cannot
    // promise a trim that the press will not perform.
    gripAt(on, x, y) {
      const grip = 0 <= on ? this.clipHit(on, x, y) : null
      if (!grip || grip == 'move') return grip

      return this.onPoint(on, x, y) || this.stepsAt(on, x, y) ? null : grip
    },


    // Dragging the repeat line moves the CLIP'S END and nothing else -- it is a
    // resize handle, not a control over the curve (Joseph, 2026-09-19, twice).
    //
    // RELATIVE: the end moves by however far the pointer does, rather than
    // snapping to it.  The line is not at the end, so an absolute drag made the
    // edge jump to the pointer the moment the gesture began -- and setting the
    // curve's length here instead scaled the shape, which is the other thing it
    // must not do.
    barsMode() {return 'end'},


    // An edge drag, or the repeat boundary -- which is the same gesture on a
    // different number: one moves where the clip STOPS and the other how long
    // the curve inside it is (see clipTo).
    startEdge(e, li, side, x, y) {
      const s = this.lanes[li].span
      const a = this.lanes[li].axis ?? {start: 0, end: 1}

      this.drag = {mode: 'clip', clip: li, side, x0: x, y0: y,
        at: this.atOf(x), span: {...s}, axis: {...a},
        span0: {...s}, axis0: {...a}, row: this.rowIdx(li), row0: this.rowIdx(li),
        group: new Set([li]), dn: 0, drow: 0,
        cpw: (a.end - a.start) / Math.max(1e-9, s.end - s.start),
        works: new Map, origs: new Map}

      this.selected = {lane: li, index: null}
      return this.capture(e)
    },


    // A clip moved or trimmed, live.  Snapped through the host, which is the
    // only place that knows what a clip snaps TO -- the grid and the edges of
    // every other clip, on every lane (see docs/Automation_Clips.md).
    //
    // Damage is both rows: the one it left and the one it is over, since a row
    // is rebuilt whole and the clip has to come off the first one.
    clipTo(d, x, y) {
      const to   = this.snapClip(this.atOf(x))
      const was  = d.row
      const s    = d.span0, a = d.axis0
      const rows = new Set([was])

      // The repeat boundary: the clip stays put and its CURVE gets longer or
      // shorter, so the axis narrows while the span does not move at all
      // The phase: the span is untouched and the AXIS slides under it, which is
      // the curve moving inside a clip that stays exactly where it is.
      if (d.side == 'phase') {
        // BOTH ends snapped, so what the phase slides by is a whole number of
        // grid steps.  Snapping the destination alone would put the content
        // wherever the grab happened to be off the grid, which is the mistake
        // the clip move made (see the move branch); Alt is read per move and
        // turns it off (Joseph, 2026-09-19).
        const dn = (this.snapClip(this.atOf(x)) - this.snapClip(d.at)) * d.cpw

        d.axis  = {start: a.start - dn, end: a.end - dn}
        d.moved = true
        rows.add(d.row)

        return this.wantRows(rows)
      }

      // The clip's end, moved by what the pointer travelled.  The axis grows
      // with the span, since the content per bar is what does not change.
      if (d.side == 'end') {
        const raw = s.end + (this.atOf(x) - d.at)
        const end = Math.max(s.start + 1e-6, this.snapClip(raw))

        d.span  = {start: s.start, end}
        d.axis  = {start: a.start, end: a.start + (end - s.start) * d.cpw}
        d.moved = true
        rows.add(d.row)

        return this.wantRows(rows)
      }

      if (d.side == 'l') {
        const at = Math.max(this.minAt, Math.min(to, s.end - 1e-6))
        d.span   = {start: at, end: s.end}
        d.axis   = {start: a.start - (s.start - at) * d.cpw, end: a.end}

      } else if (d.side == 'r') {
        const at = Math.max(to, s.start + 1e-6)
        d.span   = {start: s.start, end: at}
        d.axis   = {start: a.start, end: a.start + (at - s.start) * d.cpw}

      } else {
        // The clip's own START is what snaps, not the pointer: snapping both
        // and taking the difference kept the grab offset and so landed the clip
        // wherever it was picked up, off the grid by that much every time
        // (Joseph, 2026-09-19).  Travel is raw; where it lands is snapped.
        // Held at the lane's start, `minAt` -- not at 0, which in window units
        // is the left edge of the VIEW: a clip running off it snapped inside on
        // the first move and could not be moved left (Joseph, 2026-09-27).
        const dn = this.atOf(x) - d.at
        const at = Math.max(this.minAt, this.snapClip(s.start + dn))

        d.span = {start: at, end: at + (s.end - s.start)}
        d.row  = this.laneAt(y)

        // What the REST of the selection moves by: one delta for the group, so
        // it keeps its shape (see dragSpan)
        d.dn   = at - s.start
        d.drow = d.row - d.row0

        for (const i of d.group) if (i != d.clip) rows.add(this.rowIdx(i))
      }

      d.moved = true
      rows.add(d.row)
      for (const i of d.group) if (i != d.clip) rows.add(this.rowIdx(i))

      // A copy changes nothing in the picture -- the originals have not moved
      // -- so only the overlay it is drawn on needs the frame
      if (d.copy) return this.wantPaint()

      this.wantRows(rows)
    },


    // What the host says a clip position snaps to, or the position itself where
    // there is no host rule or Alt is down
    snapClip(at) {
      return this.clipSnap && !this.free ? this.clipSnap(at) : at
    },


    // ...for a gesture that has not set `free` yet, the press itself carrying
    // the modifier
    snapClipAt(x, e) {
      return this.clipSnap && !freeform(e)
        ? this.clipSnap(this.atOf(x)) : this.atOf(x)
    },


    // Where the clip waiting to be put down would land.  Held at `minAt`, which
    // is the drop's own rule: `at` was clamped to zero as it was written and
    // the ghost was not, so the preview offered a placement before the start of
    // the song and the clip jumped right on the click that took it.  Alt is no
    // exception -- it drops the SNAP, not the start of the arrangement (Joseph,
    // 2026-09-20).
    ghostAtOf(x, y, e) {
      return {row: this.laneAt(y), at: Math.max(this.minAt, this.snapClipAt(x, e))}
    },


    // --- a library drag ------------------------------------------------------
    // One of the kinds the host takes, dropped where it lands the way a clip
    // opened from the library is put down (see ghostAtOf): the host makes the
    // clips, since only it knows what a file becomes (see `media`).
    takesMedia(e) {
      return !!this.mediaKinds && !this.inRuler(this.ex(e), this.ey(e)) &&
        dragKinds(e).some(k => this.mediaKinds.includes(k))
    },


    takenOf(uris) {return uris.filter(u => this.mediaKinds.includes(parse(u).kind))},


    // ...shown as the clips it would put down, before the drop: the host is told
    // what is being carried, on every dragover, and hands the clips back as
    // `ghost` (see LanesEditor.onDragging)
    onMediaOver(e) {
      if (!this.takesMedia(e)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'

      this.ghostAt = this.ghostAtOf(this.ex(e), this.ey(e), e)
      this.$emit('dragging', this.takenOf(draggedURIs()))
      if (this.ghost) previewing()
      this.wantPaint()
    },


    // Esc as well: a cancelled drag leaves its target (HTML drag and drop)
    onMediaLeave() {
      this.ghostAt = null
      this.$emit('dragging', null)
      this.wantPaint()
    },


    onMediaDrop(e) {
      if (!this.takesMedia(e)) return
      e.preventDefault()
      e.stopPropagation()

      const at   = this.ghostAtOf(this.ex(e), this.ey(e), e)
      const uris = this.takenOf(mediaURIs(e))
      this.ghostAt = null

      if (uris.length) this.$emit('media', {uris, ...at})
    },


    // The run again, laid where the pointer is -- in EVERY lane it spans, so a
    // selection banded across four lanes copies as the one thing it looks like.
    //
    // The delta is a distance along the WINDOW for the same reason a group's is:
    // the lanes are different lengths, so the same shift in time is a different
    // `dt` in each of them (see groupTo).  Vertical never enters into it -- a
    // copy keeps its values, so it moves in t alone and stays in its own lane.
    copyTo(d, La, x) {
      const o  = d.origs.get(d.lane)
      let dn   = (La.snapT(La.tOf(x)) - o[d.index].t) / this.spanOf(d.lane)
      let lo = -Infinity, hi = Infinity

      for (const [li, src] of d.src) {
        const b = copyBounds(d.origs.get(li), src)
        const s = this.spanOf(li)

        lo = Math.max(lo, b.lo / s)
        hi = Math.min(hi, b.hi / s)
      }

      dn = clamp(dn, lo, hi)
      d.copies = new Map

      for (const [li, src] of d.src) {
        const run = copyRun(d.origs.get(li), src, dn * this.spanOf(li))

        d.copies.set(li, run.copies)
        d.works.set(li, run.points)
      }
    },


    // The group, moved as one -- across every lane it spans.
    //
    // Which is why the delta is a distance along the WINDOW and not a number in
    // any one lane's t: the lanes are different lengths, so the same shift in
    // time is a different `dt` in each of them.  The anchor's snapped target
    // sets it, every lane's bounds narrow it, and each lane converts it back by
    // its own span (see spanOf).
    //
    // The value delta needs no conversion: every lane's range is 0..1.
    groupTo(d, La, x, y) {
      const o    = d.origs.get(d.lane)
      const i0   = d.index
      const last = o.length - 1
      const at   = i0 && i0 < last ? La.snapT(La.tOf(x)) : o[i0].t

      let dn = (at - o[i0].t) / this.spanOf(d.lane)
      let dv = La.snapV(La.vOf(y)) - o[i0].v
      let lo = -Infinity, hi = Infinity

      for (const [li, set] of this.picked) {
        const b = groupBounds(d.origs.get(li), set)
        const s = this.spanOf(li)

        lo = Math.max(lo, b.lo / s)
        hi = Math.min(hi, b.hi / s)
        dv = clamp(dv, b.vlo, b.vhi)
      }

      dn = clamp(dn, lo, hi)

      for (const [li, set] of this.picked)
        applyGroup(d.works.get(li), d.origs.get(li), set,
          dn * this.spanOf(li), dv)
    },


    // --- the steps -----------------------------------------------------------
    // A clip's steps painted from the pointer: the left button writes the value
    // under it and the right one the mode's default, on the step the press
    // landed on.  Heard as it goes, committed on release (see onUp).
    startSteps(e, i, x, y, erase) {
      e.preventDefault()

      const m    = this.modeOf(i)
      const seq  = this.seqOf(i)
      if (!seq) return

      const n    = Math.max(1, seq.steps | 0)
      const orig = [...(seq[m.key] ?? [])]

      this.drag = {mode: 'steps', lane: i, key: m.key, def: m.default, n,
        erase, orig, vals: this.filled(orig, n, m.default),
        works: new Map, origs: new Map}

      this.capture(e)
      this.stepsTo(this.drag, x, y)
    },


    // Holes filled up to the step count, and whatever lies past it kept:
    // shrinking a pattern is not this gesture's to make destructive (see
    // ui/SeqRow.onDown)
    filled(vals, n, def) {
      const out = [...vals]
      for (let k = 0; k < n; k++) out[k] ??= def

      return out
    },


    // The drag holds the step it BEGAN on, as the seq editor's does with Sweep
    // off: setting one step is a vertical gesture, and a hand that strays
    // sideways must not rewrite its neighbours.  There is no Sweep here -- a
    // run or a slope is drawn in the editor (Joseph, 2026-09-27; see
    // ui/SeqRow.paintAt).  Written where it folds to, which is the one sequence
    // every repeat shows.
    stepsTo(d, x, y) {
      const L = this.laneOf(d.lane)
      const r = L.rect

      d.k ??= Math.floor(L.rawT(clamp(x, r.x, r.x + r.w - 1)) * d.n)
      d.vals[(d.k % d.n + d.n) % d.n] = d.erase ? d.def : L.vOf(y)

      this.$emit('steps',
        {entry: d.lane, key: d.key, vals: [...d.vals], live: true})
      this.wantDraw([d.lane])
    },


    // A double-click puts ONE step back to its default, as on a bar grid (see
    // ui/SeqRow.onDblClick).  Nothing to do is nothing done.
    resetStep(i, x) {
      const L   = this.laneOf(i)
      const m   = this.modeOf(i)
      const seq = this.seqOf(i)
      const n   = Math.max(1, seq.steps | 0)
      const k   = clamp(Math.floor(L.tOf(x) * n), 0, n - 1)
      const was = [...(seq[m.key] ?? [])]

      if ((was[k] ?? m.default) == m.default) return

      const vals = this.filled(was, n, m.default)
      vals[k] = m.default
      this.commitSteps(i, m.key, vals, was)
    },


    // Committed WHOLE, over whatever the drag auditioned, with what the steps
    // held before the gesture as the way back -- and held here until the echo
    // lands, or the release flashes the old steps for a frame (see seqOf)
    commitSteps(i, key, vals, was) {
      const s = this.lanes[i]

      this.pendSeq.set(`${s.lane}:${s.at}:${key}`,
        {lane: s.lane, at: s.at, key, vals, was: s.seq?.[key]})
      this.$emit('steps', {entry: i, key, vals: [...vals], prev: was})
      this.wantDraw([i])
    },


    // The badge: the clip's next mode, round and back.  A view setting, so the
    // host keeps it and no undo step is made (see ClipPaint.modes).
    cycleMode(i) {
      const ms = paintOf(this.lanes[i]?.kind).modes
      const at = ms.indexOf(this.modeOf(i))

      this.$emit('mode', {entry: i, mode: ms[(at + 1) % ms.length].key})
    },


    // --- releasing -----------------------------------------------------------
    onUp() {
      if (this.inTL) return this.upTL()

      const d = this.drag
      if (!d) return
      this.endDrag()

      // A marker let go: the host makes it true.  It has been told all the way
      // through -- the shape follows the marker, so a preview it could not see
      // would be a marker moving over a curve that had not noticed.
      if (d.mode == 'mark') {
        // Held until the host hands over a different `markers`.  The commit is
        // a worker round trip and the prop still says where the marker WAS, so
        // without this it flashes back for a frame or more -- the same trap the
        // clip placement has (see pend).
        this.pendMark = {id: d.id, at: d.at, seen: this.markers}

        this.$emit('marker', {id: d.id, at: d.at})
        return this.wantPaint()
      }

      // A clip drawn out: where it started and how far it was dragged.  A
      // press that never travelled has no length of its own and the host
      // decides one.
      if (d.mode == 'mark') {
        // Held where it was taken hold of, and snapped through the host: what
        // a marker lands on is the same grid a clip does (see clipSnap)
        const L0 = this.laneOf(0)
        const t  = L0.rawT(x - d.grab)

        d.at = this.markBound(d.id,
          this.clipSnap && !this.free ? this.markSnap(t) : t)

        this.$emit('marker', {id: d.id, at: d.at, live: true})

        return this.wantPaint()
      }

      // Steps: the audition has already been heard, so a release that changed
      // nothing commits nothing
      if (d.mode == 'steps') {
        if (d.vals.some((v, k) => v != (d.orig[k] ?? d.def)))
          this.commitSteps(d.lane, d.key, d.vals, d.orig)
        return
      }

      if (d.mode == 'range') {
        const at  = Math.min(d.from, d.to)
        const len = Math.abs(d.to - d.from)

        this.$emit('newclip', {row: d.row, at, len: len || undefined})
        return this.wantPaint()
      }

      // A clip: where it ended up, for the host to commit.  Nothing is emitted
      // for a press that never travelled -- that was a selection, and `pick`
      // said so on the way down.
      if (d.mode == 'clip') {
        const rows = new Set([d.row, this.rowIdx(d.clip)])

        // Held until the host echoes the new placement back, exactly as a
        // committed SHAPE is (see `pending` and settled).  A commit is a worker
        // round trip and the prop still says where the clip was, so without
        // this the clip snaps back to where it started for a frame or more --
        // which reads as the edit being refused (Joseph, 2026-09-19).
        // A Ctrl press that never travelled was a selection toggle, not a copy
        if (!d.moved && d.copy) {
          this.toggleClip(d.clip)
          return
        }

        if (d.moved) {
          // A copy leaves the originals where they are, so what is held is the
          // copy as it was drawn: dropped here, it vanished until the new clip
          // came back (see the overlay)
          const held = {entry: d.clip, span: d.span, axis: d.axis, row: d.row,
            group: d.group, dn: d.dn, drow: d.drow, seen: this.lanes}

          if (d.copy) this.pendCopy = held
          else this.pendClip = held

          this.$emit('clip', {entry: d.clip, side: d.side, row: d.row,
            copy: d.copy, axis: d.axis,
            start: d.span.start, end: d.span.end,
            group: d.side ? null : [...d.group], dn: d.dn, drow: d.drow})
        }

        this.wantRows(rows)
        return
      }

      // Ctrl: what travelled was a copy, what did not was a selection toggle
      if (d.mode == 'copy')
        return d.moved ? this.dropCopy(d) : this.togglePick(d.lane, d.index)

      if (d.moved && d.works.size) return this.commitDrag(d)

      // A CLICK on a grouped point -- pressed and let go without travelling --
      // leaves that point and nothing else, which is what a click on any other
      // point does and what the graph does with components (see
      // Grid.groupSelect).  The press itself cannot do it: it has to hold the
      // group together in case the gesture turns out to be a drag of it, and
      // with no way to click a group apart the only way out was to click empty
      // space, which in here adds a point.
      if (d.mode == 'group') this.pickClear()
    },


    endDrag() {
      const rows = this.drag ? [...this.drag.works.keys()] : []

      if (this.dragId != null)
        this.$refs.canvas.releasePointerCapture?.(this.dragId)
      this.dragId = null
      this.drag   = null
      // The rows it was working, and a repaint for the band it may have been
      // drawing -- both are what the gesture leaves behind
      this.wantDraw(rows)
    },


    onLeave() {
      if (this.inTL) return
      this.helpPart = null
      this.hoverGutter(-1, -1)
      this.hover = null
      this.$emit('hover', null, null, null)
      this.hotOff()             // whatever was lit, and the readout
      this.wantPaint()
    },


    // Esc: drop the drag and restore the host's audio to the committed shapes.
    // A band never touched a shape, so it only puts the group back.
    cancel() {
      const d = this.drag
      if (!d) return
      if (d.mode == 'band') this.pickSet(copyPicks(d.base))

      // ...and steps back to what they held, which the audition replaced
      if (d.mode == 'steps')
        this.$emit('steps',
          {entry: d.lane, key: d.key, vals: d.orig, live: true})

      // ...and the shapes it was dragging, as the prop has them -- and word that
      // it was abandoned, for a host whose prop the previews moved (see
      // editHost.hostCancel)
      if (d.works.size) {
        this.$emit('preview', [...d.works.keys()].map(lane =>
          ({lane, points: clonePoints(this.settled(lane))})))
        this.$emit('cancel')
      }

      this.endDrag()

      // Nothing was committed, so no prop is coming back to trigger the redraw
      // a finished gesture gets for free -- and `endDrag` only repaints the
      // rows a POINT drag was working, which for a clip or a band is none at
      // all.  Without this the abandoned drag stayed on screen until the
      // pointer moved again (Joseph, 2026-09-20).
      this.wantDraw()
    },


    // The copies, committed and left SELECTED -- the run just placed is what the
    // next gesture is about, and a group of them stays a group, across as many
    // lanes as it spans.  Their indexes are taken from each working list by
    // identity, since where they landed among the old points is exactly what the
    // sort decided (see curveEdit.copyRun).
    dropCopy(d) {
      const next = new Map
      let first = null, n = 0

      for (const [li, copies] of d.copies) {
        const w  = d.works.get(li)
        const at = copies.map(p => w.indexOf(p)).filter(i => 0 <= i)
        if (!at.length) continue

        first ??= {lane: li, index: at[0]}
        next.set(li, new Set(at))
        n += at.length
      }

      this.commitDrag(d)
      this.selected = first
      // One copied point is not a group, which is the rule a single copy always
      // followed: what is left selected is what the next gesture would move
      this.pickSet(1 < n ? next : new Map)
    },


    // --- committing ----------------------------------------------------------
    emitPreview() {
      this.$emit('preview', [...this.drag.works].map(([lane, points]) =>
        ({lane, points: clonePoints(points)})))
    },


    commitDrag(d) {
      this.commitAll([...d.works].map(([lane, points]) => ({lane, points})))
    },


    // Every lane an edit touched, in ONE emission -- so a band select across
    // four lanes and a Delete is one step to undo rather than four.  That is
    // what a shared canvas buys that a canvas per lane could not: the lanes had
    // no way to know they were part of the same gesture.
    //
    // It REDRAWS, because `pending` is not reactive: without this the canvas
    // keeps whatever was last drawn until the props land, and the draw last done
    // is the one in endDrag -- which ran before this and so painted the shape
    // from before the gesture.  That is the flash, and every caller here had it:
    // a release, a straighten, a mode cycle, a delete.
    commitAll(list) {
      const out = list.map(({lane, points}) => ({lane,
        points: clonePoints(points), prev: clonePoints(this.settled(lane))}))

      for (const e of out) this.pending.set(e.lane, e.points)

      this.$emit('change', out)
      this.wantDraw(out.map(e => e.lane))
    },


    commit(lane, points) {this.commitAll([{lane, points}])},


    // --- the other gestures --------------------------------------------------
    // The right button REMOVES a point, and that is all it does (Joseph,
    // 2026-09-02): on a handle it used to cycle the pair's mode, so the same
    // button meant two things a few pixels apart.  A press on a handle removes
    // the point it belongs to -- which is what was under the pointer before the
    // handles appeared.
    onContext(e) {
      e.preventDefault()
      if (this.readonly) return

      // The timeline and the label column's buttons have no menu
      const x = this.ex(e), y = this.ey(e)
      const at = this.gutterAt(x, y)
      if (this.inRuler(x, y) || BUTTONS.has(at)) return

      // A lane switched off has one thing to offer: the menu that turns it on.
      // Its label offers the same menu whether it is on or not, and a band its
      // group's wherever it is pressed.
      const part = at ?? (this.inBand(y) ? 'group' : null)
      if (this.rowOff(y) || part)
        return this.$emit('menu', {entry: -1, row: this.laneAt(y), part,
          at: this.atOf(Math.max(x, this.rows().span().x)), event: e})

      // A sequence's steps take the right button to ERASE (see onDown), and its
      // menu is its header's
      if (this.stepsAt(this.clipUnder(x, y), x, y)) return

      // Nothing under it at all -- a lane with no clips yet -- is the lane's
      // menu.  Asked of the row: `entryAt` answers a row with nothing in it
      // with the first entry of the view, which is some other lane's.
      const li = this.inRow(this.laneAt(y)).length ? this.entryAt(x, y) : -1
      const L  = 0 <= li && !this.flatAt(y) && this.laneOf(li)
      const i  = L ? L.hitHandle(x, y)?.index ?? L.hitPoint(x, y) : -1

      // The right button REMOVES what is under it, and on a point that is still
      // the whole of it.  Anywhere ELSE on a lane of clips it opens the clip's
      // menu -- the two share the button and cannot be in doubt about which is
      // meant, a point being a few pixels wide (see docs/Automation_Clips.md).
      if (0 <= i || !this.hasClips()) return this.remove(li, i)

      const on = this.clipUnder(x, y)
      if (0 <= on) this.selected = {lane: on, index: null}

      this.$emit('menu', {entry: on, row: this.laneAt(y), at: this.atOf(x),
        event: e})
    },


    // Double-click a POINT to give it Bezier handles, and again to cycle what
    // they do -- sym, smooth, corner, off.  Nothing in a lane that has none.
    // On the line between two points it straightens that segment, and on EMPTY
    // space it writes a point -- which is where creation lives now that the
    // plain drag bands (see onDown).
    //
    // The point is tried before the curve, since a point sits ON the line it
    // belongs to and the bend handle is the thing between two of them.
    onDblClick(e) {
      const x = this.ex(e), y = this.ey(e)
      if (this.inRuler(x, y)) return this.timeline().double(x, y, e)
      if (this.readonly) return

      if (this.rowOff(y) || this.inBand(y)) return
      const li = this.entryAt(x, y)
      const L  = this.laneOf(li)

      // A clip OPENS.  Anywhere on it for a kind that is not edited in place;
      // a curve's body is where a double-click writes a point and a sequence's
      // where it resets a step -- so there it is the header, which is the one
      // part of either that is not content (Joseph, 2026-09-22).
      const ci = this.clipUnder(x, y)

      if (0 <= ci) {
        const edit = this.editOf(ci)
        const head = y <= this.headerOf(ci).y + this.headerOf(ci).h

        // The badge is a button: both presses have cycled it already
        if (this.onBadge(ci, x, y)) return
        if (head || !edit || this.flatAt(y)) return this.$emit('openclip', ci)

        // ...and a sequence has no points to add, wherever it is pressed
        if (edit == 'steps')
          return this.stepsAt(ci, x, y) && this.resetStep(ci, x)
      }

      const i = L.hitHandle(x, y)?.index ?? L.hitPoint(x, y)
      if (0 <= i) {
        if (this.lanes[li]?.bezier) this.cycleHandle(li, i)
        return
      }

      // On a lane of clips, empty space is where a CLIP is made -- the same
      // gesture one level up, and unambiguous: inside a clip this writes a
      // point, outside every clip it writes a clip (see docs/Automation_Clips.md)
      if (this.hasClips() && this.clipUnder(x, y) < 0)
        return this.$emit('newclip', {row: this.laneAt(y), at: this.atOf(x)})

      // ...else the dot between two points, which straightens that segment
      const s = L.hitCurve(x, y)

      if (0 <= s) {
        const w = clonePoints(this.settled(li))
        straighten(w[s])
        return this.commit(li, w)
      }

      if (x < L.rect.x - HR || L.rect.x + L.rect.w + HR < x) return

      // Off the ends of the curve itself -- the window either side of a lane
      // shorter than it, or a press that snapped onto an endpoint.  The
      // endpoints are already there and are permanent, so there is nothing to
      // add: dragging one is how either end moves.
      //
      // `free` is the Alt of the press that opened the double-click, which is
      // the gesture's own (see onDown).
      const t = L.snapT(L.tOf(x))
      if (t <= 0 || 1 <= t) return

      // The same cap the copy stops at, for the same reason: past it `pointsOf`
      // drops what is added off the end of the saved shape
      if (MAX_POINTS <= this.settled(li).length) return this.tooMany()

      const w = clonePoints(this.settled(li))
      this.selected = {lane: li, index: insertPoint(w, {t, v: L.snapV(L.vOf(y))})}
      this.commit(li, w)
    },


    // Why a gesture that would pass the format's point cap did nothing
    tooMany() {
      this.$root.message(`A curve holds at most ${MAX_POINTS} points`)
    },


    // The mode cycle, on a working copy (see ui/curveEdit.cycleHandles)
    cycleHandle(li, i) {
      const w = clonePoints(this.settled(li))
      cycleHandles(w, i)
      this.commit(li, w)
    },


    onKey(e) {
      // A field inside the view keeps its own keys: Backspace in the grid-size
      // box is a character, not a breakpoint (see ui/keys.js)
      if (typing(e.target)) return

      if (e.key == 'Delete' || e.key == 'Backspace') {
        e.preventDefault()
        // The graph deletes the SELECTED COMPONENT on Delete, from a listener on
        // the document, and it only spares a text field -- so a curve editor
        // with points selected deleted the component out from under itself (see
        // components/Grid.onKeyDown)
        e.stopPropagation()

        if (this.nPicked) this.removePicked()
        // A selected CLIP rather than a point in one: the two are exclusive,
        // so Delete never has to guess which it means
        else if (this.clipSel.size)
          this.$emit('clip', {group: [...this.clipSel], del: true})

        else if (this.selected) this.remove(this.selected.lane,
          this.selected.index)
      }
      // Only swallow Esc while dragging; otherwise let the host close its panel
      if (e.key == 'Escape' && this.drag) {
        this.cancel()
        e.stopPropagation()
      }
    },


    remove(li, i) {
      const w = clonePoints(this.settled(li))
      if (!removeAt(w, i)) return       // the endpoints are permanent
      this.selected = null
      this.pickClear()                  // by index, and the indexes just moved
      this.hotOff()                     // ...including whichever one was lit
      this.commit(li, w)
    },


    // The group, deleted as ONE edit however many lanes it spans
    removePicked() {
      const out = []

      for (const [li, set] of this.picked) {
        const w = removeSet(clonePoints(this.settled(li)), set)
        if (w) out.push({lane: li, points: w})
      }

      if (!out.length) return

      this.selected = null
      this.pickClear()
      this.hotOff()
      this.commitAll(out)
    },


    reset() {
      const li = this.selected?.lane ?? 0
      this.selected = null
      this.pickClear()
      this.commit(li, clonePoints(this.defaultPoints))
    },


    // --- the view ------------------------------------------------------------
    // The whole SHAPE back on screen, which is what the default view is -- a
    // handle outside it stays outside it and the scrollbars stay (see view).
    //
    // A BUTTON, and shown only while there is something to undo: double-clicking
    // empty space would have been the obvious gesture, but the first click of it
    // lands on `onDown`, which adds a point there and commits it -- so the way
    // out of a zoom would leave a point behind every time.
    fit() {if (this.zwin) this.setZoom(null)},


    // The wheel SCROLLS; Ctrl zooms, held at the pointer -- what is under it
    // stays under it (see docs/Mouse_Input.md).  A bare wheel used to zoom,
    // which is the opposite of what it does in the piano roll and the automation
    // editor over the same kind of picture.
    //
    // Only where this view owns its box: a stack is windowed by its host, whose
    // wheel this must not steal -- and must not swallow either.
    onWheel(e) {
      if (!this.ownsView || this.readonly) return
      const act = wheelAct(e)
      if (act == 'value') return              // Alt is not ours

      e.preventDefault()
      e.stopPropagation()

      // In a view that owns its zoom, the WHEEL is the zoom: plain takes time,
      // Shift the value.  Ctrl does the same, so the app-wide pair still works
      // (see docs/Mouse_Input.md) -- but a bare wheel here scrolled a window
      // that usually does not exist yet, which is to say it did nothing
      // (Joseph, 2026-09-20).
      //
      // Panning is the scrollbars and the middle drag, which is where it is in
      // every other surface that zooms.
      const zoomAct = act == 'scroll' ? 'zoom'
        : act == 'scrollX' ? 'zoomY' : act

      const f = Math.exp(wheelPx(e) * ZOOM)
      const a = this.area()
      const s = this.span()
      const c = this.content()
      const z = this.view()
      const nx = clamp((this.ex(e) - s.x) / s.w, 0, 1)
      const ny = clamp(1 - (this.ey(e) - a.y) / a.h, 0, 1)

      // One axis at a time: Ctrl takes TIME and Ctrl-Shift the value, which is
      // the cross axis everywhere else (a piano roll's row height, a lane's).
      //
      // It used to take time and value together on a plain Ctrl, so zooming in
      // on a moment in the shape squashed the shape as well (Joseph,
      // 2026-09-20).
      const yOnly = zoomAct == 'zoomY'

      const [t0, t1] = yOnly ? [z.t0, z.t1]
        : zAxis(c.t0, c.t1, z.t0, z.t1, nx, f)
      const [v0, v1] = yOnly ? zAxis(c.v0, c.v1, z.v0, z.v1, ny, f)
        : [z.v0, z.v1]
      const zw = {t0, t1, v0, v1}

      // Wheeling all the way back out IS fitting, so the window goes away rather
      // than sitting at exactly the content: with none, the view IS the content
      // and follows it as a handle moves (see view)
      this.setZoom(c.t1 - c.t0 <= zw.t1 - zw.t0 && c.v1 - c.v0 <= zw.v1 - zw.v0
        ? null : zw)
    },


    setZoom(z) {
      this.zwin   = z
      this.zoomed = !!z
      this.wantDraw()           // the window moved: every lane's axis with it
    },


    // Where a scrollbar and its thumb are, in canvas pixels.  Along the bottom
    // and the right of the plot, inside the box the host gave us: a view in a
    // panel has no room to spend on gutters that are empty most of the time.
    barRect(axis) {
      const a = this.area()

      return axis == 'h' ? {x: a.x, y: a.y + a.h, w: a.w, h: SB}
        : {x: a.x + a.w, y: a.y, w: SB, h: a.h}
    },


    // The thumb, as a fraction of the bar (see ui/curveZoom.js)
    thumb(axis) {
      const c = this.content(), z = this.view()

      return axis == 'h' ? thumbOf(c.t0, c.t1, z.t0, z.t1, 'h')
        : thumbOf(c.v0, c.v1, z.v0, z.v1, 'v')
    },


    hitBar(x, y) {
      const bars = this.bars()

      for (const axis of ['h', 'v']) {
        if (!bars[axis]) continue

        const b = this.barRect(axis)
        if (x < b.x || b.x + b.w < x || y < b.y || b.y + b.h < y) continue

        const along = axis == 'h' ? (x - b.x) / b.w : (y - b.y) / b.h
        const t     = this.thumb(axis)

        return {axis, at: clamp(along, 0, 1),
          onThumb: t.at <= along && along <= t.at + t.len}
      }

      return null
    },


    // Put the view where a press on the bar asks for, `grab` being where in the
    // thumb it was taken hold of (a half for a jump, the real offset for a drag)
    scrollTo(axis, along, grab) {
      const c = this.content(), z = this.view()
      const t = this.thumb(axis)
      const f = clamp(along - grab * t.len, 0, 1 - t.len)

      if (axis == 'h')
        return this.panTo(c.t0 + f * (c.t1 - c.t0), z.v0)

      // The value bar runs the other way: the top of it is the TOP of the range
      const vs = z.v1 - z.v0
      this.panTo(z.t0, c.v1 - f * (c.v1 - c.v0) - vs)
    },


    // ...and the same window moved without resizing it, which is what a
    // scrollbar and a pan drag both do
    panTo(t0, v0) {
      const c = this.content(), z = this.view()
      const ts = z.t1 - z.t0, vs = z.v1 - z.v0

      t0 = clamp(t0, c.t0, c.t1 - ts)
      v0 = clamp(v0, c.v0, c.v1 - vs)

      this.zwin = {t0, t1: t0 + ts, v0, v1: v0 + vs}
      this.wantDraw()
    },


    // --- drawing -------------------------------------------------------------
    // What a change asks for, one frame at a time: a rebuild of part of the
    // picture, or just a repaint of what moves over it.  Several arriving
    // together are one piece of work, and a wheel that outruns the frame rate
    // cannot pile up redraws behind itself.  A rebuild wins over a repaint,
    // never the other way about.
    //
    // `rows` is WHAT WENT STALE -- an iterable of row indexes, or nothing at all
    // for the lot.  Dragging one point in a twenty-lane stack has to repaint one
    // row, so the damage is accumulated here and the frame rebuilds only that:
    // rebuilding the whole picture for a localized change is the difference
    // between a drag that keeps up and one that does not.
    //
    // Anything that moves the WINDOW is everything, since every lane's axis went
    // with it.  So is the grid, the row layout and the scroll offset.
    // `rows` names ENTRIES, as every caller here has one to hand; what gets
    // rebuilt is the ROW each of them is in, since a row is painted whole.
    wantDraw(rows) {
      if (rows) rows = new Set([...rows].map(i => this.rowIdx(i)))
      return this.wantRows(rows)
    },


    wantRows(rows) {
      if (!rows) this.dirty = null
      else if (this.dirty) for (const i of rows) this.dirty.add(i)

      this.want = 'draw'
      this.queue()
    },


    wantPaint() {this.want ||= 'paint'; this.queue()},


    queue() {
      if (this.raf) return

      this.raf = requestAnimationFrame(() => {
        const want = this.want
        this.raf   = null
        this.want  = null
        if (want == 'draw') this.draw()
        else if (want) this.paint([])      // only the marks moved
      })
    },


    // Rebuild what went stale in the cached picture, then paint it plus what
    // moves over it.  Runs only on an actual change -- NOT on every frame.
    draw() {
      const c = this.$refs.canvas

      // BOTH axes.  A ResizeObserver fires while the view has no height at all
      // -- collapsed in a panel, or mid-layout on the way in -- and a cache
      // sized from that is a canvas of height 0, which drawImage refuses to
      // read (Joseph, 2026-09-07).  Nothing to draw, so nothing is drawn; the
      // observer fires again when there is.
      if (!c || !c.width || !c.height) return

      // A resized cache holds nothing, so everything is stale whatever the
      // damage said
      const {ctx: sctx, fresh} = this.scene.begin(c, this.scale)
      if (fresh) this.dirty = null

      const rows = this.dirty
      this.dirty = new Set

      // A row in a group is drawn in little on its band too, so the band's row
      // is rebuilt with it
      for (const r of rows ?? []) if (0 <= this.bandOf(r)) rows.add(this.bandOf(r))

      this.renderScene(sctx, rows)

      // Put back exactly what the rebuild touched and nothing else: a one-row
      // edit is one row's blit, not the whole viewport's.  `rows` holds ROW
      // indices, not entries -- wantDraw converts on the way in.  A row's band
      // is its region as well.
      const R = this.rows()
      this.paint(rows && [...rows].flatMap(i => [R.row(i), R.band(i)])
        .filter(Boolean).map(r => this.clip(r)))
    },


    // The marks that move every frame -- the cursor, the play heads, the band,
    // the corner readout -- over the cached picture.
    //
    // `regions` is which parts of the cache to put back before the marks go on
    // -- whatever a rebuild just touched.  Null is the whole of it, for a view
    // that moved; an empty list is the frame where only the marks moved.
    //
    // Either way the strips the LAST frame wrote in are restored too, so a play
    // head crossing the screen is two thin columns of work a frame rather than a
    // full-canvas copy.  And the canvas is never cleared wholesale on that path,
    // so there is no frame on which any of it is blank.
    paint(regions) {
      const c = this.$refs.canvas
      if (!c?.width || !c.height) return

      // The picture put back pixel for pixel, then the marks over it in CSS px
      const ctx = c.getContext('2d')
      this.scene.blit(ctx, regions && [...regions, ...this.marks])
      ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)

      const box  = this.stack()
      const next = []

      ctx.save()
      this.clipRows(ctx)

      // Clipped like the picture, and for the same reason: zoomed in, a head or
      // a cursor outside the window would draw over the axis labels
      ctx.save()
      ctx.beginPath()
      ctx.rect(box.x, box.y, box.w, box.h)
      ctx.clip()

      // The transport's own, ONE line down every lane -- which is what says the
      // stack is one timeline.  Per lane these were N lines that happened to
      // land on the same x.
      if (this.cursor != null) {
        const x = this.xAt(this.cursor)
        paintCursor(ctx, box, x)
        next.push(this.markAt(x, box))
      }

      if (Number.isFinite(this.head)) {
        const x = this.xAt(this.head)
        paintHead(ctx, box, x, 0, true, this.hue, true)
        next.push(this.markAt(x, box))
      }

      // ...and one line per sounding VOICE, in the lane's own t.  The fill
      // layout's: a stacked lane has no head of its own -- it runs on the
      // transport, which is the white line above.
      if (!this.rowH && this.playheads.length) {
        const L = this.laneOf(0)

        for (const m of this.playheads) {
          const x = L.xOf(m.value)
          paintHead(ctx, box, x, m.vo, m.live, this.hue)
          next.push(this.markAt(x, box))
        }
      }

      ctx.restore()

      // The band is an overlay too: it moves with the pointer, and rebuilding
      // the rows under it to draw a rectangle would be the same waste.  Over the
      // whole picture, not one row -- that is the gesture a canvas per lane
      // could not have -- but still inside it: the margins beyond hold the axis
      // labels.
      if (this.drag?.mode == 'band') {
        const d = this.drag

        ctx.save()
        ctx.beginPath()
        ctx.rect(box.x, box.y, box.w, box.h)
        ctx.clip()
        paintBand(ctx, d, this.hue)
        ctx.restore()

        next.push(this.clip({x: Math.min(d.x0, d.x1) - 2,
          y: Math.min(d.y0, d.y1) - 2, w: Math.abs(d.x1 - d.x0) + 5,
          h: Math.abs(d.y1 - d.y0) + 5}))
      }

      // ...and the corner readout, which changes on every pointer move.  In the
      // The markers, over everything: they bound what is drawn, so they are read
      // against it and must not be hidden by it
      if (this.markers?.length) {
        const L = this.laneOf(0)
        const d = this.drag

        paintMarkers(ctx, L, L.rect, this.markers.map(m => {
          const held = this.pendAt(m.id)
          const on   = d?.mode == 'mark' && d.id == m.id

          return {...m, on, at: on ? d.at : held ?? m.at}
        }))

        // Up to the top of the GUTTER: the flags are drawn above the plot, so
        // a rect that starts at the plot leaves them on screen and a dragged
        // marker trails copies of itself (Joseph, 2026-09-19)
        next.push(this.clip({x: L.rect.x - 12, y: L.rect.y - MARK_H - 2,
          w: L.rect.w + 24, h: L.rect.h + MARK_H + 4}))
      }

      // What Cut would cut on, and the range Draw is dragging out.  Both are
      // pointer-rate and neither is in the document, so both are overlay marks
      // and never touch the cached picture.
      const d0 = this.drag

      if (d0?.mode == 'range') {
        const row = this.rows().row(d0.row)
        const x0  = this.xAt(Math.min(d0.from, d0.to))
        const x1  = this.xAt(Math.max(d0.from, d0.to))

        ctx.save()
        ctx.fillStyle   = T.ghost
        ctx.strokeStyle = T.ghostFrame
        ctx.fillRect(x0, row.y, Math.max(1, x1 - x0), row.h)
        ctx.strokeRect(Math.round(x0) + 0.5, Math.round(row.y) + 0.5,
          Math.max(1, Math.round(x1 - x0)) - 1, Math.round(row.h) - 1)
        ctx.restore()

        next.push(this.clip({x: x0 - 2, y: row.y - 2,
          w: x1 - x0 + 5, h: row.h + 5}))
      }

      if (this.cutAt != null) {
        const row = this.rows().row(this.cutAt.row)
        const x   = Math.round(this.xAt(this.cutAt.at)) + 0.5

        ctx.save()
        ctx.strokeStyle = T.cut
        ctx.lineWidth   = 1
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(x, row.y)
        ctx.lineTo(x, row.y + row.h)
        ctx.stroke()
        ctx.restore()

        next.push(this.markAt(x, row))
      }

      // A Ctrl-drag: the originals stay drawn where they are and these are the
      // copies, following the pointer.  Both at once is the whole point --
      // seeing only the destination says nothing about what is being left
      // behind (Joseph, 2026-09-19).
      // ...and after the drop, until the new clips come back.
      const cp = d0?.mode == 'clip' && d0.copy && d0.moved ? d0
        : this.pendCopy?.seen === this.lanes ? this.pendCopy : null

      if (cp) {
        ctx.save()
        ctx.strokeStyle = T.ghostFrame
        ctx.fillStyle   = T.ghost

        for (const i of cp.group) {
          const s0 = this.lanes[i]?.span
          if (!s0) continue

          const to  = clamp((this.lanes[i].row ?? i) + (cp.drow || 0), 0,
            this.nRows() - 1)
          const x0  = this.xAt(s0.start + cp.dn)
          const x1  = this.xAt(s0.end + cp.dn)
          const r   = this.ghostRect(to, x0, x1)

          this.paintGhost(ctx, r, this.lanes[i].name)
          next.push(this.clip({x: r.x - 2, y: r.y - 2, w: r.w + 5, h: r.h + 5}))
        }

        ctx.restore()
      }

      // Clips waiting to be put down, where they would land.  On the OVERLAY:
      // they follow the pointer, and the cached picture must not be rebuilt for
      // something that is not in the document yet.
      const g = this.ghost && this.ghostAt

      if (g) {
        // `span` is in WINDOW units, as every position crossing this boundary
        // is: it was being handed over in bars and added to a window position,
        // which drew the ghost as wide as the number of bars happened to be
        // (Joseph, 2026-09-19).
        let at = g.at

        for (const c of this.ghost) {
          const x0 = this.xAt(at)
          const r  = this.ghostRect(g.row, x0, this.xAt(at += c.span ?? 0))

          this.paintGhost(ctx, r, c.name, {kind: c.kind, ...(c.view ?? {})})
          next.push(this.clip({x: r.x - 2, y: r.y - 2, w: r.w + 5, h: r.h + 5}))
        }
      }

      // picture it made moving the mouse rebuild every row on screen.
      if (this.labelled())
        next.push(this.clip(
          paintHover(ctx, this.area(), this.margins, this.hoverText())))

      ctx.restore()
      if (this.ruler) this.paintTL(ctx, next)

      this.marks = next.filter(Boolean)
    },


    // Everything of the lanes' is under the timeline, where there is one: a
    // row scrolled up behind it is still in the stack, and its picture and its
    // marks would land on the ruler
    clipRows(ctx) {
      if (!this.ruler) return

      const t = this.margins.t
      ctx.beginPath()
      ctx.rect(0, t, this.cw, this.ch - t)
      ctx.clip()
    },


    // --- the timeline across the top (see `ruler`) ---------------------------
    // Over the rows' own axis, so a bar on it is the same x as in every lane
    timeline() {
      const a = this.area(), r = this.ruler

      return Object.assign(this.tl, {box: {x: a.x, y: 0, w: a.w,
        h: this.margins.t}, span: this.rows().span(), view: r.view,
        loop: r.loop, snap: r.snap})
    },


    inRuler(x, y) {
      return !!this.ruler && y < this.margins.t && this.margins.l <= x
    },


    // A press on it: the pointer is held, so the gesture's moves come here
    // wherever they go
    downTL(e) {
      this.capture(e)
      this.inTL = true
      this.timeline().down(this.ex(e), this.ey(e), e)
    },


    // The pointer over it: whatever of the lanes' it lit let go, and the
    // ruler's own pointer and tip
    moveTL(e, x, y) {
      const c      = this.$refs.canvas
      const cursor = this.timeline().move(x, y, e)

      this.hoverGutter(-1, -1)
      this.hotOff()
      this.helpTo('ruler')
      if (cursor && c.style.cursor != cursor) c.style.cursor = cursor
      if (c.title != TIP) c.title = TIP
    },


    upTL() {
      this.$refs.canvas.releasePointerCapture?.(this.dragId)
      this.dragId = null
      this.inTL   = false
      this.tl.up()
    },


    // Its part of the cursor and the head -- the lanes' own lines, carried on
    // up to the loop strip -- and the head's flag and the readout over them
    paintTL(ctx, next) {
      const tl = this.timeline(), b = tl.box, top = tl.top()
      const up = {y: top, h: b.y + b.h - top}

      ctx.save()
      ctx.beginPath()
      ctx.rect(b.x, b.y, b.w, b.h)
      ctx.clip()

      if (this.cursor != null) {
        const x = this.xAt(this.cursor), r = this.readout

        paintCursor(ctx, up, x)
        next.push(this.markAt(x, up))
        if (r) next.push(this.clip(tl.paintReadout(ctx, x, r.at, r.label)))
      }

      if (Number.isFinite(this.head)) {
        const x = paintHead(ctx, up, this.xAt(this.head), 0, true, this.hue, true)
        next.push(this.markAt(x, up), this.clip(tl.paintFlag(ctx, x)))
      }

      ctx.restore()
    },


    // The strip one vertical mark wrote in, wide enough for a 1.5px line landing
    // on a half pixel
    markAt(x, box) {
      return this.clip({x: Math.floor(x) - 2, y: box.y, w: 5, h: box.h})
    },


    // A rect in CSS px as the bitmap rect it touches (see ui/Canvas.devRect)
    clip(r) {return devRect(this.$refs.canvas, r, this.scale)},


    // The picture, layer by layer (see ui/curvePaint.js).
    //
    // Per ROW, and only the rows that are BOTH on screen and stale.  The rows are
    // contiguous -- each carries the gap above its plot -- so drawing them in
    // turn paints one continuous picture, and a point at v 0 or v 1 is drawn whole instead of sliced by a canvas edge that is no longer
    // there.  It also means one row can be rebuilt without touching the rest:
    // a row's own rect is everything its layers draw in.
    //
    // `rows` null is all of them.  Everything drawn OUTSIDE the rows -- the
    // scrollbars, the axis labels, the scale -- belongs to the view rather than
    // to any lane, so it only has to be redrawn when the whole picture is.
    renderScene(ctx, rows) {
      const all  = !rows
      const vis  = this.visible()
      const todo = all ? vis : vis.filter(i => rows.has(i))

      // A stack is its own colour below its last row, and its label column the
      // column's: what shows where there are no more lanes (Joseph, 2026-09-29)
      if (all) {
        ctx.clearRect(0, 0, this.cw, this.ch)

        if (this.rowH) {
          paintBox(ctx, {x: 0, y: 0, w: this.cw, h: this.ch}, T.plot)
          if (this.gutter)
            paintBox(ctx, {x: 0, y: 0, w: this.margins.l, h: this.ch}, T.gutter)
        }

        if (this.ruler) this.timeline().paint(ctx)
        if (this.gutter?.all)
          paintAllFolds(ctx, this.cornerCell(), this.gutterHot)
      }
      if (!todo.length && !all) return

      // Mapped ONCE for the whole stack: a shared axis means these land on the
      // same x in every lane, so mapping them per lane was the same answer N
      // times (see xAt)
      const xs = this.gridLines?.map(g => ({x: this.xAt(g.at), major: g.major}))
      const ys = this.hLines
      const lp = this.loop?.on && this.loop.start < this.loop.end
        ? [this.xAt(this.loop.start), this.xAt(this.loop.end)] : null


      // A ROW at a time, and the entries in it after: the background, the grid
      // and the loop are the ROW's and are painted once, or the second entry in
      // a row would clear the first one off it.
      const last = this.lastRow()

      ctx.save()
      this.clipRows(ctx)

      for (const ri of todo) {
        const row = this.rows().row(ri)
        const on  = this.inRow(ri)
        const g   = this.gutter?.rows?.[ri]

        // A band over the row: its own background, its lanes in little, and
        // its group's label
        const band = this.rows().band(ri)
        if (band) {
          paintPlot(ctx, band)
          paintEdge(ctx, band)
          if (g?.band?.n) this.paintMembers(ctx, band, ri, g.band.n)
          if (g?.band?.off) {
            ctx.fillStyle = OFF
            ctx.fillRect(band.x, band.y, band.w, band.h)
          }

          if (g?.band) paintGroup(ctx, {x: 0, y: band.y, w: this.margins.l,
            h: band.h}, {...g.band, hot: this.gutterHot == `gfold:${ri}`,
            last: ri == last && !row.h})
        }

        if (!row.h) continue                   // only its band is drawn

        ctx.save()
        ctx.beginPath()
        ctx.rect(row.x, row.y, row.w, row.h)
        ctx.clip()

        // The row's own background REPLACES what was there, which is what makes
        // a lone row rebuildable: nothing under it survives to show through
        ctx.clearRect(row.x, row.y, row.w, row.h)
        paintPlot(ctx, row)
        if (this.rowH) paintEdge(ctx, row)

        // The value grid runs over the row, so it is mapped by whatever entry
        // the row has -- every one of them shares the value axis
        const R = this.laneOf(on.length ? on[0] : 0)

        // A HOLD is one curve's own end, so only a row that is one curve has
        // one: where a row holds clips, what it puts out past the last of them
        // is the gaps' answer, and a clip's axis runs past 1 as soon as it
        // repeats -- which drew 45% black from the end of its first repetition
        // out to the edge of the row, a shadow behind every repeating clip
        // (Joseph, 2026-09-21)
        if (!this.hasClips()) paintHold(ctx, R, row)
        if (lp) paintLoop(ctx, row, lp[0], lp[1])

        paintGrid(ctx, row,
          xs ?? this.derivedXs(R), ys.map(g => ({y: R.yOf(g.v), major: g.major})))

        if (this.bipolar) paintZero(ctx, R, row)

        if (this.hasClips()) paintGaps(ctx, R, row, this.gapsIn(ri, row))

        for (const li of on) {
          if (!this.entryOf(li)) continue        // wholly off screen

          const spec = this.lanes[li]
          const L    = this.laneOf(li)
          const r    = L.rect

          // A clip is clipped to its own rect: its curve stays inside it by
          // construction, but its points do not -- one at either end reaches a
          // handle's radius past, which would put it on the neighbour
          if (spec.span) {
            ctx.save()
            ctx.beginPath()
            ctx.rect(r.x, r.y, r.w, r.h)
            ctx.clip()
          }

          // What is IN the clip is the kind's to draw; where it goes, how often
          // and what is clipped to what is this view's (see ui/clipPaint.js).
          // A host with no clips at all -- a Curve, a transfer curve -- names no
          // kind and gets the curve painter, which is what it has always had.
          const paint = paintOf(spec.kind)

          // A row folded to its clips' headers has no body to draw
          this._ys = sampleBuf(r.w, this._ys)
          if (r.h) paint.body(ctx, {lane: L, rect: r, hue: this.hue,
            bipolar: this.bipolar, buf: this._ys, beats: spec.beats})

          // Once per REPETITION: a curve repeats per pixel inside `samples`,
          // but a point is drawn at its own t and so lands in the first one
          // only.  Translated rather than re-mapped, the axis being affine in
          // exactly that coordinate (see curveLane.Lane.reps).
          // `reps` hands back OFFSETS on the axis, so the pixels to shift by
          // are what the axis says that offset is worth.  Multiplying by a
          // per-period width was right only while a period was 1 of them: with
          // a loop it is the loop's WIDTH, and every repetition after the first
          // landed a fraction of the way along (Joseph, 2026-09-20).
          const x0 = L.xOf(0)

          for (const k of (!r.h ? [] : L.repeat ? L.reps(6) : [0])) {
            const arg = {lane: L, rect: r, hue: this.hue,
              picked: this.picked.get(li)}

            ctx.save()
            if (k) ctx.translate(L.xOf(k) - x0, 0)
            paint.overlay(ctx, arg)
            paint.handles(ctx, arg)
            ctx.restore()
          }

          if (spec.span) {
            ctx.restore()
            paintClip(ctx, L, r, this.headerOf(li), {name: spec.name,
              on: this.clipPicked(li), badge: this.badge(li), color: spec.color})
          }

          // ...and a clip switched off, header and all
          if (spec.off) {
            const top = this.headerOf(li)?.y ?? r.y

            ctx.fillStyle = OFF
            ctx.fillRect(r.x, top, r.w, r.y + r.h - top)
          }
        }

        if (this.offRows[ri]) {
          ctx.fillStyle = OFF
          ctx.fillRect(row.x, row.y, row.w, row.h)
        }

        ctx.restore()

        if (g) paintLabel(ctx, {x: 0, y: row.y, w: this.margins.l, h: row.h},
          {...g, hot: this.gutterHot == `fold:${ri}`, last: ri == last})
      }

      // ...and under the last label, the button that adds another
      const add = this.gutter?.add
      if (all && add)
        paintAdd(ctx, this.addCell(), this.gutterHot == 'add', add.off)

      ctx.restore()
      if (!all) return

      paintBars(ctx, this.bars(), a => this.barRect(a), a => this.thumb(a))

      // The axis labels and the scale are the FILL layout's: a stack has no
      // margins to put them in, and its host labels the shared axis once above.
      if (this.labelled()) {
        // Labelled where the HEAVY grid lines are, so a label always has a line
        // under it and both refine together as the view zooms (see derivedXs).
        // Log time keeps the fixed fifths, as its grid does.
        const L0 = this.laneOf(0)

        paintLabels(ctx, L0, this.area(), this.margins, this.axisText,
          this.timeFmt, this.ownsView ? SB : 0,
          this.logTime ? null : this.gridTs(L0, LABEL_PX))
        paintScale(ctx, this.ch, this.scaleLabel)
      }
    },


    // Whether there is a margin to label the axis in -- and so whether there is
    // anywhere to write the corner readout either
    labelled() {return 14 <= this.margins.b && this.lanes.length},


    // The step the time grid is DRAWN at, in axis t: the grid's own division
    // (Lane.gridStep) doubled until the lines are at least `minPx` apart.
    //
    // The division alone is not drawable at every zoom.  A 90-bar clip at 1/8
    // is 720 of them -- a grey wash unzoomed, and every label on top of the
    // next -- while the fixed fifths this used to draw never refined at all, so
    // zooming in on that same clip still showed lines 18 bars apart.  The step
    // has to follow the zoom in both directions, and stop at the division
    // itself going in (Joseph, 2026-09-20).
    timeStep(L, minPx) {
      const a = L.axis, z = L.view
      const span = (z.t1 - z.t0) * (a.end - a.start)     // t across the plot
      const fine = L.gridStep

      if (!(0 < span) || !(0 < L.rect.w) || !(0 < fine)) return 0

      const want = span * minPx / L.rect.w
      let step = fine
      while (step < want) step *= 2

      return step
    },


    // The t of every grid line on show, coarsest first so `major` wins where
    // the two land together
    gridTs(L, minPx) {
      const step = this.timeStep(L, minPx)
      if (!(0 < step)) return []

      const t0  = L.rawT(L.rect.x), t1 = L.rawT(L.rect.x + L.rect.w)
      const out = []

      for (let i = Math.ceil(Math.min(t0, t1) / step - 1e-9);
        i * step <= Math.max(t0, t1) + 1e-9; i++) out.push(i * step)

      return out
    },


    // Grid lines derived from the value grid, in the LANE's own t -- which is
    // what carries the log-time warp, and why these cannot be mapped with the
    // shared `xAt`.
    //
    // Log time keeps the fixed fifths: the warp makes a uniform step in t a
    // non-uniform one on screen, so "far enough apart to read" is not one
    // answer for the whole axis.
    derivedXs(L) {
      const out = []

      if (this.logTime) {
        for (let i = 1; i < this.gridDiv; i++)
          out.push({x: L.xOf(i / this.gridDiv)})
        for (const t of TICKS) out.push({x: L.xOf(t), major: true})

        return out
      }

      const major = new Set(this.gridTs(L, LABEL_PX).map(t => t.toFixed(9)))

      for (const t of this.gridTs(L, GRID_PX))
        out.push({x: L.xOf(t), major: major.has(t.toFixed(9))})

      return out
    },


    // What the pointer is over, as the corner reads it.  The handle mode leads
    // it: that is the one thing on screen whose state is not visible from the
    // shape itself.
    // What a window value is worth, for the axis and for the readout -- one
    // answer, so they cannot disagree.  `valueFmt` where the host knows what
    // the curve drives; otherwise the window itself, which is 0..1 or -1..1
    // depending only on how the curve is read.
    // Returns the STRING, not a formatter that makes one: both callers below
    // treat it as the answer, so handing back a function put the function's own
    // source in the readout and on the axis labels (Joseph, 2026-09-19).  It
    // only showed where a host supplies `valueFmt` AND there are margins to
    // label, which the clip editor is the first view to do.
    valueText(v, lane) {
      if (this.valueFmt) return this.valueFmt(v, lane)

      return (this.bipolar ? v * 2 - 1 : v).toFixed(2)
    },


    // The axis labels are the FILL layout's, which is one lane filling its box.
    // Takes the value, like every other formatter here: this is a METHOD, so
    // handing back an arrow made `fmt(v)` the arrow itself, and the axis read
    // the tail of its own source (Joseph, 2026-09-20).
    axisText(v) {return this.valueText(v, 0)},


    //
    // Read off the selected point rather than handed over by the painter, which
    // is what lets this be an OVERLAY: the readout follows the pointer, and it
    // must not need a row rebuilt to know what to say.
    hoverText() {
      if (!this.hover) return ''

      const sel  = this.selected
      const p    = sel && this.lanes[sel.lane]?.bezier
        ? this.shape(sel.lane)[sel.index] : null
      const mode = p ? handleMode(p) : null
      return `${mode ? mode + '   ' : ''}t ${this.hover.t.toFixed(2)}  v ${
        this.valueText(this.hover.v, this.hover.lane)}`
    },
  },
}
</script>


<template lang="pug">
.lane-view(ref="root", tabindex="0", @keydown="onKey")
  //- A bar of its own ONLY where there is no toolbar above to put its tools on
  //- (see ui/panelTools.js).  Every one of them is published either way, so the
  //- same tools appear whether this is a panel's editor, a stack under a ruler
  //- or a thing standing on its own -- and a host that has a bar gets ONE bar.
  //- The host's slot leads it, because what it holds acts on the whole shape --
  //- loading one, saving one -- and that is what leads every panel toolbar (see
  //- ui/PanelFile.vue); the rest of the bar is what is being edited.
  .lv-bar.panel-bar(v-if="!panelTools", ref="bar")
    .lv-tools
      slot(name="tools")
    PanelTools(lead)
    PanelTools
  canvas(ref="canvas",
    @pointerdown="onDown",
    @pointermove="onMove",
    @pointerup="onUp",
    @pointercancel="onUp",
    @pointerleave="onLeave",
    @lostpointercapture="onUp",
    @dblclick="onDblClick",
    @wheel="onWheel",
    @dragover="onMediaOver",
    @dragleave="onMediaLeave",
    @drop="onMediaDrop",
    @contextmenu="onContext")
</template>


<style lang="stylus">
.lane-view
  display flex
  flex-direction column
  flex 1
  min-height 0
  outline none
  background #000

  // Only up where there is no toolbar above to publish to, so what is in it is
  // whatever `PanelTools` renders (see ui/panelTools.js) plus the host's slot.
  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .lv-bar
    gap 4px
    padding 4px
    border-bottom 1px solid #333

    // The host's own, leading the bar: it acts on the whole shape where the
    // rest of the bar acts on what is being edited
    .lv-tools
      display flex
      align-items center
      gap 4px

  canvas
    flex 1
    min-height 0
    width 100%
    display block
</style>
