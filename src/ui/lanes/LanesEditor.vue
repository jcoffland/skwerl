<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import LaneStack    from './LaneStack.vue'
import {RIM, PAD, Rows} from './rows.js'
import {SB}           from '../editor/ScrollBars.js'
import {FOLD_W, ADD_H} from './lanePaint.js'
import {laneOff}    from '../../engine/laneGroups.js'
import T            from '../theme.js'
import mediaHolder  from '../mediaHolder.js'
import docEditor    from '../docEditor.js'
import editorKeys   from '../editorKeys.js'
import registry, {parse, stemName} from '../../engine/MediaRegistry.js'
import {saveMediaTo, saveWavTo} from '../../engine/mediaSave.js'
import {WAV, AUDIO} from '../../engine/mediaFormats.js'
import {sampOf, playLen, spbOf} from '../../engine/sampleDoc.js'
import {renderLoop}  from '../../engine/freeze.js'
import {relinkFields, bagPatch} from '../../engine/relink.js'
import Patch        from '../../engine/Patch.js'
import {curveInBars} from '../../engine/upgrade.js'
import {elValue, elDataPath} from '../../components/uiElement.js'
import {MIN_LEN, sortClips, endValues, valueAt, insert, moveTo, edgeTo, trimTo,
  fitClip,
  chopTo, clipEnd, roomAt, offOf, barsOf, lanesEnd, withIds, idClips}
  from '../../engine/clips.js'
import stateSub     from '../stateSub.js'
import {extractClips, parseClips, holdClip, heldClip}
  from '../../engine/Clipboard.js'
import {blankClip, clipFrom, kindList, kindOf, kindTag, KINDS}
  from '../../engine/kinds/index.js'
import {uiOf, uiForMedia, clipSpec}       from '../kinds/index.js'
import {bagKey, sentSamples} from '../../engine/MediaResolve.js'
import {MAX_LANES, freeSlot, VOICES, MAX_VOICES} from '../../audio/Lanes.js'
import {typing} from '../keys.js'
import {isPrimary} from '../pointer.js'
import {stripDest, stripLabel, fmtOf} from '../portDests.js'
import PopupMenu    from '../../components/PopupMenu.vue'
import helpStore, {helpAt} from '../../help/panel.js'
import EditorBar    from '../editor/EditorBar.vue'
import {makeTools}  from '../panelTools.js'
import {CLIP_MODES, CLIP_SEL} from './laneTools.js'
import Select       from '../../components/Select.vue'
import {wheelAct, wheelPx, isPan, ctrlKey, extend} from '../pointer.js'
import {PHOSPHOR}  from '../voiceColor.js'
import {MAX_BARS, beatsFor} from '../../engine/MusicalTime.js'
import {barBeats, barPulses, unitsPerBar, unitsPerBeat, snapPos, ticks, clamp,
  spanOf, posOf, fmtBar, fmtTime, secondsAt}
  from '../../engine/transport.js'
import {carry} from '../../engine/carry.js'
import * as carried from '../../engine/Carried.js'
import {writeTables} from '../../engine/blobTable.js'

// px between one lane's plot and the next -- and what a clip's HEADER is drawn
// in, so it is as tall as a header needs rather than as thin as a separator
// (see ui/lanes/lanePaint.paintClip, ui/lanes/LaneStack.headerOf)
const GAP   = 8
const RULER = 30      // the shared ruler's row, as the grid template has it
// The label column, in px: the canvas draws the labels in it (see `gutter`),
// and the ruler's corner above is as wide, so the plot and the ruler line up
const GUTTER = 84
// A lane folded to its clips' headers is its gap and this, which leaves its
// plot 0 tall (see Rows.plot); a group's band is BAND_H over its
// first lane, and its lanes' labels are indented by INDENT
const FOLD_H = PAD + RIM
const BAND_H = 16
const INDENT = 8
// How far a press on a label travels before it is a drag, in px
const DRAG_PX = 4

// ...and what each part of it explains, with the parts of a clip that have a
// section of their own.  Written out in full: the canvas draws them, so there
// is no element to hang a `v-help` on (see onViewHelp).
const PART_HELP = {fold: 'ui/LanesEditor:part.fold',
  gfold: 'ui/LanesEditor:part.group', group: 'ui/LanesEditor:part.group',
  add: 'ui/LanesEditor:part.add', foldAll: 'ui/LanesEditor:part.all',
  openAll: 'ui/LanesEditor:part.all',
  ruler: 'ui/LanesEditor:part.ruler',
  label: 'ui/LanesEditor:part.label'}

// The lane column's own margins: NONE.  The ruler above labels the shared axis
// and the readout below is the stack's, so a lane is only its plot -- and the
// canvas insets each row's plot from its own edges, and a curve holds its points
// clear of the top and bottom of its clip (see ui/lanes/rows.PAD, RIM).
//
// So the space at either end is the LANE's and not this column's: it is painted
// as lane, a band select starts in it, and a press in it names that lane.  As a
// margin it was canvas -- black, and dead to the pointer (Joseph, 2026-09-06).
const LANE  = {l: 0, r: 0, t: 0, b: 0}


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

// Not rounded: Fit's height is whatever fills the view, and every row is put
// on the pixel grid where it is drawn (see Rows.onGrid)
const clampH = h => Math.max(MIN_H, Math.min(MAX_H, h))

// The row gap -- which is where a clip's header is drawn -- at lane height `h`:
// GAP at the default and up, and in proportion below it.  A header is the gap
// and the plot's PAD, which does not shrink, so it shrinks less than the lane
// does (Joseph, 2026-09-29): 9px at MIN_H against 14px.  Unrounded, so the
// stack grows smoothly with the height and Fit can fill the view exactly.
const gapFor = h => Math.min(GAP, GAP * h / LANE_H)

// How long a lane's curve may be told it is.  The floor is a quarter of a bar
// rather than a bar: a lane can be as short as makes sense to draw on, and a
// length of 0 would be a curve with nowhere to happen.
const MIN_BARS = 0.25

// What the snap can land on: the bar, and the note divisions worth having on a
// lane.  Held by NAME rather than as a number of beats, so `bar` follows the
// signature while the divisions do not -- 1/4 is a quarter note in 7/8 as much
// as in 4/4 (see MusicalTime.DIV_BEATS).
const SNAPS = ['bar', '1/1', '1/2', '1/4', '1/4T', '1/8', '1/8D', '1/8T',
  '1/16', '1/16T', '1/32']

// Horizontal zoom: how hard a notch of the wheel pulls, and the narrowest window
// worth showing, in SECONDS -- a sample's single samples a pixel or two apart.
// It was a beat, which at 147 BPM was 23 samples a pixel and as close as a
// sample clip could be looked at (Joseph, 2026-09-30).  A notch doubles or
// halves what is on show, which is what it takes to get from a whole
// arrangement down to a bar without a dozen turns of the wheel.
const ZOOM     = 0.007
const MIN_SECS = 0.01

// ...and how far a notch pans: a fifth of what is on show, whatever the zoom.  A
// page at a time is too far to follow and a pixel at a time never gets anywhere.
const PAN = 0.2

// A wheel delta is only a number of pixels when the browser says so: Firefox
// reports lines (three to a notch) and a page for a page key, and taking either
// for pixels is what makes a zoom or a pan crawl.  A notch is ~100px where it is
// pixels at all, so that is what the other two are worth.
const NOTCH = 100


const CLIP_EVENTS = ['copy', 'cut', 'paste']

// Detached from Vue's proxies before it goes to the worker: a clip list read off
// reactive state and patched straight back carries them (see
// docs/Compound_Config.md, and the proxy guard on the graph)
const raw = o => JSON.parse(JSON.stringify(o))

// The op that makes `at` hold `v`, or takes it away for none
const setOp = (at, v) => v == undefined ? ['del', at] : ['set', at, v]


// The ops that turn a lane's clips `was` into `now`.  A clip `place` did not
// touch is the same object in both, so those anchor the two lists and only
// what lies between two of them is diffed: a clip trimmed is its new length,
// and one moved past its neighbours is taken out and put back in, not a
// rewrite of every clip it passed (see Patch.diff).  Last run first, so the
// indices before it still hold.
function clipOps(path, was, now) {
  if (!Array.isArray(was)) return raw(Patch.diff(path, was, now))

  // Where each kept clip is in both, in order, between the two ends
  const at = [[-1, -1]]
  for (const [i, c] of was.entries()) {
    const j = now.indexOf(c)
    if (at[at.length - 1][1] < j) at.push([i, j])
  }
  at.push([was.length, now.length])

  const n   = path.length
  const ops = []

  for (let k = at.length - 1; 0 < k; k--) {
    const [i0, j0] = at[k - 1], [i1, j1] = at[k]
    // `delta`, not `diff`: a run said whole would be a set of the run's slice,
    // which has no index to put it back at
    const run = Patch.delta(path, was.slice(i0 + 1, i1), now.slice(j0 + 1, j1))

    for (const [type, p, ...v] of run)
      ops.push([type, [...path, p[n] + i0 + 1, ...p.slice(n + 1)], ...v])
  }

  return raw(ops)
}


