<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PanelTools   from '../PanelTools.vue'
import {makeTools, withHelp} from '../panelTools.js'
import {PHOSPHOR}   from '../voiceColor.js'
import {typing}     from '../keys.js'
import {KINDS} from '../../engine/kinds/index.js'
import {Lane, sampleBuf} from '../kinds/Lane.js'
import {Rows} from './rows.js'
import {fitCanvas, Scene, devRect, snapPx, paintBox, rescaling} from '../Canvas.js'
import {Timeline} from '../editor/timeline.js'
import T          from '../theme.js'
import {sampleCurve} from '../../algo/CurveShape.js'
import {paintPlot, paintLoopTint, paintGrid, paintBand,
  paintCursor, paintHead, TICKS, OFF} from '../editor/chrome.js'
import {paintRowEdge, paintClip, paintClipHead, paintGaps, paintLabel, paintGroup, paintStrips,
  paintAdd, paintAllFolds, addBox, allBoxes, ADD_H, FOLD_W}
  from './lanePaint.js'
import {ScrollBar, SB} from '../editor/ScrollBars.js'
import {uiOf, drawClip}    from '../kinds/index.js'
import {freeform, isPrimary, isRemove, extend, ctrlKey} from '../pointer.js'
import {CURSORS}   from '../toolCursor.js'
import {TRAVEL}    from '../editor/ItemEdit.js'
import {dragKinds, mediaURIs, draggedURIs, previewing}
  from '../../components/mediaDrag.js'
import {parse}     from '../../engine/MediaRegistry.js'

// Every lane's whole axis across its row, and 0..1 up it: the stack's window is
// its host's, handed over as each lane's `axis` (see the `lanes` prop)
const FULL    = {t0: 0, t1: 1, v0: 0, v1: 1}
const NO_BARS = {h: false, v: false}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Where header `bar` lies over the headers in `heads`, as sorted stretches
// [x0, x1, how many it is over]
function overOf(heads, bar) {
  const ins = heads.map(({bar: h}) => [Math.max(h.x, bar.x),
    Math.min(h.x + h.w, bar.x + bar.w)]).filter(([a, b]) => a < b)
  const xs  = [...new Set(ins.flat())].sort((p, q) => p - q)
  const out = []

  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1]
    const n = ins.filter(([p, q]) => p <= a && b <= q).length
    if (!n) continue

    const last = out.at(-1)
    if (last && last[1] == a && last[2] == n) last[1] = b
    else out.push([a, b, n])
  }

  return out
}

// How near a clip's vertical edge a press has to be to take hold of it, in px.
// Wider than it looks: the frame is a hairline, and an edge that can only be
// grabbed on its own pixel cannot be grabbed at all.
const EDGE = 5

// The label column's buttons (see gutterAt), and what each says it does
const BUTTONS = new Set(['add', 'foldAll', 'openAll'])
const TIPS    = {add: 'Add a lane at the bottom',
  foldAll: 'Fold every lane and group', openAll: 'Open every lane and group'}

// Whether two lanes' slices of the axis are the same one.  This is what tells an
// edit echoing back from a window that MOVED, and so whether one row is stale or
// all of them are (see echoed).
const sameAxis = (a, b) =>
  a === b || (!!a && !!b && a.start === b.start && a.end === b.end)


// A Lanes' STACK: N lanes of clips on one shared axis, under a ruler, on ONE
// canvas -- the rows, their labels and groups, the clips on them and the ones
// on the pointer, a library drag dropped onto one, and the timeline across the
// top (see docs/Lanes.md, docs/Clip_Kinds.md).
//
// What is IN a clip is drawn by its kind (see ui/kinds/), and edited where it
// lies with its own editor's gestures -- a curve's points, a pattern's notes, a
// sequence's events (see ClipUI.Edit, ui/editor/ItemEdit.js): the same ones,
// on the same selection, as the editor filling a panel has.
//
// A stack of separate canvases could not do three things this can:
//
//  - A band select is a box over the CANVAS.  Per lane it was clipped at every
//    lane boundary, which looked like a bug, and it could only ever reach the
//    clips of the one lane it started in.
//  - The selection spans lanes, so Delete takes all of it -- and takes it as
//    ONE edit, which is one step to undo (see ui/editor/ItemEdit.commitAll).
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
  name:       'LaneStack',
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
    //              grabbable overlay are drawn (see ui/kinds/).  Absent
    //              is a curve
    //   color      its LANE's color, '#rrggbb', which tints its header -- or
    //              absent, for the header every clip had before lanes had one
    //   snapTo     what this lane's time axis snaps to, where it is not the
    //              value grid's divisions (a lane on the song's bars)
    //
    // A lane here has no Bezier handles: a handle is an offset reaching up to a
    // whole axis away, so on a row a few dozen px tall it belongs outside the
    // lane, which is nowhere.  Shapes that already hold handles still draw and
    // still play; they are edited where there is room for them (Joseph,
    // 2026-09-03).
    //
    // Nothing that moves per FRAME belongs in here: the whole array is watched
    // deeply, so a head arriving 47 times a second would rebuild the picture
    // that often.  Those get their own props below (see `head`).
    lanes: {type: Array, required: true},

    // How many ROWS the entries are spread over: a row holds its lane's clips
    rowCount:  {type: Number, default: 0},

    // Row height in px, and the space between one row's plot and the next
    rowH:      {type: Number, default: 0},
    gap:       {type: Number, default: 0},
    // Rows of their own heights, by row: `{h, head}` -- `h` that row's `rowH`,
    // 0 for one not drawn, and `head` the px of a band above it that no plot
    // owns (see Rows.layout).  Null is every row `rowH` tall.
    rowSizes:  {type: Array, default: null},
    // How far the host has scrolled the stack.  The canvas stays put (it is the
    // viewport) and the rows move under it.
    scrollTop: {type: Number, default: 0},

    // --- the shared axis, all in window units (0..1 across the plot) ---------
    // Vertical grid lines as [{at, major}]: the song's bars, which are the
    // host's to place
    gridLines: {type: Array,  default: () => []},
    loop:      {type: Object, default: null},   // {on, start, end}
    cursor:    {type: Number, default: null},   // another surface's pointer
    head:      {type: Number, default: null},   // the transport's play head
    // A TIMELINE across the top margin, pinned while the rows scroll under it:
    // {view, loop, snap} in the song's own units (see ui/editor/timeline.js).  On this
    // canvas, so the head and the cursor through it are the lanes' own lines
    // -- on a canvas of its own it was a second pixel grid, and the head across
    // the two never quite lined up (Joseph, 2026-09-30).  Its gestures come
    // out as `ruler` (name, value), and with `zoom` set a drag below its loop
    // strip is the view's (see Timeline.zoom).
    ruler:     {type: Object, default: null},
    // ...and what its readout says of the cursor: {at, label}, the song
    // position and what the host has under it
    readout:   {type: Object, default: null},
    // --- the view, which is the host's ----------------------------------------
    // The stack owns the timeline, and a lane in it must not be able to scroll
    // or zoom out of step with the one beside it: the host's scrollbars, per
    // axis `[c0, c1, z0, z1]` -- the room it may scroll through and what of it
    // is on show, in the host's units -- are drawn here, and a press on one
    // comes back as `scroll` {axis, start} (see scrollBars).  The wheel is not
    // even swallowed, so the host's own handler sees it.
    scroll:   {type: Object, default: null},

    // The label column on the left and the ruler along the top
    margins:    {type: Object,  required: true},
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
    // What the left button does on a clip: the host's tool (see
    // ui/lanes/laneTools.js).  Under 'point' a curve clip's points are edited
    // in place.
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
    // Where a curve clip's points snap: the host's snap on, and a value grid
    // of `gridDiv`; in time a lane is on the song's bars (see `snapTo` on a
    // lane)
    snap:       {type: Boolean, default: true},
    gridDiv:    {type: Number,  default: 16},
    gridBase:   {type: Number,  default: 1},
    // The phosphor the shapes are drawn in
    hue:        {type: Number,  default: PHOSPHOR.cyan},
    // A pattern's snap, in beats: the song's grid, which a note or an event
    // made or resized in place lands on (see NoteUI.editHost)
    snapBeats:  {type: Number, default: 0.25},
    barBeats:   {type: Number, default: 4},
  },


  emits: ['preview', 'change', 'hover', 'pick', 'clips', 'clip', 'newclip',
    'menu', 'drop', 'gutter', 'help', 'openclip', 'media', 'dragging', 'ruler',
    'scroll'],


  // What the TOOLBAR needs to know, and nothing else: how many points are
  // selected.  The selection itself is not reactive -- it is rewritten per
  // pointer move -- and none of that should re-render anything, since this view
  // draws by hand (see redraw).
  data() {return {nPicked: 0}},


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

    hue()        {this.wantDraw()},
    handles()    {this.wantDraw()},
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
    ruler:       {handler() {this.wantDraw()}, deep: true},
    scroll:      {handler() {this.wantDraw()}, deep: true},
    readout:     {handler() {this.wantPaint()}, deep: true},

    // ...and the tools onto whatever bar they belong on.  Keyed so they sit
    // left of what a host's own views add (see ui/panelTools.js).
    tools: {immediate: true,
      handler(items) {this.bar.set('20:curve', withHelp(this, items))}},
  },


  // Not reactive: the gestures on what is in the clips, one set a kind, and
  // what they have committed (see editOf), the frame a draw is waiting on, the
  // per-pixel sample buffer -- everything here redraws by hand.
  created() {
    this.edits    = new Map    // kind -> its gestures (see editOf)
    this.cw = this.ch = 0      // the canvas in CSS px, and its bitmap's scale
    this.scale    = 1          // (see resize)
    this.scene    = new Scene  // the picture between frames (see draw)
    this.raf      = null
    this.want     = null
    this._ys      = null
    this.drag     = null       // a gesture of the stack's own: a clip, a band
    this.free     = false      // Alt held: this gesture ignores the snap
    this.dragId   = null       // the pointer a drag has captured
    this.lit      = new Set    // the rows the item gestures drew on last
    this.seen     = null       // the shapes last seen from the host (see echoed)
    this.seenAx   = null       // ...and their axes, which a pan moves
    this.dirty    = null       // which rows are stale; null = all (see wantDraw)
    this.pendClip = null       // a committed clip placement, until it echoes back
    this.pendCopy = null       // ...and a committed Ctrl-drag copy, likewise
    this.pendGhost = null      // ...and clips put down from the pointer
    this.clipSel  = new Set    // which CLIPS are selected, by id (see below)
    this.ghostAt  = null       // ...and where a clip waiting to be put down is
    this.cutAt    = null       // ...and where the Cut tool would cut
    this.helpPart = null       // what the help was last told (see helpTo)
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


    // Which entry each clip is, by its id.  What outlives an edit -- the clip
    // selection, and every gesture's picks, focus and held echo inside a clip
    // -- is held by id, since an edit renumbers the entries (see
    // engine/clips.withIds); this is how it finds them again.  Computed, so it
    // is built once per `lanes` and not per lookup.
    entryById() {return new Map((this.lanes ?? []).map((l, i) => [l?.id, i]))},


    // The toolbar these tools go on: the host's where there is one, else the one
    // drawn below.  A COMPUTED because `provide` reads it and that runs before
    // `created` -- and cached, so it is one registry and not one per read
    // (nothing reactive is in it).
    bar() {return this.panelTools ?? makeTools()},


    // What this view puts on the toolbar above it: ERASE, for what is selected
    // in its clips -- the selection is what only this view can know, so nothing
    // else could offer it.  The stack's own bar carries its snap and its zoom.
    //
    // Reactive, so the button is dead until something is selected -- which is
    // also what says the selection is a thing the toolbar knows about.
    tools() {
      return [{key: 'erase', icon: 'eraser', title: 'Delete what is selected',
        off: () => !this.nPicked, act: () => this.deleteItems()}]
    },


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
    // --- the geometry --------------------------------------------------------
    // The whole drawing area: the canvas less the margins the host asked for,
    // less whatever the scrollbars take.  Inside the plot rather than outside,
    // so nothing about those margins changes when a zoom appears.
    area() {
      const m = this.margins

      // The scrollbars' room is reserved WHENEVER they can appear, not only
      // while they are there: taken as they appeared, the plot shrank and
      // everything in it jumped (Joseph, 2026-09-20)
      const sb = this.scroll ? SB : 0

      return {x: m.l, y: m.t,
        w: this.cw - m.l - m.r - sb,
        h: this.ch - m.t - m.b - sb}
    },


    // Where the rows are: all of it pure arithmetic, and none of it here (see
    // Rows).  Rebuilt per read for the same reason a Lane is --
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


    // The entries a gesture has hold of and is drawing somewhere new -- a move
    // under way, or one let go of and not yet echoed back -- which are drawn
    // over everything on their rows
    heldClips() {
      const d = this.drag?.mode == 'clip' && !this.drag.copy && this.drag.moved
        ? this.drag : this.pendNow()

      return d?.group ?? new Set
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

      // Its edges on the pixel grid the plot is on (see Rows.onGrid),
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
    // the pad at either end (see Rows.span)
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
    // column, or null for the view at large --
    // told once, as that changes, since the canvas is one element and the
    // help's own hover never fires again inside it (see help/panel.helpAt)
    helpTo(part) {
      if (part === this.helpPart) return
      this.helpPart = part
      this.$emit('help', part)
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
    // Handed a set of ENTRIES, held as the clips' ids: an edit can split,
    // merge, delete or add clips and renumber every entry after them, and the
    // selection was dropped whenever that happened.  A clip that is gone is
    // simply no longer among them.
    selectClips(set) {
      const was = this.selEntries()

      this.clipSel = new Set([...set].map(i => this.idOf(i)))

      const rows = new Set
      for (const i of [...was, ...set]) rows.add(this.rowIdx(i))

      this.wantRows(rows)
      this.$emit('clips', [...set])
    },


    // ...and back: the selected clips as the entries they are now
    selEntries() {
      return [...this.clipSel].map(id => this.atId(id)).filter(i => 0 <= i)
    },


    clipPicked(i) {return this.clipSel.has(this.idOf(i))},


    toggleClip(i) {
      const next = new Set(this.selEntries())
      if (next.has(i)) next.delete(i)
      else next.add(i)

      this.selectClips(next)
    },


    // A clip's id, by its entry, and its entry by its id (or -1)
    idOf(i)  {return this.lanes[i]?.id},
    atId(id) {return this.entryById.get(id) ?? -1},

    // ...and the edits of a gesture on clips that are still there: one deleted
    // under it has no entry, and -1 would have reached the host as the first
    live(edits) {return edits.filter(e => 0 <= this.atId(e.i))},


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


    // The gestures entry `i` is edited with where it lies, or null for a kind
    // a double-click opens instead (see ClipUI.Edit).  ONE set a kind, however
    // many of its clips the stack holds, so a selection can span them: a move
    // takes every clip it is in by one distance along the axis they share.
    editOf(i) {
      const UI = uiOf(this.lanes[i]?.kind)
      if (i < 0 || !UI.Edit) return null

      let ed = this.edits.get(UI)
      if (!ed) this.edits.set(UI, ed = new UI.Edit(this.itemHost(UI)))
      return ed
    },


    // ...and what they ask of the stack: what every kind's gestures do, and
    // what a kind of its own adds (see ClipUI.editHost).  Assigned onto that
    // rather than spread, which would read its getters once and keep the value.
    itemHost(UI) {
      const key  = KINDS[UI.kind]?.key
      const host = UI.editHost(this)

      Object.defineProperties(host, {
        tool: {get: () => this.tool},
        hue:  {get: () => this.hue},
      })

      // What they hold a clip by is its ID, which an edit does not renumber:
      // their picks, their focus and their held echo stay on the clip they were
      // made on (see entryById).  Out to the host as the entry it is now.
      return Object.assign(host, {
        items:   id => this.lanes[this.atId(id)]?.[key] ?? [],
        laneOf:  id => this.laneOf(this.atId(id)),
        mapOf:   id => UI.mapOf(this.laneOf(this.atId(id)),
          this.lanes[this.atId(id)]),
        commit:  (edits, desc) => this.$emit('change', this.live(edits).map(e =>
          ({lane: this.atId(e.i), key, items: e.now, prev: e.was})), desc),
        preview: edits => this.$emit('preview', this.live(edits).map(e =>
          ({lane: this.atId(e.i), key, items: e.now}))),
        redraw:  () => this.redraw(),
        pasteAt: () => 0,
        message: text => this.$root.message(text),
      })
    },


    // What a press on clip `on` would take hold of inside it -- a point, a
    // note, an event -- where the Pointer is the tool and it and its lane are
    // switched on and not folded away
    itemHit(on, x, y) {
      const ed = this.editOf(on)
      if (!ed || this.tool != 'point' || this.lanes[on].off || this.rowOff(y) ||
        this.flatAt(y)) return null

      return ed.hit(this.idOf(on), x, y)
    },


    // Every clip's selection, taken out: one step a kind
    deleteItems() {for (const ed of this.edits.values()) ed.deleteSelected()},


    // The gestures that have a drag under way, if any do
    dragging() {return [...this.edits.values()].find(ed => ed.drag) ?? null},


    // Whatever the pointer had lit in a clip, let go of
    unlight() {
      let lit = false
      for (const ed of this.edits.values()) lit = ed.hover(-1) || lit
      if (lit) this.redraw()
    },


    // The clip a point is actually ON, or -1.  `entryAt` falls back to the
    // row's first entry so a press always names something to edit; this is the
    // question with no fallback -- is there a clip here at all.
    // The LAST that covers it, in the order they are drawn: what is seen on
    // top is what a press takes
    clipUnder(x, y) {
      let out = -1

      for (const i of this.onTop(this.inRow(this.laneAt(y)))) {
        const e = this.lanes[i]?.span && this.entryOf(i)
        if (e && e.rect.x <= x && x <= e.rect.x + e.rect.w) out = i
      }

      return out
    },


    // Entries in the order they are drawn, the last on top: as the lane plays
    // them -- the later start over the earlier (see engine/clips.layered) --
    // but a selected clip over every other, and what is being dragged over
    // that (Joseph, 2026-10-01)
    onTop(list) {
      const held = this.heldClips()
      const rank = i => held.has(i) ? 2 : this.clipPicked(i) ? 1 : 0

      return list.map(i => [rank(i), i]).sort((a, b) => a[0] - b[0])
        .map(([, i]) => i)
    },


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
      // of the lane saying nothing (Joseph, 2026-09-29)
      return out.filter(g => 1e-6 < g.v)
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
    // ui/kinds/Lane.js).  Once per lane per draw and once per gesture, rather
    // than derived per call: that is what captures the rect and the window, and
    // it means the pointer code cannot observe a half-changed view -- everything
    // one handler does is against one snapshot.
    laneOf(i) {
      const s   = this.lanes[i] ?? {}
      const e   = this.entryOf(i) ?? {rect: this.plotOf(i), axis: s.axis}
      const ed  = this.editOf(i)

      // Repeating is a fact about the axis, not a flag the host sets: a drag
      // that takes a clip past its curve's length starts repeating THEN, and
      // waiting for the commit drew the shape shrinking into the clip instead
      // (Joseph, 2026-09-19).
      // ...or because the drag has taken it across one: a clip repeats the
      // moment its slice CROSSES a boundary, which a clip started part-way into
      // its curve does before it is a whole curve long
      // A loop makes the period the loop's width, so "crosses a boundary" is
      // asked in those units (see Lane.period)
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
        // the kind (see ClipKind.view)
        //
        // Points only where points are what it holds: every clip carries a
        // flat line for the gap after it (see ui/kinds/index.clipSpec), and its
        // two endpoints, drawn nowhere, took the presses meant for a pattern's
        // notes.
        points: [], notes: s.notes, from: s.from, peaks: s.peaks,
        audio: s.audio, beats: s.beats,
        // ...and what the gestures have on it: the drag's working list, what
        // is selected, lit or focused (see ClipUI.drawn)
        ...(ed ? uiOf(s.kind).drawn(ed, this.idOf(i)) : {}),
        repeat: rep, loop, snap: this.snap,
        free: this.free, snapTo: s.snapTo, gridDiv: this.gridDiv,
        gridBase: this.gridBase, inset: !!this.rowH && uiOf(s.kind).inset})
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


    // The window, which is every lane's whole axis: the stack scrolls and zooms
    // by what the host hands each lane as its `axis`, not by a window of its own
    view() {return FULL},


    // Which scrollbars there are: the host's (see `scroll`)
    bars() {
      return this.scroll ? {h: !!this.scroll.h, v: !!this.scroll.v} : NO_BARS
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


    // --- the item gestures (see itemHost) ---------------------------------------
    // The rows the item gestures have drawn on -- what they are touching, what
    // is selected, lit or focused -- and the ones they drew on last time, which
    // have to lose whatever this time's no longer has.  A drag in a twenty-lane
    // stack rebuilds the rows it is in, not the stack.
    redraw() {
      const now = new Set
      let n = 0

      for (const c of this.edits.values()) {
        const d = c.drag
        for (const id of [...c.picked.keys(), ...d?.works?.keys() ?? [], d?.i,
          c.hot?.i, c.focus?.i]) if (0 <= this.atId(id)) now.add(this.atId(id))
        n += c.count()
      }

      this.nPicked = n
      this.wantDraw([...now, ...this.lit])
      this.lit = now
    },


    // Drop what was committed once the host has echoed it back -- and ONLY
    // then.  A pan rebuilds the lane specs too (every lane's `axis` moves), and
    // clearing on that would flash the canvas back to the pre-edit shape for as
    // long as the round trip takes.
    //
    // Told apart by the IDENTITY of each clip's content -- its points, its
    // notes, whatever its kind keeps them under: an edit replaces it, never
    // mutates one in place, so a changed reference is exactly "an edit arrived"
    // and a moved window leaves every reference alone.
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
      const now = new Map(this.lanes.map(l =>
        [l.id, l[KINDS[l.kind ?? 'curve']?.key]]))
      const ax  = this.lanes.map(l => l.axis)
      const was = this.seen, wax = this.seenAx
      const rows = new Set

      this.seen   = now
      this.seenAx = ax

      // Exactly the clips whose content was replaced, by id: a clip added,
      // moved or cut renumbers the entries after it and touches nothing held on
      // any other clip.  A clip that is gone holds nothing that matters.
      if (was) for (const [id, v] of now)
        if (v !== was.get(id)) {
          const i = this.atId(id)
          rows.add(i)
          this.editOf(i)?.echo.drop(id)
        }

      for (const c of this.edits.values()) c.prune()

      // ...and separately: a window that moved took every lane's axis with it,
      // so every row is stale whatever arrived
      const moved = !wax || wax.length != ax.length ||
        !ax.every((a, i) => sameAxis(a, wax[i]))

      return moved ? null : rows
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

      // The right button is the menu's, or removes what is under it (see
      // onContext)
      if (isRemove(e)) return

      // Held for the whole gesture: the snap is bypassed by the key that was
      // down when it STARTED, so letting go of Alt mid-drag does not suddenly
      // snap what is being placed (see Lane.snapT)
      this.free = freeform(e)
      const x = this.ex(e), y = this.ey(e)

      // The label column is the host's: which lane or band, and which part
      const part = this.gutterAt(x, y)
      if (part)
        return this.$emit('gutter', {part, row: this.laneAt(y), event: e})

      if (this.rowOff(y) || this.inBand(y)) return   // switched off: inert

      // A clip waiting to be put down takes the press, and that is all the
      // press does: nothing is selected, nothing is drawn, nothing is dragged
      // Drawn on where they went down until the clips come back: the ghost
      // goes on the click and what was under it showed for a frame or more
      // (Joseph, 2026-10-01).
      if (this.ghost && isPrimary(e)) {
        e.preventDefault()
        const at = this.ghostAtOf(x, y, e)
        this.pendGhost = {list: this.ghost, at, seen: this.lanes}
        return this.$emit('drop', at)
      }

      if (!isPrimary(e)) return

      // A scrollbar, which is over the plot and so is tested before anything in
      // it (see bars)
      const sb = this.hitBar(x, y)
      if (sb) {
        this.drag = {mode: 'scroll', axis: sb.axis, x0: x, y0: y}
        // A press off the thumb jumps to it, so the bar works as a bar and not
        // only as a handle
        if (!sb.onThumb) this.scrollTo(sb.axis, sb.at, 0.5)
        return this.capture(e)
      }

      let li  = this.entryAt(x, y)

      // A clip's own chrome, before anything about the shape inside it: the
      // name strip moves it and the vertical edges trim it (see clipHit).
      // Selecting it is the `pick` above, which has already happened.
      const on   = this.clipUnder(x, y)
      const grip = this.gripAt(on, x, y)

      // A tool changes what the left button MEANS on the material, and nothing
      // else -- middle still pans, right still removes, Alt still ignores the
      // snap (see docs/Mouse_Input.md, Tools).  On a Lanes with no clip yet
      // too: this asked whether any clip existed, a relic of the curve views
      // this stack once drew, and a new Lanes could not be drawn on (Joseph,
      // 2026-10-06).
      if (this.tool != 'point') {
        // Time works on the LENGTHS: an edge sizes the clip, and the dashed
        // repeat boundary is where the curve's own length is set -- the one
        // control the toolbar used to carry (Joseph, 2026-09-19).
        // Time slides the clip's PHASE: the curve moves WITHIN the clip, and
        // the clip itself does not move at all -- not its place on the lane,
        // not either of its edges (Joseph, 2026-09-19).  Which is the one thing
        // no other gesture does, and the reason the tool exists.
        if (this.tool == 'time' && 0 <= on) {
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
            from: this.snapClipAt(x, e), to: this.snapClipAt(x, e)}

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
        if (extend(e)) this.selectClips(new Set([...this.selEntries(), li]))

        // Already in the selection: leave it be, so a drag moves the whole
        // group.  A plain press on anything else replaces the selection.
        else if (!copy && !this.clipPicked(li)) this.selectClips(new Set([li]))

        const s = this.lanes[li].span
        const a = this.lanes[li].axis ?? {start: 0, end: 1}

        // A move carries every selected clip; a TRIM is the one under the
        // pointer alone -- two clips of different lengths cannot share one
        // edge, so there is nothing sensible for the others to do.
        const grp = grip == 'move' || copy ? new Set(this.selEntries()) : new Set
        grp.add(li)

        this.drag = {mode: 'clip', clip: li, copy,
          side: copy ? null : grip == 'move' ? null
            : grip == 'bars' ? this.barsMode(e) : grip,
          x0: x, y0: y, at: this.atOf(x), span: {...s}, axis: {...a},
          span0: {...s}, axis0: {...a}, row: this.rowIdx(li), row0: this.rowIdx(li),
          group: grp, dn: 0, drow: 0,
          cpw: (a.end - a.start) / Math.max(1e-9, s.end - s.start)}

        return this.capture(e)
      }

      // A lane folded to its clips' headers has no body to work on: past them,
      // a press bands
      if (this.flatAt(y)) return this.bandFrom(e, x, y)

      // What is IN a clip is edited where it is, with its own editor's
      // gestures: a point, a note or an event moves the selection -- across
      // every clip of its kind the selection is in -- Ctrl copies it, Shift adds
      // to it, an end resizes a note, a handle or a bend dot shapes a curve
      // (see ClipUI.Edit).  Only on the clip actually under the pointer:
      // `entryAt` falls back to the row's first, which is somewhere else
      // entirely.  Pressing one kind lets go of what another had picked.
      // Ctrl toggles the item and leaves the clips picked as they were: what
      // is in a clip and the clip are picked apart, and a Ctrl-click on a note
      // dropped every clip picked (Joseph, 2026-10-01).
      const hit = this.itemHit(on, x, y)

      if (hit) {
        const ed = this.editOf(on)
        for (const c of this.edits.values()) if (c != ed) c.clearPicks()
        if (!ctrlKey(e) && this.selEntries().length) this.selectClips(new Set)
        this.capture(e)
        return ed.press(e, x, y, this.idOf(on), hit)
      }

      // Empty space BANDS -- the clips it covers, as one on the grid takes
      // components -- and a DOUBLE-click is what creates: what the clip holds
      // inside one, a clip on an empty lane (see onDblClick,
      // docs/Mouse_Input.md).  Shift adds to what is picked, where a plain band
      // replaces it, and so does Ctrl -- whose click toggles the clip it is on,
      // as one on its header does (see onUp).
      if (!extend(e) && !ctrlKey(e)) {
        for (const c of this.edits.values()) c.clearPicks()
        if (this.selEntries().length) this.selectClips(new Set)
      }

      this.bandFrom(e, x, y, on)
    },


    bandFrom(e, x, y, on = -1) {
      const keep = extend(e) || ctrlKey(e)
      this.drag = {mode: 'band', x0: x, y0: y, x1: x, y1: y,
        clips: new Set(keep ? this.selEntries() : []),
        toggle: ctrlKey(e) && this.lanes[on]?.span ? on : -1}
      this.capture(e)
    },


    // Whether the row at `y` has no plot to work on: folded, or a band
    flatAt(y) {return !this.rows().plot(this.laneAt(y)).h},


    // The last row anything is drawn for: its label closes the column (see
    // lanePaint.paintLabel) -- or, where its lanes are folded away, its band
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
    // (see ui/lanes/lanePaint.paintStrips)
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
      // A gesture's entry key is the clip's ID, not where it is (see idOf)
      const c  = this.dragging()
      const li = c ? this.atId(c.drag.i) : d?.lane ?? this.entryAt(x, y)

      // Where the pointer is on the song, and the value there -- not from the
      // label column, which is on no lane's axis: it read as bar 1 over the
      // labels, and put the cursor at the start of the lanes
      if (!d && !c && this.gutter && x < this.margins.l)
        this.$emit('hover', null, null, null)
      else this.$emit('hover', this.snapClipAt(x, e),
        this.laneOf(li).vOf(y), li)

      // Something in a clip, under way: its alone
      if (c) return c.move(e, x, y)

      // No drag: only the readout moved, which is an overlay -- this used to
      // rebuild every row on screen on every pointer move.  A dot the pointer
      // has arrived on or left is part of the picture and does need one, but
      // only on the frame it changes (see CurveEdit.hover).
      if (!d) {
        this.helpTo(this.gutterAt(x, y))
        if (this.hoverGutter(x, y, e)) return

        if (this.ghost) {
          this.ghostAt = this.ghostAtOf(x, y, e)
          return this.wantPaint()
        }

        // Where Cut would land, which has to be visible BEFORE the click: a cut
        // you cannot aim is a cut you undo (Joseph, 2026-09-19)
        const cut = this.tool == 'cut' && 0 <= this.clipUnder(x, y)

        this.cutAt = cut ? {row: this.laneAt(y), at: this.snapClip(this.atOf(x))}
          : null

        this.cursorFor(li, x, y)

        // What a press would take, lit -- nothing under a tool that acts on
        // the CLIP, which is every one but Pointer: a point lighting up under
        // them offers something pressing would not do (Joseph, 2026-09-19)
        const on  = this.clipUnder(x, y)
        const hit = this.itemHit(on, x, y)
        let lit   = false
        for (const ed of this.edits.values())
          lit = ed.hover(hit && ed == this.editOf(on) ? this.idOf(on) : -1, x, y)
            || lit
        if (lit) this.redraw()

        return this.wantPaint()
      }

      if (d.mode == 'range') {
        d.to = this.snapClip(this.atOf(x))
        return this.wantPaint()
      }

      if (d.mode == 'clip') return this.clipTo(d, x, y)

      if (d.mode == 'band') return this.bandTo(d, x, y)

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

      // Over CLIPS: a band in the stack picks the blocks it covers, as one on
      // the grid picks components -- the points inside a block are for the
      // clip editor's band (Joseph, 2026-09-21)
      this.bandClips(d, lo, hi, to, bo)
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

      const want = this.cursorAtOf(li, x, y)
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
    // lane, so the two headers cannot come apart (see lanePaint.paintClip).
    //
    // `spec` is what it HOLDS, for one on the pointer: an empty box says a clip
    // is coming but not WHICH, and picking the right file out of a library is
    // the whole reason to carry one.  Drawn as every clip outside the editor is
    // -- what it holds and nothing that can be grabbed, one copy, no repeats
    // (see ui/kinds/index.drawClip).  A clip being dragged has none: it was drawn
    // from a ghost that is not there, as a flat line along its bottom.
    paintGhost(ctx, r, name, spec = null) {
      ctx.save()
      ctx.fillStyle = T.ghost
      ctx.fillRect(r.x, r.y, r.w, r.h)

      if (spec && 2 < r.w)
        this._gys = drawClip(ctx, spec,
          {x: r.x, y: r.y + r.top + 2, w: r.w, h: r.h - r.top - 4},
          {hue: this.hue, buf: this._gys})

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
      const on = this.clipUnder(x, y)
      const t  = this.tool

      // A lane or a clip switched off offers nothing, so the pointer says so,
      // and nor does a band
      if (this.rowOff(y) || this.lanes[on]?.off || this.inBand(y)) return ''

      // A tool's own glyph, so what the pointer shows is what the toolbar says
      // (see ui/toolCursor.js).  Draw is armed everywhere -- it draws OVER a
      // clip as readily as beside one -- and the rest only where they have
      // something to act on.
      if (t == 'draw')  return CURSORS.draw
      if (t == 'erase') return 0 <= on ? CURSORS.erase : ''
      if (t == 'cut')   return 0 <= on ? CURSORS.cut : ''
      if (t == 'time')  return 0 <= on ? CURSORS.time : ''
      if (on < 0) return ''

      const grip = this.gripAt(on, x, y)

      if (grip == 'l' || grip == 'r') return 'ew-resize'
      if (grip == 'move') return 'grab'

      // An end of a note or an event resizes it; the rest of it, and a curve's
      // shape, keep the plain arrow (Joseph, 2026-09-29) -- ON an edge too,
      // where an item has won the press from the trim (see gripAt), and the
      // arrow in place of the resize one is what says so
      return this.itemHit(on, x, y)?.edge ? 'ew-resize' : ''
    },


    // Whether what the clip HOLDS is under the pointer: a note, an event, a
    // point or one of the selected point's handles -- not a curve's bend dot,
    // which is between them.  Asked by the press and by the cursor, so the two
    // cannot come to different answers about what a press would do.
    onPoint(on, x, y) {
      const hit = this.itemHit(on, x, y)
      return !!hit && hit.part != 'bend'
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
    // ...and to a note or an event, for the same reason: one at either end of
    // a clip could not be taken hold of at all.
    //
    // One answer for the press and the cursor both, so the pointer cannot
    // promise a trim that the press will not perform.
    gripAt(on, x, y) {
      const grip = 0 <= on ? this.clipHit(on, x, y) : null
      if (!grip || grip == 'move') return grip

      return this.onPoint(on, x, y) ? null : grip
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
        cpw: (a.end - a.start) / Math.max(1e-9, s.end - s.start)}

      return this.capture(e)
    },


    // A clip moved or trimmed, live.  Snapped through the host, which is the
    // only place that knows what a clip snaps TO -- the grid and the edges of
    // every other clip, on every lane (see docs/Automation_Clips.md).
    //
    // Damage is both rows: the one it left and the one it is over, since a row
    // is rebuilt whole and the clip has to come off the first one.
    clipTo(d, x, y) {
      // A press that has barely moved is still a click: a bump while
      // Ctrl-clicking was a copy (Joseph, 2026-10-01)
      if (!d.moved && Math.abs(x - d.x0) + Math.abs(y - d.y0) <= TRAVEL) return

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


    // Whatever is held drawn until an edit echoes back -- clips put down from
    // the pointer, a placement, a copy -- where the edit changed nothing and
    // no echo is coming
    letGo() {
      this.pendGhost = this.pendClip = this.pendCopy = null
      this.wantDraw()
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


    // --- releasing -----------------------------------------------------------
    onUp() {
      if (this.inTL) return this.upTL()

      // Something in a clip: its gestures' to commit (see ClipUI.Edit)
      const c = this.dragging()
      if (c) {
        this.endDrag()
        return c.up()
      }

      const d = this.drag
      if (!d) return
      this.endDrag()

      // A Ctrl-click on a clip's body that never became a band: that clip in
      // or out of the pick as it was before the press, which a jitter of a
      // band may already have added it to
      if (d.mode == 'band' && 0 <= d.toggle &&
        Math.abs(d.x1 - d.x0) + Math.abs(d.y1 - d.y0) <= TRAVEL) {
        const next = new Set(d.clips)
        if (!next.delete(d.toggle)) next.add(d.toggle)
        return this.selectClips(next)
      }

      // A clip drawn out: where it started and how far it was dragged.  A
      // press that never travelled has no length of its own and the host
      // decides one.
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
        // committed SHAPE is (see ui/editor/echo.js).  A commit is a worker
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
      }
    },


    endDrag() {
      if (this.dragId != null)
        this.$refs.canvas.releasePointerCapture?.(this.dragId)
      this.dragId = null
      this.drag   = null
      // ...and a repaint for the band it may have been drawing
      this.wantPaint()
    },


    onLeave() {
      if (this.inTL) return
      this.helpPart = null
      this.hoverGutter(-1, -1)
      this.$emit('hover', null, null, null)
      this.unlight()                    // whatever was lit
      this.wantPaint()
    },


    // Esc: drop the drag and restore the host's audio to the committed shapes.
    // A band never touched a shape, so it only puts the group back.
    cancel() {
      // Something in a clip: back to where it was, heard that way too
      if (this.dragging()?.cancel()) return this.endDrag()

      const d = this.drag
      if (!d) return
      if (d.mode == 'band') this.selectClips(d.clips)

      this.endDrag()

      // Nothing was committed, so no prop is coming back to trigger the redraw
      // a finished gesture gets for free, and `endDrag` only repaints.  Without
      // this the abandoned drag stayed on screen until the pointer moved again
      // (Joseph, 2026-09-20).
      this.wantDraw()
    },


    // --- the other gestures --------------------------------------------------
    // The right button REMOVES a point, and that is all it does (Joseph,
    // 2026-09-02): on a handle it used to cycle the pair's mode, so the same
    // button meant two things a few pixels apart.  A press on a handle removes
    // the point it belongs to -- which is what was under the pointer before the
    // handles appeared.
    onContext(e) {
      e.preventDefault()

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

      // Nothing under it at all -- a lane with no clips yet -- is the lane's
      // menu.  Asked of the row: `entryAt` answers a row with nothing in it
      // with the first entry of the view, which is some other lane's.
      const on = this.clipUnder(x, y)

      // The right button REMOVES what is under it -- the point, the note, the
      // event, the selection with it where it is in one.  Anywhere ELSE on a
      // lane of clips it opens the clip's menu -- the two share the button and
      // cannot be in doubt about which is meant (see docs/Automation_Clips.md).
      if (this.onPoint(on, x, y)) {
        const c = this.editOf(on), id = this.idOf(on), {k} = this.itemHit(on, x, y)
        if (!c.pickedIn(id).has(k)) c.setPicks(id, new Set([k]))
        return c.deleteSelected()
      }

      this.$emit('menu', {entry: on, row: this.laneAt(y), at: this.atOf(x),
        event: e})
    },


    // Double-click: a clip opens, and the body of one edited in place is its
    // editor's -- a curve's bend dot straightens, and empty space writes a
    // point, a note or an event, which is where creation lives now that the
    // plain drag bands (see onDown, ClipUI.Edit).  Empty lane is where a CLIP
    // is made.
    onDblClick(e) {
      const x = this.ex(e), y = this.ey(e)
      if (this.inRuler(x, y)) return this.timeline().double(x, y, e)

      if (this.rowOff(y) || this.inBand(y)) return

      // A clip OPENS.  Anywhere on it for a kind that is not edited in place;
      // the body of one that is is where a double-click writes what it holds
      // -- so there it is the header, which is the one part that is not content
      // (Joseph, 2026-09-22).
      const ci = this.clipUnder(x, y)
      const ed = this.editOf(ci)

      if (0 <= ci) {
        const head = y <= this.headerOf(ci).y + this.headerOf(ci).h
        if (head || !ed || this.flatAt(y)) return this.$emit('openclip', ci)
      }

      // On a lane of clips, empty space is where a CLIP is made -- the same
      // gesture one level up, and unambiguous: inside a clip this writes a
      // point, outside every clip it writes a clip (see docs/Automation_Clips.md)
      if (ci < 0)
        return this.$emit('newclip', {row: this.laneAt(y), at: this.atOf(x)})

      ed.dbl(e, x, y, this.idOf(ci))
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

        if (this.nPicked) this.deleteItems()
        // A selected CLIP rather than something in one: the two are exclusive,
        // so Delete never has to guess which it means
        else if (this.selEntries().length)
          this.$emit('clip', {group: this.selEntries(), del: true})
      }
      // Only swallow Esc while dragging; otherwise let the host close its panel
      if (e.key == 'Escape' && (this.drag || this.dragging())) {
        this.cancel()
        e.stopPropagation()
      }
    },


    // --- the view: the host's ----------------------------------------------
    // Where a scrollbar and its thumb are, in canvas pixels.  Along the bottom
    // and the right of the plot, inside the box the host gave us: a view in a
    // panel has no room to spend on gutters that are empty most of the time.
    barRect(axis) {
      const a = this.area()

      return axis == 'h' ? {x: a.x, y: a.y + a.h, w: a.w, h: SB}
        : {x: a.x + a.w, y: a.y, w: SB, h: a.h}
    },


    // The host's scrollbars, over the room its view may scroll through (see
    // `scroll`, ui/editor/ScrollBars.js)
    scrollBars() {
      const bars = this.bars(), out = {}

      for (const axis of ['h', 'v'])
        if (bars[axis])
          out[axis] = new ScrollBar(axis, this.barRect(axis), ...this.scroll[axis])

      return out
    },


    // The thumb, as a fraction of the bar
    thumb(axis) {return this.scrollBars()[axis].thumb()},


    hitBar(x, y) {
      for (const [axis, bar] of Object.entries(this.scrollBars())) {
        const hit = bar.hit(x, y)
        if (hit) return {axis, ...hit}
      }

      return null
    },


    // Where a press on the bar asks the view to be, `grab` being where in the
    // thumb it was taken hold of (a half for a jump, the real offset for a
    // drag).  The host's view is the host's to move.
    scrollTo(axis, along, grab) {
      const start = this.scrollBars()[axis].startFor(along, grab)
      this.$emit('scroll', {axis, start})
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

      ctx.restore()

      // The band is an overlay too: it moves with the pointer, and rebuilding
      // the rows under it to draw a rectangle would be the same waste.  Over the
      // whole picture, not one row -- that is the gesture a canvas per lane
      // could not have -- but still inside it: the margins beyond hold the
      // labels and the ruler.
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

      // What Cut would cut on, and the range Draw is dragging out.  Both are
      // pointer-rate and neither is in the document, so both are overlay marks
      // and never touch the cached picture.
      const d0 = this.drag

      if (d0?.mode == 'range') {
        const row = this.rows().row(d0.row)
        const x0  = this.xAt(Math.min(d0.from, d0.to))
        const x1  = this.xAt(Math.max(d0.from, d0.to))

        ctx.save()
        ctx.fillStyle   = T.range
        ctx.strokeStyle = T.rangeEdge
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
      const p = this.pendGhost?.seen === this.lanes ? this.pendGhost : null
      const g = this.ghost ? this.ghostAt : p?.at

      if (g) {
        // `span` is in WINDOW units, as every position crossing this boundary
        // is: it was being handed over in bars and added to a window position,
        // which drew the ghost as wide as the number of bars happened to be
        // (Joseph, 2026-09-19).
        // One after another along the lane, or where `off` puts a pasted one
        // against the first: lanes down and window units along.
        let at = g.at

        for (const c of this.ghost ?? p.list) {
          const x   = c.off ? g.at + c.off.at : at
          const row = clamp(g.row + (c.off?.row ?? 0), 0, this.nRows() - 1)
          const r   = this.ghostRect(row, this.xAt(x),
            this.xAt(at = x + (c.span ?? 0)))

          this.paintGhost(ctx, r, c.name, {kind: c.kind, ...(c.view ?? {})})
          next.push(this.clip({x: r.x - 2, y: r.y - 2, w: r.w + 5, h: r.h + 5}))
        }
      }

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
        loop: r.loop, snap: r.snap, zoom: !!r.zoom})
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
      const tip    = this.tl.tip()

      this.hoverGutter(-1, -1)
      this.unlight()
      this.helpTo('ruler')
      if (cursor && c.style.cursor != cursor) c.style.cursor = cursor
      if (c.title != tip) c.title = tip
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


    // The picture, layer by layer (see ui/editor/chrome.js, ui/lanes/lanePaint.js).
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
          paintRowEdge(ctx, band)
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
        if (this.rowH) paintRowEdge(ctx, row)

        // The value grid runs over the row, so it is mapped by whatever entry
        // the row has -- every one of them shares the value axis
        const R = this.laneOf(on.length ? on[0] : 0)

        // The ground everything on the row is drawn over
        const ground = () => {
          if (lp) paintLoopTint(ctx, row, lp[0], lp[1])
          paintGrid(ctx, row,
            xs, ys.map(g => ({y: R.yOf(g.v), major: g.major})))
        }
        ground()

        // What a row puts out past its clips is the gaps' answer, not a hold:
        // a clip's axis runs past 1 as soon as it repeats, and a hold drew 45%
        // black behind every repeating clip (Joseph, 2026-09-21)
        paintGaps(ctx, R, row, this.gapsIn(ri, row))

        // A clip drawn over others covers them, all but their headers'
        // colors, laid back down under its own so a stack reads as one (see
        // lanePaint.paintClipHead).  In `onTop` order.
        const heads = []

        for (const li of this.onTop(on)) {
          if (!this.entryOf(li)) continue        // wholly off screen

          const spec = this.lanes[li]
          const L    = this.laneOf(li)
          const r    = L.rect
          const head = spec.span && this.headerOf(li)
          const over = head ? overOf(heads, head) : []

          if (over.length) {
            ctx.save()
            ctx.beginPath()
            ctx.rect(r.x, head.y, r.w + 1, r.y + r.h - head.y)
            ctx.clip()
            paintPlot(ctx, row)
            ground()
            for (const h of heads) paintClipHead(ctx, h.bar, h)
            ctx.restore()
          }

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
          // and what is clipped to what is this view's (see ui/kinds/).
          // A host with no clips at all -- a Curve, a transfer curve -- names no
          // kind and gets the curve painter, which is what it has always had.
          const paint = uiOf(spec.kind)

          // A row folded to its clips' headers has no body to draw
          this._ys = sampleBuf(r.w, this._ys)
          if (r.h) paint.body(ctx, {lane: L, rect: r, hue: this.hue,
            buf: this._ys, beats: spec.beats})

          // Once per REPETITION: a curve repeats per pixel inside `samples`,
          // but a point is drawn at its own t and so lands in the first one
          // only.  Translated rather than re-mapped, the axis being affine in
          // exactly that coordinate (see Lane.reps).
          // `reps` hands back OFFSETS on the axis, so the pixels to shift by
          // are what the axis says that offset is worth.  Multiplying by a
          // per-period width was right only while a period was 1 of them: with
          // a loop it is the loop's WIDTH, and every repetition after the first
          // landed a fraction of the way along (Joseph, 2026-09-20).
          const x0   = L.xOf(0)
          const reps = !r.h ? [] : L.repeat ? L.reps(paint.minRep) : [0]
          const arg  = {lane: L, rect: r, hue: this.hue,
            picked: this.editOf(li)?.pickedIn(this.idOf(li))}
          const each = part => {
            for (const k of reps) {
              ctx.save()
              if (k) ctx.translate(L.xOf(k) - x0, 0)
              paint[part](ctx, arg)
              ctx.restore()
            }
          }

          each('overlay')

          if (spec.span) {
            const picked = this.clipPicked(li), color = spec.color

            // Starting on a selected clip's end, its left edge is that one's
            // right, and left to it: drawn black over it, the selection lost
            // a side
            const butt = !picked && heads.some(h => h.on &&
              Math.abs(h.bar.x + h.bar.w - r.x) < 0.5)

            ctx.restore()
            paintClip(ctx, L, r, head, {name: spec.name, on: picked, color,
              over, sides: butt ? 'trb' : undefined})
            heads.push({bar: head, on: picked, color, over})
          }

          // The points OVER the frame, held to the clip across and not down: a
          // point on 0 sat on the frame's bottom line and lost half of itself
          // to it, with the row's room below unused (Joseph, 2026-10-04)
          if (spec.span) {
            ctx.save()
            ctx.beginPath()
            ctx.rect(r.x, row.y, r.w, row.h)
            ctx.clip()
          }
          each('handles')
          if (spec.span) ctx.restore()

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

      for (const bar of Object.values(this.scrollBars())) bar.paint(ctx)
    },
  },
}
</script>


<template lang="pug">
.lane-stack(ref="root", tabindex="0", @keydown="onKey")
  //- A bar of its own ONLY where there is no toolbar above to put its tools on
  //- (see ui/panelTools.js), so a host that has a bar gets ONE bar
  .ls-bar.panel-bar(v-if="!panelTools", ref="bar")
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
    @dragover="onMediaOver",
    @dragleave="onMediaLeave",
    @drop="onMediaDrop",
    @contextmenu="onContext")
</template>


<style lang="stylus">
.lane-stack
  display flex
  flex-direction column
  flex 1
  min-height 0
  outline none
  background var(--canvas-bg)

  // Only up where there is no toolbar above to publish to (see
  // ui/panelTools.js).  Its own layout; the buttons on it are the bar's (see
  // `.panel-bar`)
  .ls-bar
    gap 4px
    padding 4px
    border-bottom 1px solid var(--bar-edge)

  canvas
    flex 1
    min-height 0
    width 100%
    display block
</style>