// Every Lane in one view, on one time axis.  That is the whole
// point of it: lanes are only worth anything against each other and against the
// arrangement, so they share a ruler, a cursor, the play head and the loop
// region -- all of them the transport's own (see engine/transport.js).
//
// The lanes are ONE LaneStack on one canvas, not one editor each: they are a
// single picture over a single axis, so a band select reaches across them, the
// selection spans them, and a Delete over four of them is one step to undo (see
// ui/lanes/LaneStack.vue).  Nothing here knows how a breakpoint curve is drawn or
// edited.
//
// What this does own is the TIMELINE.  Everything shared goes down in window
// units -- 0..1 across what is on screen -- because that is what the lanes
// share; each lane's curve is over a length of its own, in bars, and what it is
// told is the slice of ITSELF that window covers, so one shorter than the window
// draws its hold and one longer runs off the edge.
export default {
  name:       'LanesEditor',
  components: {LaneStack, EditorBar,
    PopupMenu, Select},
  // `docEditor` LAST: it owns the edit surface `mediaHolder` also brings in
  mixins:     [mediaHolder, editorKeys, docEditor, stateSub],
  mediaKind:  'curve',
  mediaType:  'Curve',

  // A view inside writes through this rather than around it (see ui/editHost.js)
  // -- and puts its tools on the bar above rather than growing one of its own,
  // which is the same arrangement every panel has (see ui/panelTools.js).  The
  // lane view publishes what only it can know: what is SELECTED (its eraser)
  // -- which this bar does not show, Delete being the eraser here (Joseph,
  // 2026-09-30).  Provided all the same, or the view grows a bar of its own.
  provide() {return {editHost: this, panelTools: this.toolBar}},

  emits: ['edit'],


  props: {
    compID: {type: String},
    comp:   {type: Object},
    lane:   {type: Number, default: 0},   // which one was clicked
  },


  // `zoomH` is the live lane height while zooming, before it is committed;
  // `win` the slice of the timeline on show, or null for the whole of it
  data() {
    // The lane selected is held as its SLOT, which is that lane for life (see
    // `sel`)
    // ...and the clip selected, and the clips picked, as their ids (see
    // `selClip`, `picked`)
    return {selSlot: null, selId: null, menuOn: false, menuAt: null,
      savingAll: false, ghost: null, putGhost: null, dragged: null, pickedIds: [],
      // Whether the browser was opened INTO a clip (the clip menu) or for the
      // lane at large (the toolbar).  The two offer different things.
      intoClip: false,
      // The lanes picked in the label column, by SLOT -- while `sel` is one of
      // them (see pickedSlots)
      lanePick: new Set,
      // A press on a lane's label or a group's band, and once it has travelled
      // the lanes in hand and where they would land (see onLaneDown) -- and
      // what a drop WROTE, until the component's own catches up with it
      laneDrag: null, pendOrder: null,
      // The clip a Bounce is asking where to write to, while the browser is up
      bouncing: null,
      // Where the timeline was left, restored on the way in (see setWin).  Held
      // here as well as on the component so a drag moves it without writing
      // through on every pointer event.
      hoverPos: null, hoverV: null, hoverLane: null,
      width: 600,
      zoomH: null, win: null, scrollTop: 0, viewH: 200,
      // Where the Lanes' own head is, in bars, or -1 where it is not playing
      // (see audio/Lanes.update) -- null until the engine running now says
      head: null}
  },


  watch: {
    // Another lane clicked on the face while this is open: that one is picked
    // (see panels/Lanes.lane)
    lane(row) {this.sel = row},

    // A stop tears the engine down, and what it last said is not where the
    // next play starts (see headPos)
    '$root.active'(on) {if (!on) this.head = null},

    // The component's order MOVED, so a dropped one is no longer pending.  On
    // any move and not on arriving at what was written: an undo straight
    // after is a move back to where it started, and a hold retired only by a
    // match would have come back to life for it (see `order`).
    layoutKey() {this.pendOrder = null},
    // The height a zoom stored has come back, so the live one can go.  Not
    // before: dropped on the write, the lanes flashed back to the old height
    // until the echo arrived (see zoom).
    storedH() {if (!this._zoomT) this.zoomH = null},
    // The stack got shorter -- a Fit, a fold, a lane gone -- so the scroll is
    // held to it.  Left where it was, a Fit from tall lanes scrolled down had
    // every row above the view until the wheel moved (Joseph, 2026-10-01).
    stackH() {this.scrollTo(this.scrollTop)},
  },


  created() {
    this.sel   = this.lane
    this.wrote = new Map      // clip writes the config has not echoed back yet
    this.pan = null; this.panID = null     // the middle-drag pan
    this.carried = null        // a library drag's clips, loading (see onDragging)
  },


  mounted() {
    // The canvas: less the labels, a lane's pad either end and the scrollbar
    // down the right, it spans exactly what a lane does, so it is what says how
    // wide the plot is -- for the tick spacing, and for turning a pointer or a
    // wheel into a position on the timeline.  And how tall the rows on show
    // are, less the ruler and the bar along the bottom.  It is the VIEWPORT:
    // the rows scroll under it rather than it being as tall as all of them,
    // since a stack a hundred rows deep is past the largest canvas a browser
    // will give (see ui/lanes/LaneStack.vue).
    this.ro = new ResizeObserver(([e]) => {
      this.width = Math.max(0, e.contentRect.width - GUTTER - 2 * RIM - SB)
      this.viewH = Math.max(0, e.contentRect.height - RULER - SB)
      this.scrollTo(this.scrollTop)
    })
    this.ro.observe(this.$refs.box)

    // Back where it was left, both ways: the slice of the timeline and how far
    // down the lanes were scrolled (see keepView).  The window is clamped by
    // `view` rather than here, so a song that shrank since does not strand it
    // outside the timeline; the scroll is clamped by the element itself.
    const w = this.comp.data?.win
    if (w && w.start < w.end) this.win = {start: w.start, end: w.end}

    this.scrollTop = Math.max(0, +this.comp.data?.scrollTop || 0)

    // Held to the stack once the canvas has a size (see the observer above):
    // clamped against a box with nothing in it yet it would be zero

    // Copy/cut/paste ride the clipboard's own events, which only arrive on the
    // document -- the guard is whether the keyboard is in THIS editor, so the
    // grid's copy and this one cannot both answer (see onClipboard)
    for (const t of CLIP_EVENTS) document.addEventListener(t, this.onClipboard)
  },


  // FLUSHED, not cancelled: leaving is the commonest way a pan ends, and
  // opening a clip is exactly what unmounts this (see keepView).  Here rather
  // than in `unmounted`, where the component is already down and an edit has
  // nowhere to go.
  beforeUnmount() {
    if (this._winT) this.saveView()
  },


  unmounted() {
    for (const t of CLIP_EVENTS) document.removeEventListener(t, this.onClipboard)
    clearTimeout(this._winT)
    this.ro?.disconnect()
    clearTimeout(this._zoomT)
    window.removeEventListener('keydown', this.onLaneKey, true)
  },


  computed: {
    // The lane selected, as the ROW it is on now.  Kept as its slot: kept as a
    // row, a reorder, a group made or an undo left it on whatever lane landed in
    // that row -- and the picks, which trust it only while it is among them,
    // fell back to that one lane: the menu counted the wrong lanes and Delete
    // took them (Joseph, 2026-10-01).  A row in an order not yet echoed back --
    // a drop, a copy -- cannot name its lane, so those set the slot.
    sel: {
      get()    {return Math.max(0, this.order.indexOf(this.selSlot))},
      set(row) {this.selSlot = this.slotAt(row)},
    },

    // ...and the clip selected on it, as its place in the lane's list now.  Kept
    // as its id, for the same reason (see engine/clips.withIds).  A clip just
    // made is selected by the id `editClips` gave it.
    selClip: {
      get() {
        const list = this.laneClips[this.sel] ?? []
        return Math.max(0, list.findIndex((c, k) =>
          this.clipId(this.sel, k) == this.selId))
      },
      set(k) {this.selId = this.clipId(this.sel, k)},
    },

    // The clips picked, as the entries they are now
    picked() {
      return this.pickedIds.map(id => this.entryAt(id)).filter(i => 0 <= i)
    },

    // Cached, so it is one registry and not one per read; a COMPUTED because
    // `provide` reads it and that runs before `created`
    toolBar() {return makeTools()},

    // What the head is published on: the lanes' own state, not a face element
    // (see ui/stateSub.js, onMessage)
    subIndexes() {return [this.comp.state?.curve?._index]},


    // ...with the labels down the left, and the timeline across the top: on
    // the lanes' canvas, pinned while they scroll under it (see ui/lanes/LaneStack,
    // `ruler`)
    margins() {return {...LANE, l: GUTTER, t: RULER}},

    // How tall each row is, and all of them together (see sizesAt)
    rowSizes() {return this.sizesAt(this.laneH)},
    stackH()   {return this.stackAt(this.laneH)},
    // The timeline across the top of the canvas, and what its readout says of
    // the cursor (see ui/editor/timeline.js)
    rulerOf() {
      return {view: this.view, loop: this.loop,
        snap: this.snap ? this.snapUnits : 0, zoom: true}
    },
    rulerRead() {
      return this.hoverPos == null ? null
        : {at: this.hoverPos, label: this.hoverLabel}
    },

    // What a library drag may drop onto a lane: whatever a clip can be made of,
    // which each kind of clip names (see ClipKind.takes)
    dropKinds() {return [...new Set(Object.values(KINDS).flatMap(k => k.takes))]},

    hue()     {return PHOSPHOR.cyan},
    minBars() {return MIN_BARS},
    maxBars() {return MAX_BARS},

    // The clips on the pointer -- the one Open put there, or what a library drag
    // carries -- with what their painter draws.  A computed, so the picture
    // follows whatever it is drawn from as that arrives -- the library's
    // picture of a sample is fetched on first sight (see SampleUI.clipArt).
    //
    // `view` BESIDE the payload and not folded into it: a sample's peaks are
    // megabytes of file, and `onDrop` writes the payload into the clip -- so a
    // peak array folded in goes into the project and the undo stack with it.
    //
    // `span` in WINDOW units, which is what the view places things in -- a
    // length in bars handed over drew a ghost as wide as the bar count.  The
    // clip's LEN, which is how much lane it covers: `bars` is a content length,
    // and a kind that derives its own does not carry one.  `off` likewise, for
    // pasted clips held where they were against the first (see pasteClips).
    ghostShown() {
      const list = this.dragged ?? this.ghost
      if (!list) return null

      const song = {beats: this.barBeats, bpm: this.$root.bpm,
        rate: this.$root.engine?.ctx?.sampleRate ?? 48000}
      const w    = this.per / spanOf(this.view)

      return list.map(g => ({...g, span: g.len * w,
        off: g.off && {row: g.off.row, at: g.off.at * w},
        view: uiOf(g.kind).view(g, song)}))
    },


    // What the browser OFFERS.  Every kind a clip can be when it is opened from
    // the toolbar -- a lane takes all of them -- and the selected clip's kind
    // alone when it is opened INTO one, since that clip already holds a kind
    // and a file of another is not something it can become (Joseph,
    // 2026-09-20).
    //
    // A SAVE of one clip opens on that clip's kind too: opened on the whole of
    // `lanes`, the form it offered was whatever folder it landed on -- audio
    // encodings in a sample folder, a curve in a curve one.  A Bounce writes a
    // WAV, so it opens on samples.
    mediaPlace() {
      if (this.bouncing) return 'sample'
      if (!this.intoClip && (this.browsing != 'save' || this.savingAll))
        return 'lanes'

      return kindOf(this.clip(this.sel, this.selClip) ?? {}).media ?? 'curve'
    },

    // A sample clip is saved as its DOCUMENT, which is then the only form on
    // offer (see engine/mediaFormats.saveFormats)
    mediaDoc() {
      return this.browsing == 'save' && !this.bouncing && !this.savingAll &&
        AUDIO.has(this.mediaPlace)
    },

    // ...and a Bounce as a WAV and nothing else
    mediaFormats() {return this.bouncing ? [WAV] : null},


    // What a save is called before anything is typed: the CLIP's name where a
    // clip is being written, and the component's where the stack is
    mediaName() {
      if (this.savingAll) return this.comp.name || 'Lanes'
      if (this.bouncing) {
        const {lane, at} = this.bouncing
        return `${this.clip(lane, at)?.name || 'sample'} bounce`
      }

      return this.clip(this.sel, this.selClip)?.name ||
        this.comp.name || 'Lanes'
    },


    // The bag mediaHolder browses and saves: the selected CLIP's, addressed
    // exactly as the face element addresses one -- the lane in `data`, the clip
    // in `index` (see uiElement.elPath, audio/Lanes.LANE_UI).
    ui()   {return this.clipUI(this.sel, this.selClip)},
    port() {return undefined},         // a class component ignores it


    // What a visit here is called in the history (see ui/docEditor.js).  Its
    // scope is the whole component: the lanes, their order and their names.
    docDesc() {return 'edit lanes'},


    name() {return this.comp.name || 'Lanes'},
    // The lanes on show, as ROWS.  A row is a position and a lane is a SLOT, and
    // `order` is the one place the mapping lives -- so reordering lanes permutes
    // that array and nothing else moves (see audio/Lanes.js, docs/Lanes.md).
    order() {
      const at = this.savedOrder
      const d  = this.laneDrag

      // ...with the lanes in hand where they WOULD land, while they are being
      // dragged: the labels, the names and the clips all read rows through
      // here, so the whole stack shows the move before it is made, and Esc
      // puts it back by forgetting it (Joseph, 2026-09-23).  Nothing is
      // written until the drop (see onLaneUp).
      //
      // A lane being COPIED is shown as the copy it would make: its slot a
      // second time, where it would go, so the stack shows it -- contents and
      // all -- and makes room for it.  Rows here are the preview's, and nothing
      // reads a slot through one to write: nothing is written until the drop.
      if (d?.gap != null) {
        const out = this.restOf(d)
        out.splice(d.gap, 0, ...d.slots)

        return out
      }

      // ...and after the drop, what it wrote, until the component says so
      // itself.  The edit goes by way of the worker, so for a frame or more
      // the component still holds the OLD order -- and the stack flashed back
      // to where it was before jumping to where it was dropped (Joseph,
      // 2026-09-23; the same echo as every other snap-back, see
      // SampleEditor.pendDoc).  Only while it holds what it held when the drop
      // was made: once it has moved, it is the answer.
      const p = this.pendOrder

      return p && this.layoutKey == p.was ? p.order : at
    },

    // What a drop can change, as one value: the order, and each lane's group
    layoutKey() {
      const lanes = this.comp.data?.lanes
      return this.savedOrder.map(s => `${s}:${lanes[s].group ?? ''}`).join()
    },

    // The groups there are, by id (see engine/laneGroups.js)
    groups() {return this.comp.data?.groups ?? {}},

    // Each row's group, or undefined -- the one the lanes in hand would land
    // in while they are dragged, and what a drop wrote until it comes back
    rowGroups() {
      const d     = this.laneDrag
      const p     = this.pendOrder
      const lanes = this.comp.data?.lanes ?? []
      const real  = g => this.groups[g] ? g : undefined

      if (d?.gap != null)
        return this.order.map((s, i) =>
          real(this.inHand(d, i) ? d.into : lanes[s]?.group))

      if (p && this.layoutKey == p.was) return p.groups

      return this.order.map(s => real(lanes[s]?.group))
    },

    // The group whose band the menu was opened on, or undefined
    menuGroup() {
      const at = this.menuAt
      return at?.part == 'group' || at?.part == 'gfold'
        ? this.rowGroups[at.row] : undefined
    },

    // The entry the menu was opened on, as it is now (see onMenu), or -1
    menuEntry() {
      const at = this.menuAt
      return at?.id == undefined ? at?.entry ?? -1 : this.entryAt(at.id)
    },

    menuTitle() {
      if (this.menuGroup != undefined) return 'Group'
      return 0 <= this.menuEntry ? 'Clip' : 'Lane'
    },

    // The lanes picked, by slot: `sel`'s alone where it is not among them --
    // a lane selected some other way, by a clip on it or by an undo
    pickedSlots() {
      const s = this.slotAt(this.sel)
      return this.lanePick.has(s) ? this.lanePick : new Set([s])
    },

    // ...and the order as it IS, which is what a reorder is committed against
    savedOrder() {
      const d  = this.comp.data
      const at = Array.isArray(d?.order) ? d.order : []

      return at.filter(s => Number.isInteger(s) && d?.lanes?.[s])
    },

    lanes() {return Math.max(1, this.order.length)},

    // Whether there is room for another pair.  A COMPUTED: read as a value in
    // the template, a method would be a function and so always truthy.
    canAddLanes() {return this.lanes < MAX_LANES},

    // Local, so the watcher above has something to watch: a watcher named for a
    // `$root` property is watching a name this component does not have
    songBars() {return this.$root.songBars},
    // How long a bar is, in beats -- the signature's, not four
    barBeats() {return barBeats(this.$root.timeSig)},

    snap()     {return this.comp.data?.snap ?? true},

    // Which kind the Draw tool makes.  An editor pref, kept on the component so
    // it survives closing the panel, as `snap` and `laneH` are.
    newKind() {return this.comp.data?.newKind ?? 'curve'},
    kinds()   {return kindList()},
    snapDiv()  {return this.comp.data?.snapDiv ?? '1/4'},
    snapDivs() {return SNAPS},

    // The left button's mode, and the dropdown that picks it.  An editor pref:
    // it says how the stack is being WORKED ON, so it survives a close and
    // never reaches the undo stack -- except that a destructive one never
    // survives, which is the roll's rule and the same trap (see noteTools).
    tool()    {return this.comp.data?.tool ?? 'point'},
    toolSel() {return CLIP_SEL},
    toolTip() {
      const m = CLIP_MODES.find(t => t.id == this.tool) ?? CLIP_MODES[0]
      return `${m.name} -- ${m.hint}`
    },

    // ...and how far apart its steps are, in the timeline's own unit.  A
    // division is in quarter-note beats whatever the signature is; the bar is
    // the one step that moves with it.
    snapUnits() {
      const beats = beatsFor(this.snapDiv)
      return beats == null ? this.per : beats * unitsPerBeat(this.unit)
    },

    // ...and in beats, which is what a note or an event is written a step of
    snapBeats() {return beatsFor(this.snapDiv) ?? this.barBeats},

    // How tall a lane is drawn: the live value while zooming, else what the
    // component holds
    laneH() {return this.zoomH ?? clampH(this.storedH ?? LANE_H)},
    storedH() {return this.comp.data?.laneH},
    gap()   {return gapFor(this.laneH)},
    canShrink() {return MIN_H < this.laneH},
    canGrow()   {return this.laneH < MAX_H},


    // The timeline's unit and tempo, without a window on it yet
    unit() {
      return {
        timed: this.$root.timedLength,
        bpm:   this.$root.bpm || 120,
        beats:  barBeats(this.$root.timeSig),
        pulses: barPulses(this.$root.timeSig),
      }
    },


    per()     {return unitsPerBar(this.unit)},
    minSpan() {return MIN_SECS / secondsAt(this.unit, 1)},


    // How long each lane's curve is, in bars.  The curve itself says, and only a
    // lane with nothing drawn on it yet has no say -- that one gets the song's
    // length, which is what it will be given the moment it is drawn on (see
    // onChange).
    laneBars() {
      const song = this.songBars
      return this.laneClips.map(list =>
        list.length ? list[list.length - 1].at + list[list.length - 1].len : song)
    },


    // The selected lane's, which is the one the toolbar edits
    selBars() {
      const c = this.clip(this.sel, this.selClip)
      return c ? barsOf(c, this.barBeats) : this.songBars
    },


    // ...and the same lengths in the timeline's unit, which is what a lane is
    // placed and read against
    spans() {return this.laneBars.map(b => b * this.per)},


    // How long the Lanes is, in bars: the end of its last clip (see
    // clips.lanesEnd), which is what it loops over
    lanesBars() {
      const lanes = this.comp.data?.lanes ?? []
      return lanesEnd(this.order.map(s => lanes[s]))
    },


    // The whole timeline: twice the Lanes' length, so there is as much again
    // past its end to zoom out over and drag a clip into -- and a clip dropped
    // out there makes it longer, and the room with it.  The song's, while there
    // are no clips to measure.
    total() {
      return this.lanesBars ? 2 * this.lanesBars * this.per
        : Math.max(this.$root.songLength || this.songBars * this.per, this.per)
    },


    // The slice on show.  Clamped here rather than where it is set, so a song
    // that grows or shrinks under an open dialog cannot leave the window outside
    // the timeline.
    //
    // With no window of its own it shows the Lanes and no more: from the start
    // to the end of the last clip, which is what Fit asks for.  The room past
    // that is only there to zoom out into (see total).
    view() {
      const total = this.total
      const fits  = this.lanesBars ? this.lanesBars * this.per : total
      const span  = Math.min(this.win ? this.win.end - this.win.start : fits,
        total)
      const start = clamp(this.win?.start ?? 0, 0, total - span)

      return {...this.unit, start, end: start + span}
    },


    loop() {
      return {on: this.$root.loop, start: this.$root.loopStart,
        end: this.$root.loopEnd}
    },


    // What the lanes are handed: each one's shape, the slice of ITSELF the
    // window covers, and what its time axis snaps to.
    //
    // The per-lane grid, region and cursor arrays that used to sit beside this
    // are GONE.  They were the same answer converted into every lane's own t,
    // because every lane drew them itself; on one canvas they are the timeline's
    // and go down once, in window units (see gridLines).
    // Every CLIP on every lane, in one flat list -- the view draws entries and
    // a row is what puts several of them side by side (see ui/lanes/LaneStack.lanes).
    //
    // A clip's axis is the slice of its own CURVE the window covers, which runs
    // past 1 exactly when the clip is longer than its curve: that is the repeat,
    // and the view wraps rather than clamps for it.  Its `span` is where it sits
    // on the window, which is what places it.
    laneSpecs() {
      const v   = this.view
      const q   = this.snapUnits
      const out = []

      this.laneClips.forEach((list, lane) => list.forEach((c, at) => {
        // What is in the clip and how it repeats, the same as the face draws
        // it (see ui/kinds/index.clipSpec); where it sits and what it snaps to
        // are this view's
        const spec = clipSpec(c, {beats: this.barBeats,
          key: bagKey(this.compID, c), bpm: this.$root.bpm,
          rate: this.$root.engine?.ctx?.sampleRate ?? 48000})
        const bars = spec.bars
        const o    = spec.axis.start

        out.push({...spec,
          row:  lane,
          lane, at,                            // where its bag lives
          id:   this.clipId(lane, at),         // ...and what it is called
          off:  !!c.disabled,
          color: this.laneColors[lane],
          span: {start: (c.at * this.per - v.start) / spanOf(v),
            end: ((c.at + c.len) * this.per - v.start) / spanOf(v)},
          // The grid is the SONG's, so a position in the clip's own t goes out
          // to the timeline, snaps there, and comes back
          snapTo: (t, round) => (snapPos(v, (c.at + (t - o) * bars) *
            this.per, q, round) / this.per - c.at) / bars + o,
        })
      }))

      return out
    },


    // The clips on each lane, sorted -- which is the order everything else
    // counts them in (see engine/clips.js)
    laneClips() {
      const lanes = this.comp.data?.lanes ?? []

      return this.order.map(slot =>
        sortClips((lanes[slot]?.clips ?? []).filter(c => c && 0 < c.len)))
    },


    // Each row's color, or undefined for none (see editLane)
    laneColors() {
      const lanes = this.comp.data?.lanes ?? []
      return this.order.map(slot => lanes[slot]?.color)
    },


    // Which rows are switched off, by themselves or by their group (see
    // toggleLanes)
    offRows() {
      const d = this.comp.data
      return this.order.map(slot => laneOff(d, d?.lanes?.[slot]))
    },


    // The label column, drawn by the view beside its rows (see ui/lanes/LaneStack,
    // `gutter`): each lane's name, or what it drives where it has none, and
    // whether it is picked, in hand, switched off or folded -- and indented,
    // on its group's header, in a group, whose band is over the first of them
    gutter() {
      const d     = this.laneDrag
      const gs    = this.rowGroups
      const lanes = this.comp.data?.lanes ?? []
      const held  = i => d?.gap != null && this.inHand(d, i)
      const picks = this.pickedSlots
      // The groups with a lane not picked: the rest are picked whole
      const part  = new Set(gs.filter((g, k) => !picks.has(this.order[k])))
      // How many rows from `i` are in its group, which its band draws in
      // little -- folded, and only then, since open they are there to see
      const run   = i => {
        let k = i
        while (gs[k] == gs[i]) k++
        return k - i
      }

      return {rows: this.order.map((slot, i) => {
        const g = gs[i], G = this.groups[g]
        const on = !part.has(g)

        return {text: this.label(i), hint: this.laneName(i),
          on: picks.has(slot), drop: held(i), off: this.offRows[i],
          color: this.laneColors[i], folded: !!lanes[slot]?.folded,
          indent: G ? INDENT : 0, group: G && {color: G.color, on},
          band: G && gs[i - 1] != g ? {text: G.name, color: G.color,
            folded: !!G.folded, off: !!G.disabled, drop: held(i) && d.band,
            n: G.folded ? run(i) : 0, on} : null}
      }), add: {off: !this.canAddLanes}, all: true}
    },


    // Where a position on the timeline lands, as a fraction of the window.  This
    // is the unit everything shared travels in: the lanes are different lengths,
    // so what they have in common is the window and not any one lane's t.
    loopWin() {
      const {on, start, end} = this.loop
      return {on, start: this.atWin(start), end: this.atWin(end)}
    },


    cursorAt() {
      return this.hoverPos == null ? null : this.atWin(this.hoverPos)
    },


    // The play head.  A COMPUTED, where it used to be a method called per lane
    // in the template: it depends on the transport position, which arrives ~47
    // times a second while playing (POS_BLOCKS in AudioProcessor), and one prop
    // that diffs is one repaint where N of them were N.
    headAt() {return this.headPos == null ? null : this.atWin(this.headPos)},

    // ...in the timeline's unit: the LANES' head and not the transport's, which
    // runs on past a Lanes that has come round again (see audio/Lanes.where)
    // Stopped, or before the engine has said, there is no Lanes' head: the
    // transport's then, which is where play starts.
    headPos() {
      if (!this.$root.active || this.head == null) return this.$root.pos
      return this.head < 0 ? null : this.head * this.per
    },


    // What the cursor is over that the ruler cannot work out for itself: the
    // value under it on the lane it is in.  Nothing while it is on the ruler,
    // which has no value axis of its own.
    hoverLabel() {
      if (this.hoverV == null) return ''

      // In the units of whatever that lane drives, which is the only place
      // those numbers mean anything: a lane is drawn over 0..1 however far the
      // port at the far end travels (see laneFmt)
      return `v ${this.laneFmt(this.hoverV, this.hoverLane)}`
    },


    // Bar lines down the stack, so a point can be put on a bar by eye.  Beat
    // lines too while they are far enough apart to read as lines.  Only across
    // the window: the rest of a lane is not on screen to draw on.
    //
    // ONE list, in window units, where it used to be one per lane: a shared axis
    // means a bar lands on the same x in all of them, so building it per lane
    // was the same answer N times -- and mapping it to pixels per lane was the
    // same mapping N times (see ui/lanes/LaneStack.renderScene).
    gridLines() {
      const v     = this.view
      const per   = this.per
      const beat  = unitsPerBeat(v)
      const first = Math.floor(v.start / per)
      const last  = Math.ceil(v.end / per)
      const {step, bars, beats} = ticks(v, this.width)

      // Zoomed out far enough that only every `step`th bar is drawn, the ones
      // between are not walked at all: a window can be thousands of bars wide
      const from = bars ? first : first - ((first % step) + step) % step
      const by   = bars ? 1 : step
      const out  = []

      for (let b = from; b <= last; b += by) {
        const major = !(b % step)
        if (major || bars) out.push({at: this.atWin(b * per), major})
        if (!beats) continue

        for (let i = 1; i < v.beats; i++)
          out.push({at: this.atWin((b * v.beats + i) * beat)})
      }

      return out
    },


    // The two scrollbars, drawn on the lanes' own canvas: the whole timeline
    // along the bottom with the window on show, and the stack down the right
    // with the rows on show (see ui/lanes/LaneStack.scrollBars).  They were
    // native, the stack's the grid's own and the timeline's a bar of its own
    // under it, kept in step by hand (Joseph, 2026-09-30).
    scrollBars() {
      const v = this.view, top = this.scrollTop

      return {h: [0, this.total, v.start, v.end],
        v: [0, Math.max(this.stackH, top + this.viewH), top, top + this.viewH]}
    },


    // The play head, always.  Where the cursor is has a readout of its own,
    // under the cursor (see ui/editor/timeline.paintReadout) -- so letting the mouse
    // take this one over left nowhere showing where the Lanes actually is.
    readout() {
      const at = this.headPos ?? 0
      return `${fmtBar(this.view, at)}   ${fmtTime(secondsAt(this.view, at))}`
    },
  },


  methods: {
    onMessage(msg) {this.head = msg.data},


    label(i) {return this.comp.data?.lanes?.[this.slotAt(i)]?.name ?? ''},


    // What lane `i` DRIVES, which is what names it and what its numbers are
    // worth.  A lane is a STRIP, so which port that is comes from the class
    // rather than from `out#` written down here (see portDests.stripDest).
    //
    // Addressed by `compID` with no element in the way: this is a panel over a
    // component rather than a face element standing for one, so the id it was
    // opened with is already the path the graph knows it by.
    //
    // `i` is a ROW and the ports are named by SLOT, so it goes through `slotAt`:
    // straight through, a lane asked about whichever lane had its number, and
    // after a delete or a reorder was named and scaled after the wrong one.
    dest(i) {return stripDest(this.comp, this.compID, this.slotAt(i))},


    // The lane's name where it has not been given one: what it is wired to,
    // by the same rule a Beat Seq lane and a Console strip are named -- they
    // are one shape and nothing about naming this one is Lanes' (see
    // portDests.stripLabel).
    //
    // A default rather than a value: what is typed is the lane's own and this
    // must not overwrite it, so it goes in as the placeholder (see setLane).
    //
    // Asked by SLOT, like `dest`; numbered by ROW, like the face (see
    // audio/Lanes.LANE_UI).
    laneName(i) {
      return stripLabel(this.comp, this.compID, this.slotAt(i)) ?? `${i + 1}`
    },


    // What a value anywhere in the stack is worth: per lane, because each
    // drives its own port.  No lane, no answer -- a guessed one would put some
    // other lane's units on this lane's number, which reads as an answer.
    laneFmt(v, lane) {
      const fmt = lane == undefined ? null
        : fmtOf(this.dest(lane), this.$fmts)

      return fmt ? fmt(v) : v.toFixed(2)
    },


    // Where a position on the timeline lands, as a fraction of the window
    atWin(at) {
      const v = this.view
      return (at - v.start) / spanOf(v)
    },


    // What the right button offers.  On a clip it is that clip's; on empty lane
    // space it is what can be made or pasted there (see ui/lanes/LaneStack.onContext).
    // The menu for whatever the clip under the pointer IS.  A clip's kind
    // decides what it is called and what can be done to it: a sample cannot be
    // chopped -- baking a region into a file reference is not a thing -- and
    // "Edit the curve" on a note pattern is a lie (Joseph, 2026-09-20).
    clipMenu() {
      const on  = 0 <= this.menuEntry
      const e   = on ? this.entry(this.menuEntry) : null
      const row  = this.menuAt?.row
      const clip = this.clip(e?.lane, e?.at)
      const k    = kindOf(clip ?? {})

      if (this.menuGroup != undefined) return this.groupMenu(this.menuGroup)

      // A lane's commands act on every lane picked, where it is one of them
      const rows = row == undefined ? [] : this.rowsOr(row)
      const n    = rows.length
      const many = 1 < n

      return on ? [
        // Switched off, a clip is not played: the lane goes on past it as it
        // goes past any gap (see audio/Lanes.js)
        {type: 'check', name: 'clip-active', label: 'Active',
          active: !this.clip(e.lane, e.at)?.disabled},
        {type: 'separator'},
        {name: 'open',   label: 'Open into clip', icon: 'FolderOpen'},
        {name: 'save',   label: 'Save clip', icon: 'Save'},
        // ...and a sample rendered to a file of its own, the clip pointed at it
        {name: 'bounce', label: 'Bounce', icon: 'Download',
          disabled: !k.canBounce},
        {type: 'separator'},
        // A kind that cannot bake its region in says so by having no `chop` at
        // all, which is exactly what makes this answerable here
        {name: 'chop',   label: 'Chop to size', icon: 'Scissors',
          disabled: !k.canChop},
        // ...and the other way about: the CLIP made to fit what it plays
        {name: 'fit',    label: 'Fit to length', icon: 'FoldHorizontal'},
        {name: 'clear',  label: 'Clear', icon: 'RotateCcw',
          disabled: !clip || !uiOf(clip.kind).clear(clip)},
        {type: 'separator'},
        {name: 'edit',   label: 'Edit clip', icon: 'PenLine'},
        {name: 'rename', label: 'Rename clip', icon: 'Pencil'},
        {name: 'cut',    label: 'Cut', icon: 'Scissors'},
        {name: 'copy',   label: 'Copy', icon: 'Copy'},
        {name: 'paste',  label: 'Paste', key: 'Ctrl-V', icon: 'ClipboardPaste',
          disabled: !heldClip()},
        {type: 'separator'},
        {name: 'delete', label: 'Delete clip', icon: 'Trash2'},
      ] : [
        // ...and a whole lane, which is then zero on every port and greyed
        // out, and nothing on it can be taken hold of but this
        {type: 'check', name: 'lane-active', label: 'Active',
          active: !this.ownOff(row)},
        {type: 'separator'},
        {name: 'edit-lane', label: many ? `Edit ${n} lanes…` : 'Edit lane…',
          icon: 'Pencil'},
        {name: 'delete-lane', label: many ? `Delete ${n} lanes` : 'Delete lane',
          icon: 'Trash2', disabled: this.lanes <= n},
        {type: 'separator'},
        {name: 'group-lanes', label: many ? `Group ${n} lanes…` : 'Group lane…',
          icon: 'Group'},
        {name: 'leave-group', label: 'Remove from group', icon: 'Ungroup',
          disabled: !rows.some(r => this.groupOf(this.slotAt(r)) != undefined)},
        {type: 'separator'},
        // One per kind rather than "a new clip" of whatever the toolbar is set
        // to: the menu is where you say what you want, and having to go and
        // change a picker first is not saying it (Joseph, 2026-09-20).
        ...kindList().map(kind => ({name: `new:${kind.kind}`,
          label: `New ${kind.label.toLowerCase()}`, icon: 'Plus',
          disabled: this.rowOff(row)})),
        {type: 'separator'},
        {name: 'paste', label: 'Paste', key: 'Ctrl-V', icon: 'ClipboardPaste',
          disabled: !heldClip()},
      ]
    },


    // ...and a group's, on its band: its Delete is the group's own where the
    // pick is the group, and every lane picked where it is more (see menuPick)
    groupMenu(g) {
      const n    = this.membersOf(g).length
      const rows = this.rowsOr(this.menuAt.row)
      const del  = n < rows.length
        ? {name: 'delete-lane', label: `Delete ${rows.length} lanes`}
        : {name: 'delete-group',
          label: `Delete group and ${n} lane${1 < n ? 's' : ''}`}

      return [
        {type: 'check', name: 'group-active', label: 'Active',
          active: !this.groups[g]?.disabled},
        {type: 'separator'},
        {name: 'edit-group', label: 'Edit group…', icon: 'Pencil'},
        {name: 'ungroup', label: 'Ungroup', icon: 'Ungroup'},
        {type: 'separator'},
        {...del, icon: 'Trash2', disabled: this.lanes <= rows.length},
      ]
    },


    // --- clips ---------------------------------------------------------------
    // Window units <-> the lane's own bars, which is what a clip is placed in
    atBars(n)  {return (this.view.start + n * spanOf(this.view)) / this.per},
    barsAt(b)  {return (b * this.per - this.view.start) / spanOf(this.view)},


    // Where a clip may land: the grid, or the edge of any clip on ANY lane --
    // nearest wins.  Lining one up with a clip on another lane is most of what
    // placing it is for, and at any zoom where a bar is a few pixels wide it
    // cannot be done by eye (Joseph, 2026-09-19).
    //
    // Alt is the view's business, not this one's: it never calls here at all
    // (see ui/lanes/LaneStack.snapClip).
    clipSnap(n) {
      if (!this.snap) return n

      const b    = this.atBars(n)
      let best   = snapPos(this.view, b * this.per, this.snapUnits) / this.per
      let near   = Math.abs(best - b)

      for (const list of this.laneClips)
        for (const c of list)
          for (const edge of [c.at, clipEnd(c)]) {
            const d = Math.abs(edge - b)
            if (d < near) {near = d; best = edge}
          }

      return this.barsAt(best)
    },


    // A clip moved, trimmed or deleted.  The view previewed it; this is what
    // makes it true -- and what resolves it against whatever it landed on, by
    // the one rule everything placing a clip uses (see engine/clips.place).
    // Every clip the view named, as (lane, index) pairs -- deepest index first
    // within a lane, so removing them one at a time cannot shift the next one
    // out from under itself
    pairsOf(list) {
      return list.map(i => this.entry(i))
        .filter(e => this.laneClips[e.lane]?.[e.at])
        .sort((a, b) => b.at - a.at)
    },


    // A group of clips moved or deleted as one edit.  The single-clip path is
    // this with a list of one, so a drag of four and a drag of one cannot end
    // up doing different things (Joseph, 2026-09-19).
    onClipGroup({group, del, dn, drow, copy}) {
      const pairs = this.pairsOf(group)
      if (!pairs.length) return

      // Ctrl-dragged: the originals stay and copies land where it was let go,
      // which is the graph's rule for a Ctrl-drag and the same one here
      if (copy) return this.copyGroup(pairs, dn, drow)

      // Taken out of the lanes they were on, all of them, before any is put
      // back
      const ops  = new Map
      const take = lane => ops.get(lane) ?? this.laneClips[lane]
      const held = []

      for (const {lane, at} of pairs) {
        held.push({clip: this.laneClips[lane][at], lane})
        ops.set(lane, take(lane).filter((_, i) => i != at))
      }

      if (!del)
        for (const {clip, lane} of held) {
          const to = clamp(lane + (drow || 0), 0, this.lanes - 1)
          ops.set(to, insert(take(to), moveTo(clip, clip.at + this.dnBars(dn))))
        }

      const many = 1 < pairs.length
      this.editClips(ops, `${del ? 'delete' : 'move'} clip${many ? 's' : ''}`)
    },


    // A window-unit delta as one in bars, which is all a move needs of the view
    dnBars(dn) {return (dn || 0) * spanOf(this.view) / this.per},


    // The same clips again, `dn` further along and `drow` lanes down
    // -- and none where that is nowhere: a copy on top of its original is a
    // clip hidden under its twin
    copyGroup(pairs, dn, drow) {
      if (!dn && !drow) return this.$refs.view?.letGo()

      const ops  = new Map
      const take = lane => ops.get(lane) ?? this.laneClips[lane]

      for (const {lane, at} of pairs) {
        const clip = this.laneClips[lane][at]
        const to   = clamp(lane + (drow || 0), 0, this.lanes - 1)

        ops.set(to, insert(take(to),
          moveTo(raw(clip), clip.at + this.dnBars(dn))))
      }

      this.editClips(ops, `copy clip${1 < pairs.length ? 's' : ''}`)
    },


    onClip({entry, side, row, start, end, del, cut, group, dn, drow, copy,
      axis}) {
      if (cut != null) return this.cutClip(entry, cut)
      if (group) return this.onClipGroup({group, del, dn, drow, copy})

      const e    = this.entry(entry)
      const from = e.lane
      const list = this.laneClips[from]
      const was  = list[e.at]
      if (!was) return

      const rest = list.filter((_, i) => i != e.at)
      const to   = del ? from : (row ?? from)

      let next = null

      // The repeat line moves the clip's END, which is its right edge by
      // another name (see ui/lanes/LaneStack.barsMode)
      if (side == 'end') side = 'r'

      // The Time tool slid the PHASE: the clip is where it was and the curve
      // inside it has moved.  `off` is that, in bars.
      if (side == 'phase') {
        const bars = barsOf(was, this.barBeats)

        // Into the curve, never past it: the tool slides a window over a shape
        // that repeats, so dragging on comes round to the start again rather
        // than running off the end into nothing.  Written raw it walked the
        // offset outside the curve's own limits, which is a lane drawing a
        // straight line (see clips.offOf, and the trim that got there first).
        return this.laneSet(e.lane,
          {...was, off: offOf({...was, off: axis.start * bars})},
          'clip phase', e.at)
      }

      if (!del) {
        const a = this.atBars(start)

        // A move carries the clip's content with it and a trim does not: the
        // phase is the CLIP's, so sliding one cannot change what it plays (see
        // engine/clips.moveTo)
        next = side ? edgeTo(was, side, side == 'l' ? a : this.atBars(end))
          : moveTo(was, a)
      }

      // The lane it left and the lane it landed on, which are usually the same
      // one.  Whole lists: a clip list can grow, shrink or split in one move,
      // and what reaches the history is what changed in them (see editClips).
      const ops = new Map([[from, rest]])
      if (to != from) ops.set(to, this.laneClips[to])

      // Placed ONCE: `place` hands back a new list holding the same clip
      // object, so this is also what says where it ended up
      if (next) ops.set(to, insert(ops.get(to), next))

      this.sel   = to
      this.selId = null
      const ids  = this.editClips(ops,
        del ? 'delete clip' : side ? 'trim clip' : 'move clip')
      if (ids && next) this.selId = ids.get(next)
    },


    // Each lane's clips made the list given for it, as [lane, list] pairs --
    // written as the clips that changed and not the lists they are in (see
    // Patch.diff).  `place` hands back a whole list, since a clip landing
    // trims, splits or removes what it lands on, so a list is what these
    // gestures know; the diff is what says which clips they touched.  Answers
    // whether anything changed.
    //
    // Against what is STORED, so an index in an op is one there.  Every list
    // written is sorted by `at` with no empties (see engine/clips.place), which
    // is what lets a clip be addressed by its index in `laneClips` (see
    // lanePath).
    //
    // Every clip in them named: a new one, a copy, a paste or the second half of
    // a split by the next id (see engine/clips.withIds).  Answers what each clip
    // handed in is called now, for a caller selecting what it made -- or false
    // where nothing changed.
    editClips(lists, desc) {
      const data  = this.comp.data
      const lanes = data?.lanes
      const rows  = [...lists]                // pairs, or a Map of them
      const patch = [], inverse = []
      const ided  = withIds(data, rows.map(([i, next]) => [this.slotAt(i), next]))

      ided.lists.forEach(([slot, next], k) => {
        const at  = this.clipsAt(rows[k][0])
        const was = lanes?.[slot]?.clips
        const ops = clipOps(at, was, next)
        if (!ops.length) return

        patch.push(...ops)
        inverse.push(['set', at, was && raw(was)])
      })

      // Nothing changed is no echo coming: the view lets go of what it holds
      // drawn for one, or a Ctrl-click bumped into a copy onto itself stayed
      // lit until something else redrew it (Joseph, 2026-10-01)
      if (!patch.length) {
        this.$refs.view?.letGo()
        return false
      }

      if (ided.seq != data?.clipSeq) {
        patch.push(['set', ['data', 'clipSeq'], ided.seq])
        inverse.push(data?.clipSeq == undefined ? ['del', ['data', 'clipSeq']]
          : ['set', ['data', 'clipSeq'], data.clipSeq])
      }

      this.clearWrites()
      this.hostEdit(patch, inverse, desc)
      return ided.ids
    },


    // Double-click on empty lane space.  A bar long, flat, and cut to whatever
    // room there is: creation is the one thing that never overwrites (see
    // engine/clips.roomAt).
    onNewClip({row, at, len: want, kind}) {
      const b    = this.atBars(this.clipSnap(at))
      const list = this.laneClips[row] ?? []

      // What was dragged out, else a bar: a click has no length of its own and
      // this is the only place that can give it one
      const len  = roomAt(list, b, want ? this.dnBars(want) : 1)

      if (len < MIN_LEN)
        return this.$root.message('No room for a clip there')

      // Whatever kind the toolbar is set to make.  A curve starts flat at what
      // the lane is already putting out; the rest start empty (see
      // engine/kinds/index.blankClip).
      const held = valueAt(list, b, endValues(list))
      const clip = blankClip(kind ?? this.newKind, b, len, {held})

      const next = insert(list, clip)

      this.sel = row
      const ids = this.editClips([[row, next]], 'add clip')
      if (ids) this.selId = ids.get(clip)
      return !!ids
    },


    // --- the right button ----------------------------------------------------
    onMenu(at) {
      // The clip it was opened on is held by its id: an edit landing while the
      // menu is up renumbers the entries (see onMenuPick)
      this.menuAt = {...at, id: this.laneSpecs[at.entry]?.id}
      if (0 <= at.entry) this.onPick(at.entry)
      else if (at.row != undefined) this.menuPick(at)

      if (this.menuOn) return this.$refs.menu.open(at.event)
      this.menuOn = true
      this.$nextTick(() => this.$refs.menu?.open(at.event))
    },


    // A lane, or a group by its band or strip, picked where it is not in the
    // pick already, so what the menu acts on is what is lit.  Acting on a lane
    // outside the pick while the pick stayed lit read as the menu deleting the
    // wrong lanes (Joseph, 2026-10-01).
    menuPick({row, part}) {
      const g     = part == 'group' || part == 'gfold'
        ? this.rowGroups[row] : undefined
      const slots = g == undefined ? [this.slotAt(row)] : this.membersOf(g)
      if (slots.every(s => this.pickedSlots.has(s))) return

      this.lanePick = new Set(slots)
      this.sel      = row
    },


    // The menu hands over the ITEM, not its name (see PopupMenu.select)
    // What a clip command acts on: the selection, or the one under the pointer
    // where it is not in it
    pickedOr(entry) {
      return this.picked.includes(entry) && this.picked.length
        ? this.picked : [entry]
    },


    onMenuPick(item) {
      const name = item?.name
      if (!this.menuAt || !name) return

      const at = {...this.menuAt, entry: this.menuEntry}

      if (name == 'open') {
        // ...the clip the menu was opened ON, which is what a load writes into
        const e = this.entry(at.entry)
        this.sel = e.lane; this.selClip = e.at
        this.intoClip = true
        return this.browsing = 'open'
      }
      if (name == 'save')   return this.saveClip()
      if (name == 'bounce') return this.bounceClip(at.entry)
      if (name == 'clear')  return this.clearClip(at.entry)
      if (name == 'chop')   return this.chopClip(at.entry)
      if (name == 'fit')    return this.fitClips(at.entry)
      if (name == 'edit')   return this.openClip(at.entry)
      if (name == 'delete')
        return this.onClip({group: this.pickedOr(at.entry), del: true})
      // `new:<kind>` -- the menu names the kind, so it does not depend on what
      // the toolbar's picker happens to be set to
      if (name.startsWith('new:')) return this.carryNew(name.slice(4))
      if (name == 'clip-active') return this.toggleClips(at.entry)
      if (name == 'lane-active') return this.toggleLanes(at.row)
      if (name == 'edit-lane') return this.editLane(at.row)
      if (name == 'delete-lane') return this.delLanes(this.rowsOr(at.row))
      if (name == 'group-lanes') return this.groupLanes(at.row)
      if (name == 'leave-group') return this.leaveGroup(at.row)

      const g = this.menuGroup
      if (name == 'group-active') return this.toggleGroup(g)
      if (name == 'edit-group')   return this.editGroup(g)
      if (name == 'ungroup')      return this.ungroup(g)
      if (name == 'delete-group') return this.delGroup(g)
      if (name == 'rename') return this.renameClip()
      if (name == 'cut' || name == 'copy') return this.copyClips(name == 'cut')
      if (name == 'paste')  return this.pasteClips(heldClip())
    },


    // A lane's name, color and voices, from its menu: the label column is
    // drawn, not typed into.  No color is a lane drawn as every lane was before
    // they had one.  Several picked lanes have no one name, so they are given a
    // color.  Voices are what its note clips play on (see Lanes.laneVoices).
    async editLane(row) {
      const rows = this.rowsOr(row)
      const one  = rows.length == 1
      const got  = await this.$root.prompt({
        title: one ? 'Edit lane' : `Edit ${rows.length} lanes`,
        label: one ? 'Name' : '', value: one ? this.label(row) || this.laneName(row) : '',
        color: this.laneColors[row] ?? '', palette: T.palette,
        number: one && {label: 'Voices', value: this.voicesOf(row), min: 1,
          max: MAX_VOICES}})

      if (!got) return
      if (one) return this.setLane(row,
        {name: got.value, color: got.color, voices: got.number})

      const [patch, inverse] = this.colorOps(rows.map(r => this.slotAt(r)),
        got.color)
      if (patch.length) this.hostEdit(patch, inverse, 'edit lanes')
    },


    // Lanes `slots` given `color`, or none: the ops, and the ops that undo them
    colorOps(slots, color) {
      const lanes = this.comp.data?.lanes ?? []
      const patch = [], inverse = []

      for (const s of slots) {
        const at  = ['data', 'lanes', s, 'color']
        const was = lanes[s]?.color ?? null
        if (was == color) continue

        patch.push(setOp(at, color))
        inverse.push(setOp(at, was))
      }

      return [patch, inverse]
    },


    // A press on the label column: a fold box folds its lane or its group, and
    // anywhere else on a label or a band picks, or drags (see onLaneDown)
    onGutter({part, row, event}) {
      if (!isPrimary(event)) return

      if (part == 'add')     return this.addLane()
      if (part == 'foldAll') return this.foldAll(true)
      if (part == 'openAll') return this.foldAll(false)
      if (part == 'fold')  return this.foldLane(row)
      if (part == 'gfold') return this.foldGroup(this.rowGroups[row])
      this.onLaneDown(event, row, part == 'group')
    },


    // Folded, a lane is its clips' headers; a group, its band.  How the stack is
    // LOOKED at, so no undo step (see ui/editHost.js).
    foldLane(row) {
      const slot = this.slotAt(row)
      const was  = !!this.comp.data?.lanes?.[slot]?.folded

      this.hostSetAt(['data', 'lanes', slot, 'folded'], !was, was,
        was ? 'unfold lane' : 'fold lane')
    },


    // ...and every lane and every group at once, one way: the corner's pair
    foldAll(fold) {
      const lanes = this.comp.data?.lanes ?? []
      const at    = (key, id) => ['set', ['data', key, id, 'folded'], fold]

      const patch = [
        ...this.order.filter(s => !!lanes[s]?.folded != fold)
          .map(s => at('lanes', s)),
        ...Object.keys(this.groups).filter(g => !!this.groups[g].folded != fold)
          .map(g => at('groups', g))]

      if (patch.length) this.hostSet(patch, fold ? 'fold all' : 'open all')
    },


    foldGroup(g) {
      const was = !!this.groups[g]?.folded
      if (!this.groups[g]) return

      this.hostSetAt(['data', 'groups', g, 'folded'], !was, was,
        was ? 'unfold group' : 'fold group')
    },


    // What the view says the pointer is over, for the help.  Its label column
    // draws two parts that each have a section, and a clip two more; anywhere
    // else it is whatever the canvas sits in (see help/panel.helpAt).
    onViewHelp(part) {
      const ref = PART_HELP[part]

      if (!ref) helpAt(this.$refs.view?.$el)
      else if (helpStore.follow) helpStore.show([{ref}])
    },


    // A lane switched on or off -- or every lane picked, to the opposite of
    // what THIS one is, as one step.  Off, it plays nothing and every port of
    // it is zero (see audio/Lanes.js); the view greys it and takes no gesture
    // on it (see ui/lanes/LaneStack, `offRows`).
    toggleLanes(row) {
      const off  = this.ownOff(row)
      const rows = this.rowsOr(row)
      const path = r => ['data', 'lanes', this.slotAt(r), 'disabled']

      this.hostEdit(rows.map(r => ['set', path(r), !off]),
        rows.map(r => ['set', path(r), this.ownOff(r)]),
        `${off ? 'enable' : 'disable'} lane${1 < rows.length ? 's' : ''}`)
    },


    // What a lane command acts on, as rows: every lane picked where the one it
    // was asked of is among them, else that one alone -- as a clip's does (see
    // pickedOr)
    rowsOr(row) {
      const picks = this.pickedSlots
      if (!picks.has(this.slotAt(row))) return [row]

      return this.order.flatMap((s, i) => picks.has(s) ? [i] : [])
    },


    // ...and clips: the picked ones, or the one under the pointer, all to the
    // opposite of what THAT one is, as one step
    toggleClips(entry) {
      const on  = !this.bag(this.entry(entry).lane, this.entry(entry).at)
        ?.disabled
      const ops = this.pickedOr(entry).map(i => {
        const e = this.entry(i)
        return [[...this.lanePath(e.lane, e.at), 'disabled'],
          !!this.bag(e.lane, e.at)?.disabled]
      })

      this.hostEdit(ops.map(([path]) => ['set', path, on]),
        ops.map(([path, was]) => ['set', path, was]),
        on ? 'disable clip' : 'enable clip')
    },


    // Whether a row is switched off, by itself or by its group -- and by
    // itself alone, which is what its Active says
    rowOff(row) {return !!this.offRows[row]},
    ownOff(row) {return !!this.comp.data?.lanes?.[this.slotAt(row)]?.disabled},


    // A clip's name, which is what its strip shows.  Prompted rather than
    // edited in place: the strip is a dozen pixels tall and an input over it
    // would be its own little editor, for one string.
    async renameClip() {
      const c = this.bag(this.sel, this.selClip)
      if (!c) return

      const name = await this.$root.prompt(
        {title: 'Rename clip', label: 'Name', value: c.name ?? ''})
      if (name == null || name === (c.name ?? '')) return

      this.laneSet(this.sel, {...c, name}, 'name clip', this.selClip)
    },


    // The WHOLE stack to the library, where Save on the bar writes the selected
    // clip alone.  Its own browse, since the two write different files under
    // the same kind and the name offered should be the component's.
    saveWhole() {
      this.savingAll = true
      this.browsing  = 'save'
    },


    // Which of the two a save writes.  `mediaComp` is what mediaHolder hands to
    // the SAVABLE table, so this is the one place the choice is made.
    // What a clip is written as is its KIND's to say -- a curve its points, a
    // sample its document -- and not a curve whatever it holds, which is what
    // every clip was saved as (see ClipUI.save).
    mediaComp() {
      if (this.savingAll) return {type: 'Lanes', data: this.comp.data}

      const clip  = elValue(this.comp, this.ui)
      const paint = uiOf(clip?.kind)

      return {type: paint.save, data: paint.saveData(clip)}
    },


    // Save the selected clip: asked of its kind, which may have no writer yet
    saveClip() {
      const clip = elValue(this.comp, this.ui)
      if (!uiOf(clip?.kind).save)
        return this.$root.message(
          `A ${kindOf(clip ?? {}).label.toLowerCase()} clip cannot be saved yet`)

      this.saveToLibrary()
    },


    // --- bouncing ------------------------------------------------------------
    // A sample RENDERED: one time round of what the clip plays -- its regions,
    // their effects, its loop -- written to a WAV, and the clip pointed at that
    // file as if it had been opened raw.  No regions, no effects, no slip; the
    // loop is kept, and since the file is exactly one time round of it, the
    // lane plays what it played before (Joseph, 2026-09-23).
    //
    // What is rendered is the audio that went to the DSP (see sentSamples), so
    // it asks where to write first and fails early if none has arrived.
    bounceClip(i) {
      const {lane, at} = this.entry(i)
      const clip = this.clip(lane, at)

      if (!sentSamples(bagKey(this.compID, clip))?.[0]?.length)
        return this.$root.message('The audio for that clip has not arrived yet')

      this.bouncing = {lane, at}
      this.browsing = 'save'
    },


    async finishBounce(dest) {
      const {lane, at} = this.bouncing
      this.bouncing = null
      this.browsing = null

      const clip  = this.clip(lane, at)
      const chans = sentSamples(bagKey(this.compID, clip))
      if (!clip || !chans?.[0]?.length) return

      try {
        const rate = this.$root.engine?.ctx?.sampleRate ?? 48000
        const spb  = spbOf(this.$root.bpm, this.barBeats)
        const doc  = sampOf(clip, {secs: chans[0].length / rate, rate, spb})
        const uri  = await saveWavTo(dest, renderLoop(doc, chans, rate, spb), rate)

        // The file, raw: what opening it would give, and the loop it played
        const {patch, inverse} = bagPatch(raw(clip), this.lanePath(lane, at),
          {...relinkFields('sample', await carry(uri), stemName(dest.path)),
            regions: null, slip: 0, seq: null, play: {from: 0, bars: playLen(doc)}})

        this.hostEdit(patch, inverse, 'bounce clip')
        this.$root.message(`Bounced to ${stemName(dest.path)}`)

      } catch (e) {
        this.$root.message(`Could not bounce: ${e.message}`)
      }
    },


    onCloseBrowser() {
      this.savingAll = false
      this.bouncing  = null
      this.browsing  = null
      this.revertMedia()
    },


    // A whole set of lanes loaded over this one: every lane as the file keeps
    // it, clips, name and color.  Not an element load at all -- it replaces
    // what the component holds -- so it goes around mediaData rather than
    // through it.
    async loadWhole(uri) {
      try {
        const lanes = (await registry.json(uri))?.lanes
        if (!Array.isArray(lanes))
          return this.$root.message('Not a lanes file')

        // Slot i for lane i, and the order to match: a file says what the
        // lanes ARE, and nothing about a slot it was never saved with
        // ...and its curves in bars, the file perhaps older (see
        // upgrade.curveInBars)
        const bags = lanes.filter(Boolean).slice(0, MAX_LANES).map(l =>
          ({...l, clips: (l.clips ?? []).map(curveInBars)}))
        const d    = this.comp.data

        // Its clips named as the file has them, where that is one each, and
        // counted on from wherever this Lanes has got to (see clips.withIds)
        const got  = idClips({lanes: raw(bags), clipSeq: d?.clipSeq})

        this.clearWrites()
        this.hostEdit(
          [['set', ['data', 'lanes'], got.lanes],
            ['set', ['data', 'order'], bags.map((_, i) => i)],
            ['set', ['data', 'clipSeq'], got.clipSeq ?? d?.clipSeq ?? 1]],
          [['set', ['data', 'lanes'], raw(d?.lanes ?? null)],
            ['set', ['data', 'order'], raw(d?.order ?? null)],
            ['set', ['data', 'clipSeq'], d?.clipSeq ?? 1]], 'load lanes')
        this.$root.settleStrips()

      } catch (e) {
        this.$root.message(`Could not load: ${e.message}`)
      }
    },


    // Open hands over whichever of the two the file is.  A whole lane set
    // replaces the stack; a curve is a clip and lands the way a clip does.
    async onPickMedia(files) {
      this.browsing = null

      // Which of the two this is, by its kind: a whole stack is a `lanes`
      const first = files[0]
      if (!first) return

      if (parse(first.uri).kind == 'lanes') return this.loadWhole(first.uri)

      // The clip menu's "Open into clip": into THAT clip, which is what it says.
      // It set `intoClip` and then placed a new one like any other Open.
      if (this.intoClip) return this.loadMedia(first.uri)

      // A curve is a CLIP, and a file says nothing about where on the lane it
      // goes -- so it follows the pointer, snapping, until a click puts it down
      // (Joseph, 2026-09-19).  Dropping one FROM the library still lands where
      // it was dropped, that gesture having a position of its own.
      // No `view` here: what a painter reads is worked out, and for a sample it
      // is the library's picture of the file, which has not arrived yet the
      // first time -- worked out once, here, the ghost was an empty box for
      // good (Joseph, 2026-09-23).  See `ghostShown`.
      const [one] = await this.dropClips([files[0].uri])
      if (one) this.carry([one], (row, at) => this.placeOpened(one, row, at))
    },


    // Clips that follow the pointer until a click puts them down, `put(row,
    // at)` being what that click commits (see onDrop).  Open, Paste and a new
    // clip from the menu all arrive this way.  Esc lets go of them.
    carry(clips, put, msg = 'Click to place the clip') {
      this.ghost    = clips
      this.putGhost = put
      this.$root.message(msg)
    },


    // A new clip of `kind`, a bar long, made where it is put down as one
    // drawn there is (see onNewClip)
    carryNew(kind) {
      this.carry([blankClip(kind, 0, 1)],
        (row, at) => this.onNewClip({row, at, kind}))
    },


    // One clip, full size, in its kind's editor.  The PANEL owns that view --
    // it is a separate editor with its own toolbar, not a mode of this one (see
    // ui/panels/Lanes.vue) -- so all this does is ask for it.
    openClip(entry) {
      const e = this.entry(entry)
      // By SLOT: the clip editor holds the lane it is editing across a
      // reorder, which a row index would not survive
      if (this.clip(e.lane, e.at))
        this.$emit('edit', {lane: this.slotAt(e.lane), at: e.at})
    },


    // --- the clipboard -------------------------------------------------------
    // Through the clipboard's OWN events, as the grid copies components: that
    // is what reaches the system clipboard without a permission prompt, and so
    // what lets a copy outlive the project it came from (see engine/Clipboard).
    onClipboard(e) {
      if (!this.$el?.contains(document.activeElement)) return
      if (typing(document.activeElement)) return

      if (e.type == 'paste') {
        const clip = parseClips(e.clipboardData.getData('text/plain'))
        if (!clip) return

        e.preventDefault()
        return this.pasteClips(JSON.stringify(clip))
      }

      const text = this.clipsText()
      if (!text) return

      e.preventDefault()
      e.clipboardData.setData('text/plain', text)
      holdClip(text)

      if (e.type == 'cut') this.onClip({group: this.picked, del: true})
    },


    // The picked clips, as a payload.  Only those: the clip last touched
    // inside stood in where none was picked, so a copy took a clip whose
    // header was not lit (Joseph, 2026-10-01).  With the blob table of what
    // they play, as the grid's copy has (see Grid.clipText): pasted into
    // another tab, a reference that tab never learned fails its next save.
    clipsText() {
      const pairs = this.pairsOf(this.picked)

      const held = pairs.map(({lane, at}) =>
        ({clip: this.laneClips[lane][at], lane})).filter(p => p.clip)
      if (!held.length) return null

      const clips = extractClips(held)
      try {
        writeTables(clips, {blob: hash => carried.blobs.info.get(hash)})
      } catch (e) {}

      return JSON.stringify(clips, null, 2)
    },


    copyClips(cut) {
      const text = this.clipsText()
      if (!text) return

      navigator.clipboard?.writeText(text).catch(() => {})
      holdClip(text)

      if (cut) this.onClip({group: this.picked, del: true})
      else this.$root.message(`Copied ${this.picked.length} clip` +
        (1 < this.picked.length ? 's' : ''))
    },


    // ...and back, onto the pointer: each clip held where it was against the
    // first, lanes down and bars along, until a click puts them down -- as the
    // toolbar's Open does (Joseph, 2026-10-01).
    pasteClips(text) {
      const got   = parseClips(text)
      const clips = got?.clips
      if (!clips?.length) return this.$root.message('Nothing to paste')

      carried.learn(got)

      const n = clips.length
      this.carry(clips.map(c => ({...c, off: {row: c.lane || 0, at: c.at}})),
        (row, at) => this.putClips(clips, row, at),
        `Click to paste ${n} clip${n == 1 ? '' : 's'}`)
    },


    // ...over whatever they land on, as a move does (see clips.insert)
    putClips(clips, row, at) {
      const b   = this.atBars(at)
      const ops = new Map

      for (const c of clips) {
        const lane = Math.min(this.lanes - 1, row + (c.lane || 0))
        const put  = {...c, at: b + c.at}
        delete put.lane

        ops.set(lane, insert(ops.get(lane) ?? this.laneClips[lane], put))
      }

      return !!this.editClips(ops, 'paste clip')
    },


    // ...and the click that puts what is carried there (see carry).  The
    // view holds it drawn until the clips come back, and lets go of it where
    // nothing was put down -- no room, or nothing changed.
    onDrop({row, at}) {
      const put = this.putGhost
      this.ghost = this.putGhost = null
      if (!put?.(row, at)) this.$refs.view.letGo()
    },


    // A clip opened from the library, put down
    placeOpened(g, row, at) {
      // How much lane it covers, as the ghost was drawn (see onPickMedia)
      const len  = 0 < g.len ? g.len : 1

      // Whatever the ghost HOLDS, not a curve's points: the payload came from
      // the kind and goes down as the kind (see ClipUI.read).
      // Naming `points` here is what placed a dragged sample as a flat curve
      // carrying the sample's name (Joseph, 2026-09-20).  What the ghost was
      // DRAWN from goes no further -- it is worked out from the payload.
      const {name, bars, ...load} = g
      return this.placeClips(row, at, [{...load, len, name}], 'place clip')
    },


    // Library items dragged onto a lane, put down where they were let go -- one
    // after another along it where there are several, each as long as its file
    // says, which is what Open followed by a click makes of one (see onPickMedia)
    async onMedia({uris, row, at}) {
      const clips = await (this.dragOf(uris) ?? this.dropClips(uris))
      this.onDragging(null)

      if (clips.length)
        this.placeClips(row, at, clips, `drop clip${1 < clips.length ? 's' : ''}`)
    },


    // ...and on the way there, shown as those clips: read once for each set of
    // files carried, the view asking on every dragover.  Null is the drag gone:
    // left, dropped, or cancelled.
    onDragging(uris) {
      if (!uris?.length) this.carried = this.dragged = null
      if (!uris?.length || this.dragOf(uris)) return

      const load = this.dropClips(uris)
      this.carried = {key: uris.join('\n'), load}
      load.then(clips => {
        if (this.carried?.load == load) this.dragged = clips.length ? clips : null
      })
    },


    dragOf(uris) {return this.carried?.key == uris.join('\n') ? this.carried.load : null},


    // Library files as clips, named for their files; what does not read is left out
    async dropClips(uris) {
      return (await Promise.all(uris.map(async uri => {
        const clip = await this.mediaData(uri, false)
        return clip && {...clip, name: stemName(parse(uri).path)}
      }))).filter(Boolean)
    },


    // Clips laid on lane `row` from `at`, in window units, end to end -- each
    // over whatever it lands on, as any placed clip is (see clips.insert) --
    // and the first of them selected
    placeClips(row, at, clips, desc) {
      let list = this.laneClips[row] ?? [], b = Math.max(0, this.atBars(at))
      const first = clips[0] && {...clips[0], at: b}

      for (const c of clips) {
        const clip = c == clips[0] ? first : {...c, at: b}
        list = insert(list, clip)
        b   += clip.len
      }

      this.sel = row
      const ids = this.editClips([[row, list]], desc)
      if (ids) this.selId = ids.get(first)
      return !!ids
    },


    // What the view has selected, which is what the menu and the clipboard act
    // on.  The FIRST of them is what the toolbar calls "the selected clip".
    onClips(list) {
      this.pickedIds = list.map(i => this.laneSpecs[i]?.id)

      if (list.length) this.onPick(list[0])
    },


    // A press in the view: which lane it landed on, and which clip on it --
    // the toolbar's Open and Save act on that one
    onPick(i) {
      const e = this.entry(i)
      this.sel     = e.lane
      this.selClip = e.at
    },


    // ...and back, which is what the view reports a hover as.  The value stays
    // the lane's, and is the only part of the readout the ruler cannot work out.
    onHover(at, v, lane) {
      const w = this.view
      this.hoverPos  = at == null ? null : w.start + at * spanOf(w)
      this.hoverV    = v
      this.hoverLane = lane == undefined ? undefined : this.entry(lane).lane
    },


    // --- lanes ---------------------------------------------------------------
    // ONE at a time, at the bottom, through the GRID: a lane makes the box
    // taller, and the grid is what pushes its neighbours out of the way or says
    // there is no room (see Grid.insStrip, Grid.resize).  This used to write the
    // lane into the bag itself, so the box grew over whatever was below it
    // (Joseph, 2026-09-23).
    addLane() {
      if (!this.canAddLanes) return
      this.clearWrites()
      this.$root.insStrip(this.compID, this.lanes)
    },


    // A lane copied in at row boundary `at`: added the way any lane is -- the
    // grid grows the component, and the new lane's ports come with it --
    // holding everything `row` holds, its clips and name and state -- in
    // `group`, or none.  ONE edit: added blank and then filled, the new lane
    // showed empty until the second echo landed (Joseph, 2026-09-27).  Answers
    // whether it was made.
    duplicateLane(row, at, group) {
      if (!this.canAddLanes) return this.$root.message('No room for another lane')

      const lane = this.comp.data?.lanes?.[this.slotAt(row)]
      if (!lane) return false

      const bag = raw(lane)
      if (group == undefined) delete bag.group
      else bag.group = group

      // The copy is selected: by the slot it is about to take, since its row is
      // in an order the component does not hold yet
      const slot = freeSlot(this.comp.data?.lanes ?? [])

      this.clearWrites()
      const done = this.$root.insStrip(this.compID, at,
        {fill: [bag], desc: 'duplicate lane'})
      if (done) this.selSlot = slot

      return done
    },


    // --- picking, reordering, grouping ------------------------------------
    // A press on a label or a band.  Reordering is a UI fact and nothing more:
    // it permutes `order` and leaves every port name, every wire and every
    // buffer exactly where it was (see docs/Lanes.md).  Which it was -- a pick
    // or a drag -- is settled by whether the pointer travels, and Ctrl COPIES
    // what is dragged and TOGGLES what is clicked, as on the grid.  Shift
    // SWEEPS, adding every lane from the press to the pointer.
    onLaneDown(e, row, band) {
      const v = this.$refs.view, gs = this.rowGroups
      const d = this.laneDrag = {row, band, slot: this.slotAt(row),
        group: band ? gs[row] : undefined,
        // How far down its group a group is taken hold of (see leadOf)
        grab: band ? v.ey(e) - v.rows().band(gs.indexOf(gs[row])).y : 0,
        x0: e.clientX, y0: e.clientY, ctrl: ctrlKey(e), shift: extend(e),
        base: new Set(this.pickedSlots), sel: this.selSlot,
        slots: null, gap: null, into: undefined, copy: false}

      e.target.setPointerCapture?.(e.pointerId)
      if (d.shift) this.sweep(d, row)

      // Esc wherever the keyboard is: the label swallows the press, so this
      // editor may not have focus to hear it
      window.addEventListener('keydown', this.onLaneKey, true)
    },


    onLaneMove(e) {
      const d = this.laneDrag
      const v = this.$refs.view
      if (!d || !v) return

      // Which row the pointer is over, as the view that draws the rows counts
      // them.  Worked out here from the row height instead, it assumed the
      // ruler above them was a lane tall -- it is not -- and every drop landed a
      // row short of where it was let go (Joseph, 2026-09-23).
      const y = v.ey(e)
      if (d.shift) return this.sweep(d, v.laneAt(y))

      if (!d.slots) {
        if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_PX) return
        this.liftLanes(d)
      }

      const at = this.dropAt(d, v.ex(e), d.band ? this.leadOf(d, y) : y)
      if (at) Object.assign(d, at)

      // ...and the selection with them: the lane pressed, or its copy, which is
      // shown as the same slot until it is made (see dropCopy)
      this.selSlot = d.slot
    },


    // The drop: what the stack is SHOWING becomes the order, and each lane in
    // hand is in the group it is shown in
    onLaneUp() {
      const d = this.laneDrag
      if (!d) return

      const shown = [...this.order], groups = [...this.rowGroups]
      this.endLaneDrag()

      if (d.shift) return
      if (!d.slots) return this.clickLane(d)
      if (d.copy) return this.dropCopy(d, shown, groups)
      this.dropLanes(d, shown, groups)
    },


    // Esc: the lanes go back where they were, and so do the picks
    onLaneKey(e) {
      if (e.key != 'Escape') return

      e.preventDefault()
      e.stopPropagation()
      this.lanePick = this.laneDrag?.base ?? this.lanePick
      this.selSlot  = this.laneDrag?.sel ?? this.selSlot
      this.endLaneDrag()
    },


    endLaneDrag() {
      this.laneDrag = null
      window.removeEventListener('keydown', this.onLaneKey, true)
    },


    // A click: the lane, or every lane of the group, is what is picked -- or,
    // with Ctrl, goes in or out of the pick
    clickLane(d) {
      const slots = d.band ? this.membersOf(d.group) : [d.slot]

      if (!d.ctrl) {
        this.lanePick = new Set(slots)
        return this.sel = d.row
      }

      const next = new Set(this.pickedSlots)
      const had  = slots.every(s => next.has(s))

      for (const s of slots)
        if (had) next.delete(s)
        else next.add(s)

      if (!next.size) return               // something is always picked

      this.lanePick = next
      this.sel      = had ? this.order.findIndex(s => next.has(s)) : d.row
    },


    // Every lane from the press to `row` added to what was picked before it,
    // and a band's whole group
    sweep(d, row) {
      const lo    = Math.min(d.row, row), hi = Math.max(d.row, row)
      const slots = this.order.slice(lo, hi + 1)
      if (d.band) slots.push(...this.membersOf(d.group))

      this.lanePick = new Set([...d.base, ...slots])
      this.sel      = row
    },


    // The press has travelled: what is in hand.  A band carries its group; a
    // Ctrl-drag a copy of the lane pressed; anything else every lane picked,
    // or the one pressed where it is not among them.  They start where they
    // were, the first of them marking the place.
    liftLanes(d) {
      if (d.band) d.slots = this.membersOf(d.group)
      else if (d.ctrl) {
        d.copy  = true
        d.slots = [d.slot]
      } else {
        if (!this.pickedSlots.has(d.slot)) {
          this.lanePick = new Set([d.slot])
          this.sel      = d.row
        }
        d.slots = this.savedOrder.filter(s => this.pickedSlots.has(s))
      }

      const rest = this.restOf(d)
      const g    = d.band ? d.group : this.groupOf(d.slot)

      d.gap  = this.savedOrder.indexOf(d.slots[0])
      d.into = d.band || d.copy || this.fits(rest, d.gap, g) ? g : undefined
    },


    // Where a group in hand is led from, for a pointer at `y`: whichever edge
    // of it the pointer is pulling it toward, where that would be if the group
    // went with the pointer from where it was taken hold of.  From the pointer
    // itself, a group taken by its band went nowhere until it had been dragged
    // its own height down (Joseph, 2026-09-29).
    leadOf(d, y) {
      const R   = this.$refs.view.rows()
      const top = R.band(d.gap).y
      const end = R.row(d.gap + d.slots.length - 1)
      const at  = y - d.grab

      return at < top ? at : at + end.y + end.h - top
    },


    // What is left of the stack with the lanes in hand taken out -- all of it
    // for a copy, whose original stays -- as a new array
    restOf(d) {
      return d.copy ? [...this.savedOrder]
        : this.savedOrder.filter(s => !d.slots.includes(s))
    },


    // Whether row `i` of what is shown is one of the lanes in hand
    inHand(d, i) {return d.gap <= i && i < d.gap + d.slots.length},


    // A slot's group, where it names one there is
    groupOf(slot) {
      const g = this.comp.data?.lanes?.[slot]?.group
      return this.groups[g] ? g : undefined
    },


    // The lanes of group `g`, by slot, in order
    membersOf(g) {return this.savedOrder.filter(s => this.groupOf(s) == g)},


    // Whether lanes put at `gap` in `rest` can be in group `g`: next to one of
    // its lanes, or where none of its lanes is left behind -- the lanes in hand
    // being all of it
    fits(rest, gap, g) {
      if (g == undefined) return false

      const is = s => this.groupOf(s) == g
      return is(rest[gap - 1]) || is(rest[gap]) || !rest.some(is)
    },


    // Where the lanes in hand would land for a pointer at `x, y` on the view,
    // as {gap, into}: the gap in what is left of the stack, and the group they
    // would be in.  Null where they stay as they are.
    //
    // Above a row's middle is before it and below is after, but a GROUP'S
    // edges are two places at one gap: over its band is before it, and under
    // its band is in it.  At its END the pointer's x decides -- left of the
    // indent is out of it -- since nothing else can tell the two apart.  A
    // folded group is never dropped into, and a group dragged over another
    // goes before it above that one's middle and after it below.
    dropAt(d, x, y) {
      const R    = this.$refs.view.rows()
      const rest = this.restOf(d)
      const n    = d.slots.length
      const r    = R.at(y)
      const grp  = s => this.groupOf(s)
      const open = g => g != undefined && !this.groups[g].folded
      const join = FOLD_W <= x
      const band = R.bandAt(y) == r
      const box  = band ? R.band(r) : R.row(r)
      const low  = box.y + box.h / 2 < y

      // Over the lanes in hand: they stay, but at the end of a group the x
      // still says whether they are in it.  Shown FIRST in a group they are
      // under its band, which is in it -- and the band's top half is above
      // it.  Read as the lanes, a lane coming up from below was put straight
      // into the group above, and could not get past the band at all (Joseph,
      // 2026-09-29).
      if (this.inHand(d, r)) {
        if (band) return d.band || low ? null : {gap: d.gap, into: undefined}

        const ga = grp(rest[d.gap - 1]), gb = grp(rest[d.gap])
        if (d.band || !open(ga) || ga == gb || d.into != undefined &&
          d.into == gb) return null
        return {into: join ? ga : undefined}
      }

      const k = r < d.gap ? r : r - n
      const g = grp(rest[k])
      let at

      if (band && !low) at = {gap: k, into: undefined}
      else if (band && !open(g))
        at = {gap: k + rest.filter(s => grp(s) == g).length, into: undefined}
      else if (band) at = {gap: k, into: g}
      else if (!low) {
        const ga = grp(rest[k - 1])
        at = {gap: k, into: g ?? (open(ga) && join ? ga : undefined)}
      } else {
        const gb = grp(rest[k + 1])
        at = {gap: k + 1, into: g != undefined && (gb == g || join) ? g : undefined}
      }

      if (!d.band) return at
      if (at.into == undefined) return {gap: at.gap, into: d.group}

      // A whole group goes between groups, never into one: to the side of its
      // middle the pointer is on.  Always before it, dragging one down into
      // another left it where it was until the pointer was past all of that
      // one, and then it jumped the lot (Joseph, 2026-09-29).
      const i0  = rest.findIndex(s => grp(s) == at.into)
      const m   = rest.filter(s => grp(s) == at.into).length
      const row = j => j < d.gap ? j : j + n          // a row of `rest`, shown
      const top = (R.band(row(i0)) ?? R.row(row(i0))).y
      const end = R.row(row(i0 + m - 1))

      return {gap: y < (top + end.y + end.h) / 2 ? i0 : i0 + m, into: d.group}
    },


    // A move: the order the stack shows, each lane carried into the group it
    // was let go in or out of every one, and a group it left with no lanes
    // gone -- one step
    dropLanes(d, shown, groups) {
      const patch = [], inverse = []
      this.moveOps(patch, inverse, shown, d.band ? [] : d.slots, d.into)

      this.selSlot = d.slot
      if (!patch.length) return

      this.pendOrder = {order: shown, groups, was: this.layoutKey}
      this.hostEdit(patch, inverse,
        d.band ? 'move group' : 1 < d.slots.length ? 'move lanes' : 'move lane')
    },


    // ...and a copy, held until the lane comes back, as a move's is
    dropCopy(d, shown, groups) {
      const was = this.layoutKey
      if (this.duplicateLane(d.row, d.gap, d.into))
        this.pendOrder = {order: shown, groups, was}
    },


    // How lane i's clip is addressed, and where it lives.  One descriptor, used
    // for reading, for patching and for handing to mediaHolder, so the three
    // cannot address different things (see uiElement.elPath).
    // What the view calls entry `i`: which lane it is on and which clip it is.
    // Every event out of LaneStack names an ENTRY, and everything here works in
    // those two (see laneSpecs).
    entry(i)  {return this.laneSpecs[i] ?? {lane: 0, at: 0}},


    // `at` is the clip's place in the lane SORTED, which is how everything here
    // counts them; the index is its place in the list as stored, found by the
    // clip itself, so the two cannot address different clips
    clipUI(lane, at = 0) {
      const slot = this.slotAt(lane)
      const c    = this.laneClips[lane]?.[at]
      const k    = c ? (this.comp.data?.lanes?.[slot]?.clips ?? []).indexOf(c) : -1

      return {data: ['lanes', slot, 'clips'], index: 0 <= k ? k : at}
    },

    // What clip `at` on row `lane` is called: its id, or -- for one with none
    // yet, out of a library entry older than ids -- its place, as a string no
    // id can be (see engine/clips.withIds)
    clipId(lane, at) {
      return this.laneClips[lane]?.[at]?.id ?? `@${this.slotAt(lane)}:${at}`
    },

    // ...and which entry of the view a clip is, by its id, or -1
    entryAt(id) {return this.laneSpecs.findIndex(e => e.id == id)},
    clip(lane, at = 0)   {return elValue(this.comp, this.clipUI(lane, at))},
    lanePath(i, at = 0)  {return elDataPath(this.comp, this.clipUI(i, at))},


    // Which lane row `i` IS, and where its clips live.  Every path into the
    // component's data goes through these two, so the shape is stated once.
    slotAt(i)  {return this.order[i] ?? 0},
    clipsAt(i) {return ['data', 'lanes', this.slotAt(i), 'clips']},


    // A clip's bag, detached from Vue's proxies so it can go to the worker.
    // Undefined on a lane that has never been drawn on.
    bag(i, k = 0) {
      const key  = this.clipId(i, k)
      const pend = this.wrote.get(key)
      const now  = this.clip(i, k)

      // What was WRITTEN, until the config catches up with it.  An edit is
      // applied through the worker and the config holds the previous value for
      // a frame or more -- so a second edit made before the echo landed
      // captured an inverse from the state BEFORE the first one, and undoing it
      // undid them both (Joseph, 2026-09-19; the same trap as ui/editor/echo.js).
      //
      // Retired as soon as the config MOVES OFF what it held when the write
      // went out -- not when it matches what was written.  Matching is the
      // fragile test: a value that comes back with its keys in another order,
      // or normalized anywhere on the way, never compares equal, and the
      // pending value would then be handed out forever (Joseph, 2026-09-19).
      if (pend) {
        if (JSON.stringify(now ?? null) != pend.was) this.wrote.delete(key)
        else return JSON.parse(pend.val)
      }

      return now == undefined ? undefined : raw(now)
    },


    // Every write of a whole lane retires the lot: a clip list that was
    // replaced says nothing about which entry any pending value belonged to.
    noteWrite(i, k, value) {
      this.wrote.set(this.clipId(i, k),
        {was: JSON.stringify(this.clip(i, k) ?? null), val: JSON.stringify(value)})
    },
    clearWrites() {this.wrote.clear()},


    // A loaded curve names the CLIP it lands in.  A lane of them is unreadable
    // without names, and the file's own is the only name a curve has -- the
    // contents hold none (see mediaSave.SAVABLE.Curve).
    //
    // It overwrites a name already there: the clip now holds a different curve,
    // so a name describing the old one would be worse than none.
    //
    // The clip's, not the lane's: a lane holds several and the label beside it
    // names the LANE, which is a different thing and not the file's to say.
    mediaAlso(ui, uri, patch, inverse) {
      if (!uri) return

      // Read through the element, which names its lane by SLOT: `clip()`
      // takes a row
      const name = stemName(parse(uri).path)
      const prev = elValue(this.comp, ui)?.name

      if (!name || name === prev) return

      const to = [...elDataPath(this.comp, ui), 'name']
      patch.push(['set', to, name])
      inverse.push(prev === undefined ? ['del', to] : ['set', to, prev])
    },


    // A lane's own voices setting, the default where it has none
    voicesOf(i) {return this.comp.data?.lanes?.[this.slotAt(i)]?.voices ?? VOICES},


    // Blank and unset are the same lane name, null and unset the same color,
    // and unset the default voices, so none of them is an edit (see editLane).
    // Whatever changed, as one.
    setLane(i, {name, color, voices}) {
      const at  = ['data', 'lanes', this.slotAt(i)]
      const was = {name: this.label(i), color: this.laneColors[i] ?? null,
        voices: this.comp.data?.lanes?.[this.slotAt(i)]?.voices}
      const patch = [], inverse = []

      if (was.name !== (name ?? '')) {
        patch.push(['set', [...at, 'name'], name])
        inverse.push(['set', [...at, 'name'], was.name])
      }
      if (was.color !== color) {
        patch.push(setOp([...at, 'color'], color))
        inverse.push(setOp([...at, 'color'], was.color))
      }
      if (voices != undefined && voices != (was.voices ?? VOICES)) {
        patch.push(['set', [...at, 'voices'], voices])
        inverse.push(setOp([...at, 'voices'], was.voices))
      }

      if (patch.length) this.hostEdit(patch, inverse, 'edit lane')
    },


    // Committed edit of one clip, as what changed in it (see Patch.diff): a
    // phase slid is its `off`, not the whole clip.  One a lane never drawn on
    // has not got yet is laid down whole.  Against the clip as last WRITTEN,
    // which is where the edit lands (see bag).
    laneSet(i, next, desc, k = 0) {
      const at    = this.lanePath(i, k)
      const prev  = this.bag(i, k)
      const patch = Patch.diff(at, prev, raw(next))
      if (!patch.length) return

      this.noteWrite(i, k, next)
      this.hostEdit(patch, [['set', at, prev]], desc)
    },


    // Every lane one gesture touched, as ONE undo step -- which is the thing a
    // canvas per lane could not do: the lanes had no way to know they were part
    // of the same gesture, so a band select across four of them and a Delete was
    // four steps to undo.
    //
    // Drawing on an empty lane is what MAKES its clip, and the clip is what
    // carries the length from then on: the song's own never touches it again
    // (see docs/Automation_Clips.md).
    //
    // The whole clip, as the previews sent it: the worker holds the drag's
    // last shape and not the start.  What it undoes to is the points the view
    // had settled on, which counts an edit still on its way through the
    // worker, where the config may not yet (see ui/lanes/LaneStack.settled).
    onChange(list, desc) {
      const patch = [], inverse = []

      // What the gestures hand back is as the lane DRAWS it, which the kind
      // turns into what the clip stores (see ClipUI.stored)
      for (const {lane: i, key, items, prev: was} of list) {
        const e    = this.entry(i)
        const at   = this.lanePath(e.lane, e.at)
        const prev = this.bag(e.lane, e.at)
        const clip = {...this.newClip(), ...prev}
        const kept = uiOf(clip.kind).stored(clip, items)

        patch.push(['set', at, {...clip, [key]: kept}])
        inverse.push(['set', at, prev && {...prev,
          [key]: was ? uiOf(prev.kind).stored(prev, was) : prev[key]}])
      }

      this.hostEdit(patch, inverse,
        desc ?? `edit lane${1 < list.length ? 's' : ''}`)
    },


    // What a lane's first clip is before anything has been drawn on it: the
    // whole song, from its start.  Which is exactly what a lane WAS, so nothing
    // about drawing on an empty lane has changed (see docs/Automation_Clips.md).
    newClip() {
      const bars = Math.max(MIN_LEN, Math.min(this.songBars, MAX_BARS))
      return {at: 0, len: bars, points: [{t: 0, v: 0}, {t: bars, v: 0}],
        play: {from: 0, bars}}
    },


    // Live worker-only shape while dragging (no undo entry)
    onPreview(list) {
      this.hostPreview(list.map(({lane: i, key, items}) => {
        const e    = this.entry(i)
        const clip = this.bag(e.lane, e.at)
        return ['set', this.lanePath(e.lane, e.at),
          {...clip, [key]: uiOf(clip?.kind).stored(clip, items)}]
      }))
    },


    // The loop region is the project's, so editing it here is editing it in the
    // toolbar.  Live while dragging; stored once, when it is let go.
    onLoop(r) {this.$root.setLoop(r.start, r.end, this.$root.loop, false)},
    onCommit() {this.$root.setLoop(this.$root.loopStart, this.$root.loopEnd)},


    // What the timeline across the top was asked (see ui/editor/timeline.js)
    onRuler(name, v) {
      if (name == 'seek') this.$root.seek(v)
      else if (name == 'play') this.$root.playFrom(v)
      else if (name == 'loop') this.onLoop(v)
      else if (name == 'commit') this.onCommit()
      else if (name == 'view') this.zoomTo(v.at, v.f, v.span)
      else if (name == 'hover') {
        this.hoverPos = v
        this.hoverV   = null
      }
    },


    // An editor pref on the component: how tall the lanes are and whether the
    // grid snaps say how the stack is WORKED ON and nothing about the curves in
    // it, so they persist without an undo entry (see ui/editHost.js)
    setPref(key, value, desc = key) {
      this.hostSetAt(['data', key], value, this.comp.data?.[key], desc)
    },


    setSnap(on) {this.setPref('snap', on)},
    setTool(id) {this.setPref('tool', id, 'tool')},


    // 1-5 pick a tool wherever this editor has the keyboard, exactly as they do
    // on the roll -- then everything else this editor answers (see
    // ui/editorKeys.onKeys, which this wraps rather than replaces).
    onLaneKeys(e) {
      const i    = +e.key - 1
      const bare = !ctrlKey(e) && !e.altKey && !typing(e.target)

      if (0 <= i && i < CLIP_MODES.length && !ctrlKey(e) && !typing(e.target)) {
        e.preventDefault()
        return this.setTool(CLIP_MODES[i].id)
      }

      // What is carried is let go of (see carry), and the clips picked go a
      // grid step either way -- a bar with Shift
      const dir = {ArrowLeft: -1, ArrowRight: 1}[e.key]
      const own = e.key == 'Escape' ? !!this.ghost : dir && this.picked.length

      if (bare && own) {
        e.preventDefault()
        e.stopPropagation()
        if (dir) return this.nudgeClips(dir, e.shiftKey)
        return this.ghost = this.putGhost = null
      }

      this.onKeys(e)
    },


    // The picked clips a grid step along, or a whole bar, as a drag moves
    // them -- none of them before the start
    nudgeClips(dir, bar) {
      const first = Math.min(...this.pairsOf(this.picked)
        .map(({lane, at}) => this.laneClips[lane][at].at))
      const by    = bar ? 1 : this.snapBeats / this.barBeats
      const step  = Math.max(dir * by, -first)

      if (step) this.onClipGroup({group: this.picked,
        dn: step * this.per / spanOf(this.view)})
    },


    // What the clip SHOWS, made the whole of its curve: the repeats baked in
    // and the trimmed-off ends thrown away (see engine/clips.chopTo).  It
    // cannot change a note of what the lane plays, which is what makes it safe
    // to offer at all.
    chopClip(entry) {
      const e    = this.entry(entry)
      const prev = this.bag(e.lane, e.at)
      if (!prev) return

      // Nothing to do is nothing DONE: a clip already showing its whole curve
      // would otherwise push a step that undoes to itself, and an undo that
      // changes nothing reads as one that skipped (Joseph, 2026-09-19).
      const next = chopTo(prev, this.barBeats)
      if (JSON.stringify(next) == JSON.stringify(prev))
        return this.$root.message('Nothing to chop')

      this.laneSet(e.lane, next, 'chop clip', e.at)
    },


    // Every picked clip one time round of its play loop, from the top (see
    // engine/clips.fitClip) -- as ONE step across every lane it touches.  A
    // clip that grows goes over what it grows onto (see engine/clips.insert).
    fitClips(entry) {
      const byLane = new Map()

      for (const i of this.pickedOr(entry)) {
        const {lane, at} = this.entry(i)
        byLane.set(lane, [...(byLane.get(lane) ?? []), at])
      }

      const ops = new Map()

      for (const [lane, ats] of byLane) {
        const list = this.laneClips[lane] ?? []
        const fit  = ats.map(k => fitClip(list[k], this.barBeats))
          .sort((a, b) => a.at - b.at)
        let next   = list.filter((c, k) => !ats.includes(k))

        for (const c of fit) next = insert(next, c)
        ops.set(lane, next)
      }

      // Nothing to do is nothing done, as for Chop
      if (!this.editClips(ops, 'fit clips')) this.$root.message('Already fits')
    },


    // A splitting cut, which is the one clip verb with nowhere else to live:
    // the piece to the right keeps its phase, exactly as a drop into the middle
    // of a clip leaves it (see engine/clips.place)
    cutClip(entry, at) {
      const e    = this.entry(entry)
      const list = this.laneClips[e.lane]
      const was  = list[e.at]
      const b    = this.atBars(at)

      if (!was || b <= was.at + MIN_LEN || clipEnd(was) - MIN_LEN <= b) return

      const next = [...list.slice(0, e.at),
        trimTo(was, was.at, b), trimTo(was, b, clipEnd(was)),
        ...list.slice(e.at + 1)].filter(Boolean)

      this.editClips([[e.lane, next]], 'cut clip')
    },


    // Vertical zoom, `dir` notches up or down, held at `y` px down the lanes on
    // show: what is under it stays under it.  The height moves at once so the
    // wheel feels live, and one edit lands when it settles -- otherwise a single
    // gesture would fill the undo stack with a step per notch.
    zoom(dir, y = 0) {
      const was = this.laneH
      const h   = clampH(Math.round(dir < 0 ? was / STEP : was * STEP))
      if (h == was) return

      this.zoomH = h
      this.scrollTo(this.rescroll(this.scrollTop + y, was, h) - y)
      clearTimeout(this._zoomT)

      this._zoomT = setTimeout(() => {
        this._zoomT = null
        if (h == this.storedH) this.zoomH = null
        else this.setPref('laneH', h, 'lane height')
      }, 350)
    },


    // Where `at` px down the stack is with lanes `h` tall instead of `was`: as
    // far through the same row
    rescroll(at, was, h) {
      const [a, b] = [was, h].map(x =>
        Rows.layout(this.sizesAt(x), x, gapFor(x)).tops)
      let i = 0
      while (i < a.length - 2 && a[i + 1] <= at) i++

      const f = a[i + 1] - a[i] ? (at - a[i]) / (a[i + 1] - a[i]) : 0
      return b[i] + f * (b[i + 1] - b[i])
    },


    // How tall the whole stack is with lanes `h` tall, and the button under it
    // that adds another
    stackAt(h) {
      return Rows.layout(this.sizesAt(h), h, gapFor(h)).tops.at(-1) + ADD_H
    },


    // How tall each row is with lanes `h` tall: a folded lane is its clips'
    // headers, a folded group's lanes are not drawn at all, and a group's first
    // lane has the group's band over it (see Rows.layout).  `open`
    // for a row that is lane-tall.
    sizesAt(h) {
      const gs    = this.rowGroups
      const lanes = this.comp.data?.lanes ?? []

      return this.order.map((s, i) => {
        const G    = this.groups[gs[i]]
        const open = !G?.folded && !lanes[s]?.folded

        return {h: G?.folded ? 0 : open ? h : FOLD_H, open,
          head: G && gs[i - 1] != gs[i] ? BAND_H : 0}
      })
    },


    // The lanes scrolled to `top`, held to the stack: the canvas draws the rows
    // from this (see ui/lanes/LaneStack, `scrollTop`)
    scrollTo(top) {
      this.scrollTop = clamp(top, 0, Math.max(0, this.stackH - this.viewH))
    },


    zoomOut() {this.zoom(-1)},
    zoomIn()  {this.zoom(1)},


    // Where a pointer is on the timeline, in the song's own unit.  Measured off
    // the canvas -- but over its TIMELINE and from where that STARTS: the box
    // takes in the labels, and a lane's pad at either end, so mapping over it
    // would both offset every position and stretch it by the pads.
    atX(e) {
      const r = this.$refs.box.getBoundingClientRect()
      return posOf(this.view,
        clamp(e.clientX - r.left - GUTTER - RIM, 0, this.width), this.width)
    },


    // The window on the timeline.  Only the span is settled here; where it ends
    // up is the view's business, which is what keeps the two in step when the
    // song moves under them (see view).
    setWin(start, end) {
      const span = clamp(end - start, this.minSpan, this.total)
      this.win   = {start, end: start + span}

      this.keepView()
    },


    // How the stack is being LOOKED at, kept so the panel opens where it was
    // left: the slice of the timeline on show, and how far down the lanes are
    // scrolled.  An editor PREF -- it says nothing about what is in the stack,
    // so it never reaches the undo stack (see setPref, ui/editHost.js).
    //
    // Debounced, since a pan writes on every frame, and FLUSHED on the way out.
    // The timer was CLEARED on unmount instead, so panning and then opening a
    // clip -- which is exactly what swaps this panel out -- threw the position
    // away every time (Joseph, 2026-09-21).
    keepView() {
      clearTimeout(this._winT)
      this._winT = setTimeout(() => this.saveView(), 400)
    },


    saveView() {
      clearTimeout(this._winT)
      this._winT = null

      // ...and none, where Fit took it away: skipped, the one stored came back
      // on the way in
      if (this.win || this.comp.data?.win) this.setPref('win',
        this.win && {start: this.win.start, end: this.win.end}, 'zoom')

      this.setPref('scrollTop', Math.round(this.scrollTop), 'scroll')
    },


    // A press on one of the scrollbars the view draws (see scrollBars)
    onBar({axis, start}) {
      if (axis == 'h') this.setWin(start, start + spanOf(this.view))
      else {
        this.scrollTo(start)
        this.keepView()
      }
    },


    // Ctrl-wheel zooms the timeline at the pointer and Ctrl-Shift-wheel the lane
    // height; Shift-wheel pans, and a plain wheel scrolls the stack.  The piano
    // roll reads the same way: Ctrl zooms, Shift moves.
    onWheel(e) {
      const act  = wheelAct(e)
      const zoom = act == 'zoom' || act == 'zoomY'
      if (act == 'value') return
      e.preventDefault()

      if (act == 'scroll') {
        this.scrollTo(this.scrollTop + wheelPx(e))
        return this.keepView()
      }

      if (act == 'zoomY') {
        const y = e.clientY - this.$refs.grid.getBoundingClientRect().top - RULER
        return this.zoom(wheelPx(e) < 0 ? 1 : -1, clamp(y, 0, this.viewH))
      }

      const v    = this.view
      const span = spanOf(v)
      const d    = wheelPx(e)

      if (!zoom) {
        const by = d / NOTCH * span * PAN
        return this.setWin(v.start + by, v.end + by)
      }

      // Held at the pointer: what is under it stays under it, which is what
      // makes zooming in on something feel like zooming in on it
      const at = this.atX(e)
      this.zoomTo(at, (at - v.start) / span, span * Math.exp(d * ZOOM))
    },


    // A window `span` wide with `at` `f` of the way across it.  The span is
    // clamped first, so a zoom held at its limit does not slide off `at`.
    zoomTo(at, f, span) {
      span = clamp(span, this.minSpan, this.total)
      this.setWin(at - f * span, at + (1 - f) * span)
    },


    // Middle-drag pans the timeline from anywhere in the grid, as it does on
    // every other surface with a view to move (see docs/Mouse_Input.md).  It
    // was the scroll bar or Shift-wheel and nothing else.
    onGridDown(e) {
      if (!isPan(e)) return
      e.preventDefault()
      e.stopPropagation()

      this.pan = {x: e.clientX, start: this.view.start}
      this.$refs.grid.setPointerCapture(e.pointerId)
      this.panID = e.pointerId
    },


    onGridMove(e) {
      const p = this.pan
      if (!p) return

      const r  = this.$refs.grid.getBoundingClientRect()
      const by = (p.x - e.clientX) / Math.max(1, r.width) * spanOf(this.view)
      const at = Math.max(0, p.start + by)

      this.setWin(at, at + spanOf(this.view))
    },


    onGridUp() {
      if (!this.pan) return
      const el = this.$refs.grid
      if (this.panID != null && el?.hasPointerCapture?.(this.panID))
        el.releasePointerCapture(this.panID)
      this.pan = this.panID = null
    },


    // Both axes to the viewport: the Lanes from its start to its last clip's
    // end, and every lane at once
    fit() {
      this.win = null
      this.keepView()
      // ...the tallest lanes whose stack, what is folded and every gap
      // included, is no taller than the view.  Searched for rather than solved,
      // the gap moving with the height (see gapFor).  Not a whole pixel: one
      // more on every lane overshot, and the stack fell short by up to a pixel
      // a lane (Joseph, 2026-10-01).
      let lo = MIN_H, hi = MAX_H
      if (this.stackAt(hi) <= this.viewH) lo = hi

      for (let k = 0; k < 24 && lo < hi; k++) {
        const h = (lo + hi) / 2
        if (this.stackAt(h) <= this.viewH) lo = h
        else hi = h
      }

      this.setPref('laneH', Math.floor(lo * 100) / 100, 'fit lanes')
    },


    // A clip emptied the way its kind empties one, where it is (see
    // ClipUI.clear).  Not offered where that means nothing.
    clearClip(entry) {
      const e    = this.entry(entry)
      const was  = this.bag(e.lane, e.at)
      const next = was && uiOf(was.kind).clear(was)
      if (!next) return

      const at = this.lanePath(e.lane, e.at)
      this.hostEdit([['set', at, next]], [['set', at, was]], 'clear clip')
    },


    // Lanes out of the stack -- the one asked of, or every one picked -- their
    // wires with them, through the grid for the same reason a lane goes IN
    // through it (see addLane, Grid.delStrip).  Only their own wires: every
    // other lane keeps its ports, since a lane is named by the slot it holds for
    // life (see strips.stripWire).  One step, however many there are, and a
    // group left with none of its lanes goes too (see audio/Lanes.stripData).
    //
    // There were two of these.  The second silently replaced the first, so the
    // grip's right-click -- which passed the row it was on -- deleted whatever
    // lane happened to be SELECTED instead.
    //
    // `rows` are as the stack SHOWS them, which a drop not yet echoed back can
    // still differ from what the component holds -- and the delete is applied
    // to that.  So they go over as the lanes they are, rowed in its order.
    delLanes(rows) {
      if (this.lanes <= rows.length) return this.$root.message('The last lane stays')

      const held = this.savedOrder
      const at   = rows.map(r => held.indexOf(this.slotAt(r))).filter(r => 0 <= r)

      this.clearWrites()
      if (this.$root.delStrip(this.compID, at)) this.lanePick = new Set
    },


    // --- groups --------------------------------------------------------------
    // A group is its lanes next to each other and an entry in `groups` (see
    // engine/laneGroups.js).  Everything here writes both, as one step.

    // The lanes picked made a group, named and colored as it is made: next to
    // each other where the first of them was, out of any group they were in,
    // and never splitting one they were not in.  Its color, if it has one, is
    // theirs.
    async groupLanes(row) {
      const data  = this.comp.data
      const slots = this.rowsOr(row).map(r => this.slotAt(r))
      let id = 1
      while (data.groups?.[id]) id++

      const got = await this.$root.prompt({title: 'Group lanes', label: 'Name',
        value: `Group ${id}`, color: '', palette: T.palette})
      if (!got) return

      const was  = this.savedOrder
      const rest = was.filter(s => !slots.includes(s))
      const same = k => this.groupOf(rest[k - 1]) != undefined &&
        this.groupOf(rest[k - 1]) == this.groupOf(rest[k])
      let gap = was.indexOf(slots[0])
      while (gap < rest.length && same(gap)) gap++

      const next = [...rest]
      next.splice(gap, 0, ...slots)

      // A color chosen is theirs too; none leaves them the colors they have
      const [patch, inverse] = got.color ? this.colorOps(slots, got.color)
        : [[], []]
      const group = {name: got.value, ...(got.color ? {color: got.color} : {})}

      // ...into `groups`, or AS it for the first: a patch cannot set a key of
      // something that is not there
      const at = data.groups ? ['data', 'groups', id] : ['data', 'groups']
      patch.push(['set', at, data.groups ? group : {[id]: group}])
      inverse.push(['del', at])
      this.moveOps(patch, inverse, next, slots, id)

      this.hostEdit(patch, inverse, 'group lanes')
    },


    // The lanes picked, or the one asked of, out of their groups: after what is
    // left of each, so that stays together
    leaveGroup(row) {
      const out = new Set(this.rowsOr(row).map(r => this.slotAt(r))
        .filter(s => this.groupOf(s) != undefined))
      if (!out.size) return

      const was  = this.savedOrder
      const g    = s => this.groupOf(s)
      const next = []

      for (const s of was) {
        const left = was.filter(t => !out.has(t) && g(t) == g(s))
        if (out.has(s) && left.length) continue

        next.push(s)
        if (!out.has(s) && g(s) != undefined && left.at(-1) == s)
          next.push(...was.filter(t => out.has(t) && g(t) == g(s)))
      }

      const patch = [], inverse = []
      this.moveOps(patch, inverse, next, [...out], undefined)
      this.hostEdit(patch, inverse, 'remove from group')
    },


    // The ops that take the stack to order `next` with lanes `slots` in group
    // `into` (or none), and drop any group that leaves with no lanes -- onto
    // `patch` and `inverse`
    moveOps(patch, inverse, next, slots, into) {
      const data  = this.comp.data
      const lanes = data.lanes
      const was   = this.savedOrder

      if (next.join() != was.join()) {
        patch.push(['set', ['data', 'order'], next])
        inverse.push(['set', ['data', 'order'], [...was]])
      }

      for (const s of slots) {
        const had = lanes[s]?.group
        if (had == into) continue

        const at = ['data', 'lanes', s, 'group']
        patch.push(setOp(at, into))
        inverse.push(setOp(at, had))
      }

      const left = new Set(was.map(s =>
        String(slots.includes(s) ? into : lanes[s]?.group)))

      for (const g of Object.keys(data.groups ?? {}))
        if (!left.has(g)) {
          patch.push(['del', ['data', 'groups', g]])
          inverse.push(['set', ['data', 'groups', g], raw(data.groups[g])])
        }
    },


    // A group switched on or off.  Its own flag: each lane in it keeps its own
    // too, so switching the group back on leaves them as they were.
    toggleGroup(g) {
      const path = ['data', 'groups', g, 'disabled']
      const off  = !!this.groups[g]?.disabled

      this.hostEdit([['set', path, !off]], [['set', path, off]],
        off ? 'enable group' : 'disable group')
    },


    // A group's name and color, and the color written to every lane in it
    async editGroup(g) {
      const G   = this.groups[g]
      const got = G && await this.$root.prompt({title: 'Edit group',
        label: 'Name', value: G.name ?? '', color: G.color ?? '',
        palette: T.palette})
      if (!got) return

      const at = ['data', 'groups', g]
      const [patch, inverse] = this.colorOps(this.membersOf(g), got.color)

      if (got.value != G.name) {
        patch.push(['set', [...at, 'name'], got.value])
        inverse.push(setOp([...at, 'name'], G.name))
      }
      if (got.color != (G.color ?? null)) {
        patch.push(setOp([...at, 'color'], got.color))
        inverse.push(setOp([...at, 'color'], G.color))
      }

      if (patch.length) this.hostEdit(patch, inverse, 'edit group')
    },


    // The group gone and its lanes left where they are, in none
    ungroup(g) {
      const patch = [], inverse = []
      this.moveOps(patch, inverse, this.savedOrder, this.membersOf(g), undefined)
      this.hostEdit(patch, inverse, 'ungroup')
    },


    // ...and gone with its lanes
    delGroup(g) {
      const slots = this.membersOf(g)
      this.delLanes(this.order.flatMap((s, i) => slots.includes(s) ? [i] : []))
    },


    // What a library curve replaces on the selected lane (see mediaHolder).  A
    // file that says how long it is keeps its own length; one that does not was
    // drawn over a whole song, so the song here is the length its points cover.
    // What a library file becomes on a lane.  The KIND decides -- which kind a
    // file of that media is, and what payload it makes of it -- so there is no
    // switch here and adding a kind needs no change to this at all (see
    // ClipUI.read, engine/kinds/).
    // `into` is whether it goes INTO the selected clip or makes a clip of its
    // own.  A drop onto the panel means the selection, as it always has; the
    // toolbar's Open always makes one (see onPickMedia).  Decided by the
    // selection alone, an Open made while a clip was selected handed the ghost
    // a payload with no length, and a bar-long clip went down (Joseph,
    // 2026-09-23).
    async mediaData(uri, into = !!this.bag(this.sel, this.selClip)) {
      const paint = uiForMedia(parse(uri).kind)
      if (!paint) return null

      // The KIND reads its own file -- json, MIDI bytes, or nothing at all for a
      // sample, whose uri is the payload.  Deciding that here is what threw on
      // the first byte of a `.mid` (see ClipUI.read).
      const song = {beats: this.barBeats, bpm: this.$root.bpm}
      const load = await paint.read(uri, song)
      if (!load) return null

      // How long it is, asked of the KIND's UI half: usually the payload says,
      // and a sample's answer is in the file (see ui/kinds/ClipUI.barsOf)
      const kind = KINDS[paint.kind]
      const bars = await paint.barsOf(uri, load, song)
      const of   = kindTag(kind)

      // Into an existing clip: the CONTENT changes and the placement does not.
      // The clip keeps the length it was dragged to, so a shorter file loaded
      // into it repeats rather than moving its edges -- the content as long as
      // the file says (see ClipKind.load).
      //
      // ...unless the file says how long one time round of it is: a sample
      // document carries its loop, and a clip reloaded with one IS one time
      // round of it, from the top.  Kept at its old length it stayed as long as
      // the audio it held before -- the raw file, unedited (Joseph, 2026-09-23).
      if (into)
        return {...of, ...kind.load(load, bars),
          ...(0 < load.play?.bars ? {len: load.play.bars, off: 0} : {})}

      // ...and where there is no clip yet, the file MAKES one -- placement and
      // all, since a payload on its own has nowhere to be (see
      // engine/kinds/index.clipFrom, which is where that shape is stated)
      return clipFrom(paint.kind, load, bars)
    },
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps this editor's own changes while it is being
//- worked in (see ui/editorKeys.js)
.lanes-editor(tabindex="-1", @keydown="onLaneKeys",
  @pointerdown="takeFocus")
  //- Open and Save, then Undo and Redo, then this editor -- the run every panel
  //- toolbar opens with (see ui/PanelFile.vue).  The pair acts on the SELECTED
  //- lane, which is what its tooltips say.
  .lane-bar.panel-bar(v-help)
    //- Save writes the WHOLE stack: what a lane's arrangement is worth keeping
    //- is the arrangement, and one clip is a curve you save from its own menu
    //- Open takes either and tells them apart by the file (see onPickMedia).
    EditorBar(openTitle="Open lane set or clip",
      saveTitle="Save these lanes to the library",
      @open="intoClip = false; browsing = 'open'", @save="saveWhole")
    //- What the left button does, first: it governs every gesture on a lane,
    //- and its place in the list is the digit that picks it (ui/kinds/note/noteTools.js)
    Select.lane-tool(v-help="'part.tool'", :modelValue="tool", :title="toolTip",
      :choices="toolSel.choices", :labels="toolSel.labels",
      :icons="toolSel.icons", :hints="toolSel.hints", iconOnly,
      @update:modelValue="setTool")
    .pb-rule
    button(v-help="'tool.snap'", :class="{on: snap}", @click="setSnap(!snap)",
      title="Snap to the grid (hold Alt to ignore it)")
      .fa.fa-lock
    select.lane-snap(v-help="'part.snap'", :value="snapDiv",
      title="What the snap lands on",
      @change="setPref('snapDiv', $event.target.value, 'snap step')")
      option(v-for="d in snapDivs", :value="d") {{d}}
    .pb-rule
    button.zoom(v-help="'tool.fit'", @click="fit",
      title="Fit every lane to the window")
      ScanSquareIcon(:size="14")
    button.zoom(v-help="'tool.zoom'", @click="zoomOut", :disabled="!canShrink",
      title="Shorter lanes (Ctrl-Shift-wheel)")
      .fa.fa-search-minus
    button.zoom(v-help="'tool.zoom'", @click="zoomIn", :disabled="!canGrow",
      title="Taller lanes (Ctrl-Shift-wheel)")
      .fa.fa-search-plus
    //- What the Draw tool MAKES, while it is the tool.  Driven off the kind
    //- registry, so a kind added there is offered here with no second list to
    //- keep in step (see engine/kinds/index.kindList).
    template(v-if="tool == 'draw'")
      .pb-rule
      select.lane-kind(v-help="'tool.kind'", :value="newKind",
        title="What Draw makes",
        @change="setPref('newKind', $event.target.value)")
        option(v-for="k in kinds", :key="k.kind", :value="k.kind") {{k.label}}
    //- Not a rule: it pushes the readout to the far end
    .lane-sep
    .lane-readout(v-help="'part.readout'") {{readout}}

  //- No row gap: the canvas runs from one plot to the next and paints the space
  //- between them itself, so the rows are as tall as the lane plus it
  .lane-grid(ref="grid", @wheel="onWheel", @pointerdown="onGridDown",
    @pointermove="onGridMove", @pointerup="onGridUp",
    @pointercancel="onGridUp", @lostpointercapture="onGridUp")
    //- ONE canvas for every lane row, labels and all: the labels are its left
    //- margin, drawn from the same scroll as the lanes, so the two cannot come
    //- apart (see `gutter`) -- the timeline across the top, whose head and
    //- cursor are the lanes' own lines, and the scrollbars along the bottom
    //- and the right.  It is the VIEWPORT and not the stack: the rows are drawn
    //- scrolled under it, because a stack a hundred rows deep is taller than
    //- any canvas a browser will give (see ui/lanes/LaneStack.vue).  A label drag
    //- captures the pointer on it, so the drag's moves arrive here.
    .lane-canvas(ref="box", v-help,
      @pointermove="onLaneMove", @pointerup="onLaneUp",
      @lostpointercapture="onLaneUp")
      LaneStack(ref="view", :lanes="laneSpecs", :rowCount="lanes",
        :offRows="offRows", :gutter="gutter", :tool="tool",
        :margins="margins", :rowH="laneH", :rowSizes="rowSizes",
        :gap="gap", :scrollTop="scrollTop", :scroll="scrollBars",
        @scroll="onBar", :snap="snap", :snapBeats="snapBeats",
        :barBeats="barBeats", :gridLines="gridLines", :loop="loopWin",
        :cursor="cursorAt", :head="headAt",
        :ruler="rulerOf", :readout="rulerRead", @ruler="onRuler",
        @pick="onPick", @hover="onHover", :clipSnap="clipSnap",
        @clip="onClip", @clips="onClips", @newclip="onNewClip", @menu="onMenu",
        @openclip="openClip", @gutter="onGutter", @help="onViewHelp",
        :ghost="ghostShown", @drop="onDrop", :minAt="barsAt(0)",
        @preview="onPreview", @change="onChange", :mediaKinds="dropKinds",
        @media="onMedia", @dragging="onDragging")

  //- Titled for what it is ON: a clip, or the lane under the pointer
  PopupMenu(v-if="menuOn", ref="menu",
    :label="menuTitle", :menu="clipMenu()",
    @select="onMenuPick")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", :format="mediaFormat", :doc="mediaDoc",
    :formats="mediaFormats", @pick="onPickMedia",
    @save="bouncing ? finishBounce($event) : onSaveMedia($event)",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
// A tab of the bottom panel: the toolbar, the lane stack, and the timeline's own
// scroll bar under it
.lanes-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  outline none                    // focused for Ctrl-Z, not to be drawn round

  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .lane-bar
    gap 6px
    padding 4px 8px
    border-bottom 1px solid var(--bar-edge)

    // Beside the snap button, being what it snaps TO
    .lane-snap
      flex none
      background var(--button)
      color var(--bar-ink)
      border 1px solid var(--button-edge)
      border-radius 3px
      padding 2px 4px
      font-size 12px

    // A lane's length, in bars.  Next to Reset lane, since both are the
    // selected lane's rather than the stack's.
    .lane-bars
      display flex
      align-items center
      gap 4px
      color var(--bar-label)
      font-size 12px

      input
        width 5em
        background var(--button)
        color var(--bar-ink)
        border 1px solid var(--button-edge)
        border-radius 3px
        padding 2px 4px
        font-size 12px
        text-align left           // Input.vue's own rule right-aligns it

    // The gap that pushes the readout to the far end, not a rule (see .pb-rule)
    .lane-sep
      flex 1

    .lane-readout
      font-family monospace
      font-size 11px
      color var(--bar-label)

  // One column of labels and one of lanes, so every lane and the ruler above
  // them land on exactly the same x
  // The viewport: one canvas filling it, the rows scrolled under it
  .lane-grid
    flex 1
    min-height 0
    position relative
    overflow hidden
    background var(--canvas-bg)     // under the last lane, and nowhere else

  .lane-kind
    background var(--field)
    color var(--bar-ink)
    border 1px solid var(--field-edge)
    border-radius 2px
    font-size 11px
    padding 1px 2px

  // One canvas over the timeline and every lane row, pinned while the rows
  // scroll past under it (see the template).  The line between two lanes is
  // drawn ON it, since there is no longer an element per lane to carry a border
  // (see ui/lanes/lanePaint.paintRowEdge).
  .lane-canvas
    position absolute
    inset 0
    overflow hidden

    .lane-stack
      height 100%
</style>
