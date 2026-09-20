<script>
import TimeRuler    from './TimeRuler.vue'
import LaneView     from '../ui/LaneView.vue'
import {PADX}       from '../ui/curveLane.js'
import mediaHolder  from '../ui/mediaHolder.js'
import docEditor, {docKeyOf} from '../ui/docEditor.js'
import editorKeys   from '../ui/editorKeys.js'
import registry, {parse, stemName, isAuto} from '../engine/MediaRegistry.js'
import {saveMediaTo} from '../engine/mediaSave.js'
import {elValue, elDataPath} from './uiElement.js'
import {MIN_LEN, sortClips, endValues, valueAt, place, moveTo, edgeTo, trimTo,
  chopTo, clipEnd, roomAt, offOf, spanOf as clipSpan} from '../engine/clips.js'
import {extractClips, parseClips, holdClip, heldClip}
  from '../engine/Clipboard.js'
import {typing} from '../ui/keys.js'
import {stripDest, stripLabel, fmtOf} from '../ui/portDests.js'
import Input        from './Input.vue'
import PopupMenu    from './PopupMenu.vue'
import PanelFile    from '../ui/PanelFile.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import PanelTools   from '../ui/PanelTools.vue'
import {makeTools}  from '../ui/panelTools.js'
import {CLIP_MODES, CLIP_SEL} from '../ui/rollTools.js'
import Select       from './Select.vue'
import {wheelAct, wheelPx, isPan, ctrlKey} from '../ui/pointer.js'
import {PHOSPHOR}  from '../ui/voiceColor.js'
import {MAX_BARS, beatsFor} from '../engine/MusicalTime.js'
import {barBeats, barPulses, unitsPerBar, unitsPerBeat, snapPos, ticks, clamp,
  spanOf, posOf, fmtBar, fmtTime, secondsAt}
  from '../engine/transport.js'

// px between one lane's plot and the next -- and what a clip's HEADER is drawn
// in, so it is as tall as a header needs rather than as thin as a separator
// (see ui/curvePaint.paintClip, ui/LaneView.headerOf)
const GAP   = 16
const RULER = 30      // the shared ruler's row, as the grid template has it

// The lane column's own margins: NONE.  The ruler above labels the shared axis
// and the readout below is the stack's, so a lane is only its plot -- and the
// canvas insets each row from its own edges by enough to clear a point handle at
// every end, which is what stops one at t 0 or v 0 being drawn as the half of
// itself that fits (see ui/curveLane.PAD, PADX).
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

const clampH = h => Math.max(MIN_H, Math.min(MAX_H, Math.round(h)))

// How long a lane's curve may be told it is.  The floor is a quarter of a bar
// rather than a bar: a lane can be as short as makes sense to draw on, and a
// length of 0 would be a curve with nowhere to happen.
const MIN_BARS = 0.25

// What the snap can land on: the bar, and the note divisions worth having on a
// lane.  Held by NAME rather than as a number of beats, so `bar` follows the
// signature while the divisions do not -- 1/4 is a quarter note in 7/8 as much
// as in 4/4 (see MusicalTime.DIV_BEATS).  The full list runs 1/512 to 32/1,
// which is a menu nobody can aim in; these are the ones an automation lane is
// actually drawn on.
const SNAPS = ['bar', '1/1', '1/2', '1/4', '1/4T', '1/8', '1/8D', '1/8T',
  '1/16', '1/16T', '1/32']

// Horizontal zoom: how hard a notch of the wheel pulls, and the narrowest window
// worth showing -- past a beat on screen there is nothing left to aim at.  A
// notch doubles or halves what is on show, which is what it takes to get from a
// whole arrangement down to a bar without a dozen turns of the wheel.
const ZOOM      = 0.007
const MIN_BEATS = 1

// ...and how far a notch pans: a fifth of what is on show, whatever the zoom.  A
// page at a time is too far to follow and a pixel at a time never gets anywhere.
const PAN = 0.2

// A wheel delta is only a number of pixels when the browser says so: Firefox
// reports lines (three to a notch) and a page for a page key, and taking either
// for pixels is what makes a zoom or a pan crawl.  A notch is ~100px where it is
// pixels at all, so that is what the other two are worth.
const NOTCH = 100


const CLIP_EVENTS = ['copy', 'cut', 'paste']

const FLAT = [{t: 0, v: 0}, {t: 1, v: 0}]

// Detached from Vue's proxies before it goes to the worker: a clip list read off
// reactive state and patched straight back carries them (see
// docs/Compound_Config.md, and the proxy guard on the graph)
const raw = o => JSON.parse(JSON.stringify(o))


// Every Automation lane in one view, on one time axis.  That is the whole
// point of it: lanes are only worth anything against each other and against the
// arrangement, so they share a ruler, a cursor, the play head and the loop
// region -- all of them the transport's own (see engine/transport.js).
//
// The lanes are ONE LaneView on one canvas, not one editor each: they are a
// single picture over a single axis, so a band select reaches across them, the
// selection spans them, and a Delete over four of them is one step to undo (see
// ui/LaneView.vue).  Nothing here knows how a breakpoint curve is drawn or
// edited.
//
// What this does own is the TIMELINE.  Everything shared goes down in window
// units -- 0..1 across what is on screen -- because that is what the lanes
// share; each lane's curve is over a length of its own, in bars, and what it is
// told is the slice of ITSELF that window covers, so one shorter than the window
// draws its hold and one longer runs off the edge.
export default {
  name:       'AutomationEditor',
  components: {TimeRuler, LaneView, Input, PanelFile, PanelSteps, PanelTools,
    PopupMenu, Select},
  // `docEditor` LAST: it owns the edit surface `mediaHolder` also brings in
  mixins:     [mediaHolder, editorKeys, docEditor],
  mediaKind:  'curve',
  mediaType:  'Curve',
  // An entry here is one lane's whole bag, so the stack is capped as the frame
  // editor's is rather than as the roll's
  histMax:    100,

  // A view inside writes through this rather than around it (see ui/editHost.js)
  // -- and puts its tools on the bar above rather than growing one of its own,
  // which is the same arrangement every panel has (see ui/panelTools.js).  The
  // lane view publishes what only it can know: what is SELECTED (its eraser).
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
    return {sel: this.lane, selClip: 0, menuOn: false, menuAt: null,
      savingAll: false, ghost: null, picked: [],
      // Where the timeline was left, restored on the way in (see setWin).  Held
      // here as well as on the component so a drag moves it without writing
      // through on every pointer event.
      hoverPos: null, hoverV: null, hoverLane: null,
      width: 600, left: 0,
      zoomH: null, win: null, scrollTop: 0, viewH: 200}
  },


  // Not reactive: the scroll bar drag in progress, on which pointer, and the
  // frame its next window move is waiting on (see onBarMove)
  created() {
    this.wrote = new Map      // clip writes the config has not echoed back yet
    this.bar = null; this.barID = null; this.barRaf = null
    this.pan = null; this.panID = null     // the middle-drag pan
  },


  mounted() {
    // The ruler, not the grid: it spans exactly what a lane does, so it is what
    // says how wide the plot is -- for the tick spacing, and for turning a
    // pointer or a wheel into a position on the timeline.  The stack's own
    // scroll bar takes room from it, so the bar below matches it by measuring
    // rather than by sharing the grid's columns -- its CONTENT, which is where
    // the plot starts and how wide it is (see LANE).
    // ...and the grid, for how tall the canvas is.  It is the VIEWPORT: the rows
    // scroll under it rather than it being as tall as all of them, since a stack
    // a hundred rows deep is past the largest canvas a browser will give (see
    // ui/LaneView.vue).
    this.ro = new ResizeObserver(entries => {
      for (const e of entries)
        if (e.target == this.$refs.ruler) {
          this.width = e.contentRect.width
          this.left  = this.$refs.ruler.getBoundingClientRect().left -
            this.$refs.scroll.getBoundingClientRect().left + PADX
        } else this.viewH = Math.max(0, e.contentRect.height - RULER)
    })
    this.ro.observe(this.$refs.ruler)
    this.ro.observe(this.$refs.grid)

    // Back where it was left.  Clamped by `view` rather than here, so a song
    // that shrank since does not strand the window outside the timeline.
    const w = this.comp.data?.win
    if (w && w.start < w.end) this.win = {start: w.start, end: w.end}

    // Copy/cut/paste ride the clipboard's own events, which only arrive on the
    // document -- the guard is whether the keyboard is in THIS editor, so the
    // grid's copy and this one cannot both answer (see onClipboard)
    for (const t of CLIP_EVENTS) document.addEventListener(t, this.onClipboard)
  },


  unmounted() {
    for (const t of CLIP_EVENTS) document.removeEventListener(t, this.onClipboard)
    clearTimeout(this._winT)
    this.ro?.disconnect()
    clearTimeout(this._zoomT)
    cancelAnimationFrame(this.barRaf)
  },


  computed: {
    // Cached, so it is one registry and not one per read; a COMPUTED because
    // `provide` reads it and that runs before `created`
    toolBar() {return makeTools()},


    margins() {return LANE},
    // What keeps the ruler spanning exactly the plot below it: the lane's own
    // pad, since that is what the plot is inset by (see .auto-ruler)
    rulerPad() {return {padding: `0 ${PADX}px`}},

    flat()    {return FLAT},
    hue()     {return PHOSPHOR.cyan},
    minBars() {return MIN_BARS},
    maxBars() {return MAX_BARS},

    // What a save is called before anything is typed: the CLIP's name where a
    // clip is being written, and the component's where the stack is
    // Which of the two forms this save writes, so the dialog names the file it
    // is actually going to write (see components/MediaGallery.format)
    mediaFormat() {return this.savingAll ? 'auto' : 'curve'},


    mediaName() {
      if (this.savingAll) return this.comp.name || 'Automation'

      return this.clip(this.sel, this.selClip)?.name ||
        this.comp.name || 'Automation'
    },


    // The bag mediaHolder browses and saves: the selected CLIP's, addressed
    // exactly as the face element addresses one -- the lane in `data`, the clip
    // in `index` (see uiElement.elPath, audio/Automation.LANE_UI).
    //
    // Clip 0 until there is a way to pick another (see
    // docs/Automation_Clips.md, Build order): every lane a converted project
    // holds has exactly one, and nothing here can yet make a second.
    ui()   {return this.clipUI(this.sel, this.selClip)},
    port() {return undefined},         // a class component ignores it


    // --- the stack's own session (see ui/docEditor.js) ------------------------
    // Every curve in the stack, and the names beside them: a lane is named for
    // what it holds, so renaming it is part of the same session's work.
    docBag()   {return this.comp.data},
    docStamp() {return docKeyOf(this.comp.data?.clips)},
    docDesc()  {return 'edit lanes'},


    name() {return this.comp.name || 'Automation'},
    lanes() {return this.comp.data?.lanes ?? 1},

    // Local, so the watcher above has something to watch: a watcher named for a
    // `$root` property is watching a name this component does not have
    songBars() {return this.$root.songBars},
    snap()     {return this.comp.data?.snap ?? true},
    snapDiv()  {return this.comp.data?.snapDiv ?? '1/4'},
    snapDivs() {return SNAPS},

    // The left button's mode, and the dropdown that picks it.  An editor pref:
    // it says how the stack is being WORKED ON, so it survives a close and
    // never reaches the undo stack -- except that a destructive one never
    // survives, which is the roll's rule and the same trap (see rollTools).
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

    // How tall a lane is drawn: the live value while zooming, else what the
    // component holds
    laneH() {return this.zoomH ?? clampH(this.comp.data?.laneH ?? LANE_H)},
    gap()   {return GAP},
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
    minSpan() {return MIN_BEATS * unitsPerBeat(this.unit)},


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
      return 0 < c?.bars ? c.bars : this.songBars
    },


    // ...and the same lengths in the timeline's unit, which is what a lane is
    // placed and read against
    spans() {return this.laneBars.map(b => b * this.per)},


    // The whole timeline: the song, or the longest lane where one runs past its
    // end.  Shortening the song hides nothing -- the lane is still as long as it
    // was drawn, and this is still long enough to show all of it.
    total() {
      return Math.max(this.$root.songLength || this.songBars * this.per,
        ...this.spans, this.per)
    },


    // The slice on show.  Clamped here rather than where it is set, so a song
    // that grows or shrinks under an open dialog cannot leave the window outside
    // the timeline.
    view() {
      const total = this.total
      const span  = Math.min(this.win ? this.win.end - this.win.start : total,
        total)
      const start = clamp(this.win?.start ?? 0, 0, total - span)

      return {...this.unit, start, end: start + span}
    },


    loop() {
      return {on: this.$root.loop, start: this.$root.loopStart,
        end: this.$root.loopEnd}
    },


    // What the lanes are handed: each one's shape, the slice of ITSELF the
    // window covers, and what its time axis snaps to.  A lane shorter than the
    // window has an axis running past 1, which is the hold -- shaded where it is
    // drawn, since out there the curve holds its last value.
    //
    // The per-lane grid, region and cursor arrays that used to sit beside this
    // are GONE.  They were the same answer converted into every lane's own t,
    // because every lane drew them itself; on one canvas they are the timeline's
    // and go down once, in window units (see gridLines).
    // Every CLIP on every lane, in one flat list -- the view draws entries and
    // a row is what puts several of them side by side (see ui/LaneView.lanes).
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
        const bars = 0 < c.bars ? c.bars : c.len
        const t0   = (c.at * this.per - v.start) / spanOf(v)
        const t1   = ((c.at + c.len) * this.per - v.start) / spanOf(v)
        const o    = offOf(c) / bars       // INTO the curve -- see clips.offOf
        // What repeats is the REGION -- a window into the curve -- so the axis
        // runs in those units and the view folds into it (see
        // engine/clips.spanOf, ui/curveLane.Lane.fold)
        const reg  = clipSpan(c) / bars

        out.push({
          row:    lane,
          lane, at,                            // where its bag lives
          name:   c.name,
          points: c.points ?? FLAT,
          span:   {start: t0, end: t1},
          loop:   {from: o, to: o + reg},
          axis:   {start: o, end: o + (c.len / bars)},
          // It repeats when the slice it shows CROSSES a boundary, not merely
          // when it is longer than its curve: a clip started part-way into one
          // (`off`) reaches the next boundary before it is a whole curve long,
          // and drew neither the line nor the points past it until it was
          // (Joseph, 2026-09-19).
          repeat: reg + 1e-9 < c.len / bars,
          // The grid is the SONG's, so a position in the clip's own t goes out
          // to the timeline, snaps there, and comes back
          snapTo: t => (snapPos(v, (c.at + (t - o) * bars) * this.per, q) /
            this.per - c.at) / bars + o,
        })
      }))

      return out
    },


    // The clips on each lane, sorted -- which is the order everything else
    // counts them in (see engine/clips.js)
    laneClips() {
      return Array.from({length: this.lanes}, (_, i) =>
        sortClips((this.comp.data?.clips?.[i] ?? []).filter(c => c && 0 < c.len)))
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
    headAt() {return this.atWin(this.$root.pos)},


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
    // same mapping N times (see ui/LaneView.renderScene).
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


    // The scroll bar's thumb: where the window is on the whole timeline, and how
    // much of it is on show.  Kept grabbable at a deep zoom, where its true
    // width would be a fraction of a pixel.
    thumb() {
      const v = this.view
      const w = Math.max(spanOf(v) / this.total * 100, 2)

      return {left: `${Math.min(v.start / this.total * 100, 100 - w)}%`,
        width: `${w}%`}
    },


    // The play head, always.  Where the cursor is has a readout of its own,
    // under the cursor (see TimeRuler.readout) -- so letting the mouse take this
    // one over left nowhere showing where the transport actually is.
    readout() {
      const at = this.$root.pos
      return `${fmtBar(this.view, at)}   ${fmtTime(secondsAt(this.view, at))}`
    },
  },


  methods: {
    label(i) {return this.comp.data?.labels?.[i] ?? ''},


    // What lane `i` DRIVES, which is what names it and what its numbers are
    // worth.  A lane is a STRIP, so which port that is comes from the class
    // rather than from `out#` written down here (see portDests.stripDest).
    //
    // Addressed by `compID` with no element in the way: this is a panel over a
    // component rather than a face element standing for one, so the id it was
    // opened with is already the path the graph knows it by.
    dest(i) {return stripDest(this.comp, this.compID, i)},


    // The lane's name where it has not been given one: what it is wired to,
    // by the same rule a Beat Seq lane and a Console strip are named -- they
    // are one shape and nothing about naming this one is Automation's (see
    // portDests.stripLabel).
    //
    // A default rather than a value: what is typed is the lane's own and this
    // must not overwrite it, so it goes in as the placeholder (see setLabel).
    laneName(i) {
      return stripLabel(this.comp, this.compID, i) ?? `${i + 1}`
    },


    // What a value anywhere in the stack is worth: per lane, because each
    // drives its own port.  No lane, no answer -- a guessed one would put some
    // other lane's units on this lane's number, which reads as an answer.
    // The same, for the view: it names an ENTRY, and which lane that is on is
    // what decides the units (see entry)
    entryFmt(v, i) {
      return this.laneFmt(v, i == undefined ? undefined : this.entry(i).lane)
    },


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
    // space it is what can be made or pasted there (see ui/LaneView.onContext).
    clipMenu() {
      const on = 0 <= (this.menuAt?.entry ?? -1)

      return on ? [
        {name: 'open',   label: 'Open a curve into this clip', icon: 'FolderOpen'},
        {name: 'save',   label: 'Save this clip to the library', icon: 'Save'},
        {type: 'separator'},
        {name: 'chop',   label: 'Chop to size', icon: 'Scissors'},
        {name: 'clear',  label: 'Clear', icon: 'RotateCcw'},
        {type: 'separator'},
        {name: 'edit',   label: 'Edit the curve', icon: 'PenLine'},
        {name: 'rename', label: 'Rename clip', icon: 'Pencil'},
        {name: 'cut',    label: 'Cut', icon: 'Scissors'},
        {name: 'copy',   label: 'Copy', icon: 'Copy'},
        {name: 'paste',  label: 'Paste here', icon: 'ClipboardPaste',
          disabled: !heldClip()},
        {type: 'separator'},
        {name: 'delete', label: 'Delete clip', icon: 'Trash2'},
      ] : [
        {name: 'new',   label: 'New clip here', icon: 'Plus'},
        {name: 'paste', label: 'Paste here', icon: 'ClipboardPaste',
          disabled: !heldClip()},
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
    // (see ui/LaneView.snapClip).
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
      // back: a group that overlaps itself while moving would otherwise
      // overwrite its own members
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
          ops.set(to, place(take(to), moveTo(clip, clip.at + this.dnBars(dn))))
        }

      const patch = [], inverse = []

      for (const [lane, val] of ops) {
        const p = ['data', 'clips', lane]
        patch.push(['set', p, raw(val)])
        inverse.push(['set', p, raw(this.laneClips[lane])])
      }

      this.clearWrites()

      const many = 1 < pairs.length
      this.hostEdit(patch, inverse,
        `${del ? 'delete' : 'move'} clip${many ? 's' : ''}`)
    },


    // A window-unit delta as one in bars, which is all a move needs of the view
    dnBars(dn) {return (dn || 0) * spanOf(this.view) / this.per},


    // The same clips again, `dn` further along and `drow` lanes down
    copyGroup(pairs, dn, drow) {
      const ops  = new Map
      const take = lane => ops.get(lane) ?? this.laneClips[lane]

      for (const {lane, at} of pairs) {
        const clip = this.laneClips[lane][at]
        const to   = clamp(lane + (drow || 0), 0, this.lanes - 1)

        ops.set(to, place(take(to),
          moveTo(raw(clip), clip.at + this.dnBars(dn))))
      }

      const patch = [], inverse = []

      for (const [lane, val] of ops) {
        const p = ['data', 'clips', lane]
        patch.push(['set', p, raw(val)])
        inverse.push(['set', p, raw(this.laneClips[lane])])
      }

      this.hostEdit(patch, inverse,
        `copy clip${1 < pairs.length ? 's' : ''}`)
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
      // another name (see ui/LaneView.barsMode)
      if (side == 'end') side = 'r'

      // The Time tool slid the PHASE: the clip is where it was and the curve
      // inside it has moved.  `off` is that, in bars.
      if (side == 'phase') {
        const bars = 0 < was.bars ? was.bars : was.len

        // Into the curve, never past it: the tool slides a window over a shape
        // that repeats, so dragging on comes round to the start again rather
        // than running off the end into nothing.  Written raw it walked the
        // offset outside the curve's own limits, which is a lane drawing a
        // straight line (see clips.offOf, and the trim that got there first).
        return this.laneSet(e.lane,
          {...was, off: offOf({...was, off: axis.start * bars})}, was,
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
      // one.  Whole arrays: a clip list can grow, shrink or split in one move,
      // and a patch op cannot create what is not there (see engine/Patch.js).
      const ops = new Map([[from, rest]])
      if (to != from) ops.set(to, this.laneClips[to])

      // Placed ONCE: `place` hands back a new list holding the same clip
      // object, so this is also what says where it ended up
      if (next) ops.set(to, place(ops.get(to), next))

      const patch = [], inverse = []

      for (const [lane, val] of ops) {
        const at = ['data', 'clips', lane]
        patch.push(['set', at, raw(val)])
        inverse.push(['set', at, raw(this.laneClips[lane])])
      }

      this.clearWrites()

      this.sel     = to
      this.selClip = next ? Math.max(0, ops.get(to).indexOf(next)) : 0
      this.hostEdit(patch, inverse,
        del ? 'delete clip' : side ? 'trim clip' : 'move clip')
    },


    // Double-click on empty lane space.  A bar long, flat, and cut to whatever
    // room there is: creation is the one thing that never overwrites (see
    // engine/clips.roomAt).
    onNewClip({row, at, len: want}) {
      const b    = this.atBars(this.clipSnap(at))
      const list = this.laneClips[row] ?? []

      // What was dragged out, else a bar: a click has no length of its own and
      // this is the only place that can give it one
      const len  = roomAt(list, b, want ? this.dnBars(want) : 1)

      if (len < MIN_LEN)
        return this.$root.message('No room for a clip there')

      const held = valueAt(list, b, endValues(list))
      const clip = {at: b, len, bars: len,
        points: [{t: 0, v: held}, {t: 1, v: held}]}

      const to   = ['data', 'clips', row]
      const next = place(list, clip)

      this.sel     = row
      this.selClip = Math.max(0, next.indexOf(clip))
      this.clearWrites()
      this.hostEdit([['set', to, raw(next)]], [['set', to, raw(list)]],
        'add clip')
    },


    // --- the right button ----------------------------------------------------
    onMenu(at) {
      this.menuAt = at
      if (0 <= at.entry) this.onPick(at.entry)

      if (this.menuOn) return this.$refs.menu.open(at.event)
      this.menuOn = true
      this.$nextTick(() => this.$refs.menu?.open(at.event))
    },


    // The menu hands over the ITEM, not its name (see PopupMenu.select)
    // What a clip command acts on: the selection, or the one under the pointer
    // where it is not in it
    pickedOr(entry) {
      return this.picked.includes(entry) && this.picked.length
        ? this.picked : [entry]
    },


    onMenuPick(item) {
      const at   = this.menuAt
      const name = item?.name
      if (!at || !name) return

      if (name == 'open')   return this.browsing = 'open'
      if (name == 'save')   return this.saveToLibrary()
      if (name == 'clear')  return this.resetLane()
      if (name == 'chop')   return this.chopClip(at.entry)
      if (name == 'edit')   return this.openCurve(at.entry)
      if (name == 'delete')
        return this.onClip({group: this.pickedOr(at.entry), del: true})
      if (name == 'new')    return this.onNewClip(at)
      if (name == 'rename') return this.renameClip()
      if (name == 'cut' || name == 'copy') return this.copyClips(name == 'cut')
      if (name == 'paste')  return this.pasteClips(heldClip(), at)
    },


    // A clip's name, which is what its strip shows.  Prompted rather than
    // edited in place: the strip is a dozen pixels tall and an input over it
    // would be its own little editor, for one string.
    async renameClip() {
      const c = this.bag(this.sel, this.selClip)
      if (!c) return

      const name = await this.$root.prompt(
        {title: 'Rename clip', label: 'Name', value: c.name ?? ''})
      if (name == null || name === (c.name ?? '')) return

      this.laneSet(this.sel, {...c, name}, c, 'name clip', this.selClip)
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
    mediaComp() {
      if (!this.savingAll)
        return {type: 'Curve', data: elValue(this.comp, this.ui)}

      return {type: 'Automation', data: this.comp.data}
    },


    onCloseBrowser() {
      this.savingAll = false
      this.browsing  = null
      this.revertMedia()
    },


    // A whole automation loaded over this one: every lane, its clips and its
    // name.  Not an element load at all -- it replaces what the component
    // holds -- so it goes around mediaData rather than through it.
    // Whether a file is a whole stack rather than one curve.  Read rather than
    // guessed: `registry.json` caches, so the load that follows costs nothing
    // extra.
    async isWholeFile(uri) {
      try {
        return Array.isArray((await registry.json(uri))?.lanes)

      } catch (e) {return false}
    },


    async loadWhole(uri) {
      try {
        const {lanes, labels} = await registry.json(uri)
        if (!Array.isArray(lanes))
          return this.$root.message('Not an automation file')

        const d     = this.comp.data
        const patch = [], inverse = []
        const set   = (key, val, was) => {
          patch.push(['set', ['data', key], raw(val)])
          inverse.push(['set', ['data', key], raw(was ?? null)])
        }

        set('clips', lanes.map(l => l ?? []), d?.clips)
        set('labels', labels ?? [], d?.labels)
        set('lanes', Math.max(1, Math.min(64, lanes.length)), d?.lanes)

        this.hostEdit(patch, inverse, 'load automation')
        this.$root.settleStrips()

        return true

      } catch (e) {
        this.$root.message(`Could not load: ${e.message}`)
        return true
      }
    },


    // Open hands over whichever of the two the file is.  A whole automation
    // replaces the stack; a curve is a clip and lands the way a clip does.
    async onPickMedia(files) {
      this.browsing = null

      // Which of the two this is, by its CONTENT and not only by its name: the
      // extension says it first -- the path, since a uri is `source:kind/path`
      // -- but a stack written before the extension was right is still a stack,
      // and what makes it one is the lanes in it (Joseph, 2026-09-19).
      const first = files[0]
      if (!first) return

      if (isAuto(parse(first.uri).path) || await this.isWholeFile(first.uri))
        return this.loadWhole(first.uri)

      // A curve is a CLIP, and a file says nothing about where on the lane it
      // goes -- so it follows the pointer, snapping, until a click puts it down
      // (Joseph, 2026-09-19).  Dropping one FROM the library still lands where
      // it was dropped, that gesture having a position of its own.
      const one = await this.mediaData(files[0].uri)
      if (!one) return

      // In WINDOW units, which is what the view places things in -- a length
      // in bars handed over here drew a ghost as wide as the bar count
      const len = 0 < one.bars ? one.bars : 1

      this.ghost = {...one, name: stemName(parse(files[0].uri).path),
        span: len * this.per / spanOf(this.view)}
      this.$root.message('Click to place the clip')
    },


    // One clip's curve, full size.  The PANEL owns that view -- it is a
    // separate editor with its own toolbar, not a mode of this one (see
    // ui/panels/Automation.vue) -- so all this does is ask for it.
    openCurve(entry) {
      const e = this.entry(entry)
      if (this.clip(e.lane, e.at)) this.$emit('edit', {lane: e.lane, at: e.at})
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
        return this.pasteClips(JSON.stringify(clip), this.menuAt)
      }

      const text = this.clipsText()
      if (!text) return

      e.preventDefault()
      e.clipboardData.setData('text/plain', text)
      holdClip(text)

      if (e.type == 'cut')
        this.onClip({group: this.picked.length ? this.picked
          : [this.entryOn(this.sel, this.selClip)], del: true})
    },


    // The selected clip, as a payload.  One for now: a band that takes clips is
    // what would make it several (see docs/Automation_Clips.md).
    clipsText() {
      const pairs = this.pairsOf(this.picked.length
        ? this.picked : [this.entryOn(this.sel, this.selClip)])

      const held = pairs.map(({lane, at}) =>
        ({clip: this.laneClips[lane][at], lane})).filter(p => p.clip)

      return held.length ? JSON.stringify(extractClips(held), null, 2) : null
    },


    copyClips(cut) {
      const text = this.clipsText()
      if (!text) return

      navigator.clipboard?.writeText(text).catch(() => {})
      holdClip(text)

      if (cut) this.onClip({group: this.picked.length ? this.picked
        : [this.entryOn(this.sel, this.selClip)], del: true})
      else this.$root.message(`Copied ${this.picked.length || 1} clip` +
        (1 < this.picked.length ? 's' : ''))
    },


    // ...and back, at the pointer and on the lane under it, overwriting what it
    // lands on exactly as a move does
    pasteClips(text, at) {
      const clip = parseClips(text)
      if (!clip?.clips.length) return this.$root.message('Nothing to paste')

      const row = at ? at.row : this.sel
      const b   = this.atBars(at ? this.clipSnap(at.at) : this.barsAt(0))
      const ops = new Map

      for (const c of clip.clips) {
        const lane = Math.min(this.lanes - 1, row + (c.lane || 0))
        const put  = {...c, at: b + c.at}
        delete put.lane

        ops.set(lane, place(ops.get(lane) ?? this.laneClips[lane], put))
      }

      const patch = [], inverse = []

      for (const [lane, val] of ops) {
        const p = ['data', 'clips', lane]
        patch.push(['set', p, raw(val)])
        inverse.push(['set', p, raw(this.laneClips[lane])])
      }

      this.hostEdit(patch, inverse, 'paste clip')
      this.$root.message(`Pasted ${clip.clips.length} clip` +
        (clip.clips.length == 1 ? '' : 's'))
    },


    // ...and the click that puts it there, overwriting what it lands on as
    // every other way of placing a clip does
    onDrop({row, at}) {
      const g = this.ghost
      this.ghost = null
      if (!g) return

      const len  = 0 < g.bars ? g.bars : 1
      const clip = {at: Math.max(0, this.atBars(at)), len, bars: len,
        points: g.points, name: g.name}

      const to   = ['data', 'clips', row]
      const list = this.laneClips[row] ?? []
      const next = place(list, clip)

      this.sel     = row
      this.selClip = Math.max(0, next.indexOf(clip))
      this.clearWrites()
      this.hostEdit([['set', to, raw(next)]], [['set', to, raw(list)]],
        'place clip')
    },


    // What the view has selected, which is what the menu and the clipboard act
    // on.  The FIRST of them is what the toolbar calls "the selected clip".
    onClips(list) {
      this.picked = list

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


    // How lane i's clip is addressed, and where it lives.  One descriptor, used
    // for reading, for patching and for handing to mediaHolder, so the three
    // cannot address different things (see uiElement.elPath).
    // What the view calls entry `i`: which lane it is on and which clip it is.
    // Every event out of LaneView names an ENTRY, and everything here works in
    // those two (see laneSpecs).
    entry(i)  {return this.laneSpecs[i] ?? {lane: 0, at: 0}},
    entryOn(lane, at) {
      return this.laneSpecs.findIndex(e => e.lane == lane && e.at == at)
    },


    clipUI(lane, at = 0) {return {data: ['clips', lane], index: at}},
    clip(lane, at = 0)   {return elValue(this.comp, this.clipUI(lane, at))},
    lanePath(i, at = 0)  {return elDataPath(this.comp, this.clipUI(i, at))},


    // What one session undoes back TO, and what leaving lays down to say so
    docOpen() {
      const d = this.comp.data
      return JSON.parse(JSON.stringify(
        {clips: d?.clips ?? null, labels: d?.labels ?? null}))
    },


    docExit(was) {
      const d = this.comp.data
      return {
        patch: [['set', ['data', 'clips'],
          JSON.parse(JSON.stringify(d?.clips ?? null))],
        ['set', ['data', 'labels'],
          JSON.parse(JSON.stringify(d?.labels ?? null))]],
        inverse: [['set', ['data', 'clips'], was.clips],
          ['set', ['data', 'labels'], was.labels]],
      }
    },


    // A clip's bag, detached from Vue's proxies so it can go to the worker.
    // Undefined on a lane that has never been drawn on -- which is why edits
    // replace the whole bag: a patch op cannot create one on the way past (see
    // engine/Patch.js), and a lane starts with an empty clip list.
    bag(i, k = 0) {
      const key  = `${i}:${k}`
      const pend = this.wrote.get(key)
      const now  = this.clip(i, k)

      // What was WRITTEN, until the config catches up with it.  An edit is
      // applied through the worker and the config holds the previous value for
      // a frame or more -- so a second edit made before the echo landed
      // captured an inverse from the state BEFORE the first one, and undoing it
      // undid them both (Joseph, 2026-09-19; the same trap as LaneView.settled).
      //
      // Retired by the echo arriving, which is what makes it self-correcting:
      // no watcher, and nothing to leak if an edit never lands.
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
      this.wrote.set(`${i}:${k}`,
        {was: JSON.stringify(this.clip(i, k) ?? null), val: JSON.stringify(value)})
    },
    clearWrites() {this.wrote.clear()},


    // Several curves dropped at once fill forward across LANES, as they always
    // have -- a second clip on one lane needs somewhere to put it, which is
    // phase 3 (see docs/Automation_Clips.md).  `mediaAt` is the entry the run
    // counts from and `elAt` is where each lands, and they have to agree.
    mediaAt() {return this.sel},
    elAt(n)  {return this.clipUI(this.sel + n)},


    // A loaded curve names the CLIP it lands in.  A lane of them is unreadable
    // without names, and the file's own is the only name a curve has -- the
    // contents hold none (see mediaSave.SAVABLE.Curve).  Loading several names
    // each clip it fills, since they land where the drop never mentioned.
    //
    // It overwrites a name already there: the clip now holds a different curve,
    // so a name describing the old one would be worse than none.
    //
    // The clip's, not the lane's: a lane holds several and the label beside it
    // names the LANE, which is a different thing and not the file's to say.
    mediaAlso(ui, uri, patch, inverse) {
      if (!uri) return

      const lane = ui.data?.[1] ?? 0
      const at   = ui.index ?? 0
      const name = stemName(parse(uri).path)
      const prev = this.clip(lane, at)?.name

      if (!name || name === prev) return

      patch.push(['set', [...elDataPath(this.comp, ui), 'name'], name])
      inverse.push(['set', [...elDataPath(this.comp, ui), 'name'], prev])
    },


    // Blank and unset are the same lane name, so clearing an empty one is not
    // an edit -- Input hands back undefined for a field emptied, and `labels`
    // holds '' for one never filled in
    setLabel(i, text) {
      const prev = this.label(i)
      if (prev === (text ?? '')) return
      this.hostEditAt(['data', 'labels', i], text, prev, 'name lane')
    },


    // Committed edit: the clip's whole bag (see bag)
    laneSet(i, next, prev, desc, k = 0) {
      const at = this.lanePath(i, k)

      this.noteWrite(i, k, next)
      this.hostEdit([['set', at, next]], [['set', at, prev]], desc)
    },


    // Every lane one gesture touched, as ONE undo step -- which is the thing a
    // canvas per lane could not do: the lanes had no way to know they were part
    // of the same gesture, so a band select across four of them and a Delete was
    // four steps to undo.
    //
    // Drawing on an empty lane is what MAKES its clip, and the clip is what
    // carries the length from then on: the song's own never touches it again
    // (see docs/Automation_Clips.md).
    onChange(list) {
      const patch = [], inverse = []

      for (const {lane: i, points} of list) {
        const e    = this.entry(i)
        const at   = this.lanePath(e.lane, e.at)
        const prev = this.bag(e.lane, e.at)

        patch.push(['set', at, {...this.newClip(), ...prev, points}])
        inverse.push(['set', at, prev])
      }

      this.hostEdit(patch, inverse,
        `edit lane${1 < patch.length ? 's' : ''}`)
    },


    // What a lane's first clip is before anything has been drawn on it: the
    // whole song, from its start.  Which is exactly what a lane WAS, so nothing
    // about drawing on an empty lane has changed (see docs/Automation_Clips.md).
    newClip() {
      const bars = Math.max(MIN_LEN, Math.min(this.songBars, MAX_BARS))
      return {at: 0, len: bars, bars, points: FLAT}
    },


    // How long the selected clip's curve is.  Nothing is rescaled: saying a
    // curve is eight bars long says the shape happens over eight bars, so the
    // points stay where they are and the time under them changes.
    //
    // `len` is NOT touched: how far the clip runs is the drag on its ends, and
    // the two apart is exactly what makes a clip repeat.  They moved together
    // while nothing could drag an edge, which left no way to set the curve's
    // own length at all (Joseph, 2026-09-19).
    setBars(text) {
      const bars = clamp(+text || 0, MIN_BARS, MAX_BARS)
      const prev = this.bag(this.sel, this.selClip) ?? this.newClip()
      if (bars == prev?.bars) return
      this.laneSet(this.sel, {...prev, bars},
        this.bag(this.sel, this.selClip), 'curve length', this.selClip)
    },


    // Live worker-only shape while dragging (no undo entry)
    onPreview(list) {
      this.hostPreview(list.map(({lane: i, points}) => {
        const e = this.entry(i)
        return ['set', this.lanePath(e.lane, e.at),
          {...this.bag(e.lane, e.at), points}]
      }))
    },


    // The loop region is the project's, so editing it here is editing it in the
    // toolbar.  Live while dragging; stored once, when it is let go.
    onLoop(r) {this.$root.setLoop(r.start, r.end, this.$root.loop, false)},
    onCommit() {this.$root.setLoop(this.$root.loopStart, this.$root.loopEnd)},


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
      const i = +e.key - 1

      if (0 <= i && i < CLIP_MODES.length && !ctrlKey(e) && !typing(e.target)) {
        e.preventDefault()
        return this.setTool(CLIP_MODES[i].id)
      }

      this.onKeys(e)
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
      const next = chopTo(prev)
      if (JSON.stringify(next) == JSON.stringify(prev))
        return this.$root.message('Nothing to chop')

      this.laneSet(e.lane, next, prev, 'chop clip', e.at)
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

      const to = ['data', 'clips', e.lane]
      this.clearWrites()
      this.hostEdit([['set', to, raw(next)]], [['set', to, raw(list)]],
        'cut clip')
    },


    // Vertical zoom, `dir` notches up or down.  The height moves at once so the
    // wheel feels live, and one edit lands when it settles -- otherwise a single
    // gesture would fill the undo stack with a step per notch.
    zoom(dir) {
      const h = clampH(dir < 0 ? this.laneH / STEP : this.laneH * STEP)
      this.zoomH = h
      clearTimeout(this._zoomT)

      this._zoomT = setTimeout(() => {
        this.zoomH = null
        this.setPref('laneH', h, 'lane height')
      }, 350)
    },


    zoomOut() {this.zoom(-1)},
    zoomIn()  {this.zoom(1)},


    // Where a pointer is on the timeline, in the song's own unit.  Measured off
    // the ruler, since that is the element spanning exactly what a lane does --
    // but over its CONTENT and from where that STARTS: the box carries the lane's
    // pad at either end, so mapping over it would both offset every position by
    // the left one and stretch it by the pair (see rulerPad).
    atX(e) {
      const r = this.$refs.ruler.getBoundingClientRect()
      return posOf(this.view, clamp(e.clientX - r.left - PADX, 0, this.width),
        this.width)
    },


    // The window on the timeline.  Only the span is settled here; where it ends
    // up is the view's business, which is what keeps the two in step when the
    // song moves under them (see view).
    setWin(start, end) {
      const span = clamp(end - start, this.minSpan, this.total)
      this.win   = {start, end: start + span}

      // ...and kept, so the panel opens where it was left.  An editor PREF: it
      // says how the stack is being looked at and nothing about what is in it,
      // so it never reaches the undo stack (see setPref, ui/editHost.js).
      clearTimeout(this._winT)
      this._winT = setTimeout(() => this.setPref('win',
        {start: this.win.start, end: this.win.end}, 'zoom'), 400)
    },


    // Ctrl-wheel zooms the timeline at the pointer and Ctrl-Shift-wheel the lane
    // height; Shift-wheel pans, and a plain wheel scrolls the stack as it always
    // did.  The piano roll reads the same way: Ctrl zooms, Shift moves.
    onWheel(e) {
      const act  = wheelAct(e)
      const zoom = act == 'zoom' || act == 'zoomY'
      if (act == 'scroll' || act == 'value') return
      e.preventDefault()

      if (act == 'zoomY') return this.zoom(wheelPx(e) < 0 ? 1 : -1)

      const v    = this.view
      const span = spanOf(v)
      const d    = wheelPx(e)

      if (!zoom) {
        const by = d / NOTCH * span * PAN
        return this.setWin(v.start + by, v.end + by)
      }

      // Held at the pointer: what is under it stays under it, which is what
      // makes zooming in on something feel like zooming in on it
      const at   = this.atX(e)
      const next = clamp(span * Math.exp(d * ZOOM), this.minSpan, this.total)
      const f    = (at - v.start) / span

      this.setWin(at - f * next, at + (1 - f) * next)
    },


    // The scroll bar under the lanes.  Dragging the thumb moves the window and a
    // press anywhere else on the track brings it there, which is what a scroll
    // bar does; the width of the thumb is the zoom, and the wheel is what
    // changes that.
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


    onBar(e) {
      const at = this.barAt(e)
      const v  = this.view
      const on = v.start <= at && at <= v.end

      // Grabbed where it was taken hold of; brought to the middle of the window
      // where the press was somewhere else on the track
      // The track neither moves nor resizes during the drag, so its rect is
      // taken once.  Read per move it was a forced layout right after Vue had
      // written the thumb's style -- read, write, read, hundreds of times a
      // second, which is layout thrashing and exactly what a jerky drag is.
      this.bar = {grab: on ? at - v.start : spanOf(v) / 2,
        rect: this.$refs.track.getBoundingClientRect()}
      this.$refs.track.setPointerCapture(e.pointerId)
      this.barID = e.pointerId
      // The press itself lands now rather than a frame later
      this.bar.x = e.clientX
      this.applyBar()
    },


    // Coalesced to one window move per FRAME.  A pointermove arrives as often
    // as the mouse polls -- 125 Hz, and ten times that on a gaming one -- and
    // every one of them used to move the window, which re-renders this dialog
    // and re-props every lane in it.  The display cannot show more than one of
    // those a frame, so the rest was work nobody ever saw.
    onBarMove(e) {
      if (!this.bar) return
      this.bar.x = e.clientX
      if (this.barRaf) return

      this.barRaf = requestAnimationFrame(() => {
        this.barRaf = null
        if (this.bar) this.applyBar()
      })
    },


    applyBar() {
      const at = this.barPos(this.bar.x) - this.bar.grab
      this.setWin(at, at + spanOf(this.view))
    },


    onBarUp() {
      if (this.barID != null)
        this.$refs.track.releasePointerCapture?.(this.barID)
      cancelAnimationFrame(this.barRaf)
      this.barRaf = null
      this.barID  = null
      this.bar    = null
    },


    // Where a client x sits on the whole timeline.  Off the rect the drag took
    // at the start where there is one, so a move costs no layout.
    barPos(x) {
      const r = this.bar?.rect ?? this.$refs.track.getBoundingClientRect()
      return clamp(x - r.left, 0, r.width) / r.width * this.total
    },


    barAt(e) {return this.barPos(e.clientX)},


    // Both axes to the viewport: the whole timeline, and every lane at once
    fit() {
      this.win = null
      this.setPref('laneH', clampH(this.viewH / this.lanes - GAP), 'fit lanes')
    },


    resetLane() {
      const i = this.entryOn(this.sel, this.selClip)
      this.onChange([{lane: i < 0 ? 0 : i, points: FLAT.map(p => ({...p}))}])
    },


    // A lane out of the stack, its wires with it: the lanes above it come down
    // a place and their wires move with them (see Grid.delStrip).  Wiring is
    // what ADDS one -- patch the spare port at the bottom -- so this is the
    // only way the count comes down.
    delLane() {
      if (this.lanes < 2) return this.$root.message('The last lane stays')
      this.docCommit()      // structural: the project's, not this session's
      this.$root.delStrip(this.compID, this.sel)
    },


    // What a library curve replaces on the selected lane (see mediaHolder).  A
    // file that says how long it is keeps its own length; one that does not was
    // drawn over a whole song, so the song here is the length its points cover.
    async mediaData(uri) {
      try {
        const {points, bars} = await registry.json(uri)
        if (!points?.length) return null

        // A bar where the file says nothing.  The song's length made a curve
        // opened into a clip arrive hundreds of bars long, which is not a
        // length anyone asked for (Joseph, 2026-09-19).
        const len = 0 < bars ? bars : 1

        // Into an existing clip: the CURVE changes and the placement does not.
        // The clip keeps the length it was dragged to, so a shorter curve
        // loaded into it repeats rather than moving its edges.
        if (this.bag(this.sel, this.selClip)) return {points, bars: len}

        // ...and where there is no clip to load into, the whole of one: the
        // load lays the bag down key by key, so a clip that arrives without a
        // place and a length is one the lane cannot draw (see
        // mediaHolder.mediaOps)
        return {points, bars: len, at: 0, len}

      } catch (e) {
        this.$root.message(`Could not load curve: ${e.message}`)
        return null
      }
    },
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the STACK's own session while the editor is being
//- worked in (see ui/editorKeys.js)
.automation-editor(tabindex="-1", @keydown="onLaneKeys",
  @pointerdown="takeFocus")
  //- Open and Save, then Undo and Redo, then this editor -- the run every panel
  //- toolbar opens with (see ui/PanelFile.vue).  The pair acts on the SELECTED
  //- lane, which is what its tooltips say.
  .auto-bar.panel-bar(v-help)
    //- Save writes the WHOLE stack: what a lane's arrangement is worth keeping
    //- is the arrangement, and one clip is a curve you save from its own menu
    //- (Joseph, 2026-09-19).  Open takes either and tells them apart by the
    //- file (see onPickMedia).
    PanelFile(:openTitle="`Open an automation or a curve`",
      :saveTitle="`Save this automation to the library`",
      @open="browsing = 'open'", @save="saveWhole")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    .pb-rule
    //- What the left button does, first: it governs every gesture on a lane,
    //- and its place in the list is the digit that picks it (ui/rollTools.js)
    Select.auto-tool(v-help="'part.tool'", :modelValue="tool", :title="toolTip",
      :choices="toolSel.choices", :labels="toolSel.labels",
      :icons="toolSel.icons", :hints="toolSel.hints", iconOnly,
      @update:modelValue="setTool")
    .pb-rule
    button(v-help="'tool.snap'", :class="{on: snap}", @click="setSnap(!snap)",
      title="Snap to the grid (hold Alt to ignore it)")
      MagnetIcon(:size="14")
    select.auto-snap(v-help="'part.snap'", :value="snapDiv",
      title="What the snap lands on",
      @change="setPref('snapDiv', $event.target.value, 'snap step')")
      option(v-for="d in snapDivs", :value="d") {{d}}
    button(v-help="'tool.del-lane'", @click="delLane",
      :title="`Delete lane ${sel + 1} and its wires`")
      Trash2Icon(:size="14")
    button.zoom(v-help="'tool.fit'", @click="fit",
      title="Fit every lane to the window")
      .fa.fa-plus-square-o
    button.zoom(v-help="'tool.zoom'", @click="zoomOut", :disabled="!canShrink",
      title="Shorter lanes (Ctrl-Shift-wheel)")
      .fa.fa-search-minus
    button.zoom(v-help="'tool.zoom'", @click="zoomIn", :disabled="!canGrow",
      title="Taller lanes (Ctrl-Shift-wheel)")
      .fa.fa-search-plus
    //- What the lane view publishes, which is the selection's own tool: nothing
    //- else can know what is selected (see ui/LaneView.tools)
    PanelTools
    //- Not a rule: it pushes the readout to the far end
    .auto-sep
    .auto-readout(v-help="'part.readout'") {{readout}}

  //- No row gap: the canvas runs from one plot to the next and paints the space
  //- between them itself, so the rows are as tall as the lane plus it
  .auto-grid(ref="grid", @wheel="onWheel", @pointerdown="onGridDown",
    @pointermove="onGridMove", @pointerup="onGridUp",
    @pointercancel="onGridUp", @lostpointercapture="onGridUp",
    @scroll="scrollTop = $event.target.scrollTop",
    :style="{gridAutoRows: (laneH + gap) + 'px'}")
    .auto-corner
    //- Padded at both ends by exactly what a lane's plot is inset by -- PADX,
    //- not the row gap it happens to be near -- so the ticks and the bar lines
    //- under them stay on the same x.  Padded by anything else the two map a
    //- position over widths that differ by the difference, and the ruler runs
    //- ahead of the lanes by more the further right you look.
    .auto-ruler(ref="ruler", :style="rulerPad")
      TimeRuler(:view="view", :pos="$root.pos", :loop="loop", :hover="hoverPos",
        :hoverLabel="hoverLabel", :snap="snap ? snapUnits : 0",
        @seek="$root.seek($event)",
        @play="$root.playFrom($event)", @loop="onLoop", @commit="onCommit",
        @hover="hoverPos = $event; hoverV = null")

    //- One label per lane down the left column...
    //-
    //- The shared Input, not a bare one: it keeps what is typed in its own
    //- state and commits on blur as well as on Enter.  A bare input lost the
    //- entry -- clicking away sets `sel` on the way past, and the re-render
    //- that follows put the old value back before `change` could fire.
    .auto-label(v-for="i in lanes", :key="i", v-help="'part.label'",
      :class="{on: sel == i - 1}", @pointerdown="sel = i - 1")
      Input(multiline, :modelValue="label(i - 1)",
        :placeholder="laneName(i - 1)", @change="setLabel(i - 1, $event)")

    //- ...and ONE canvas for all of them in the right, spanning every lane row.
    //- It is the VIEWPORT and not the stack: it sticks below the ruler at the
    //- height of what is on screen while its grid area scrolls past, because a
    //- stack a hundred rows deep is taller than any canvas a browser will give
    //- (see ui/LaneView.vue).
    .auto-canvas(:style="{gridRow: `2 / span ${lanes}`, height: viewH + 'px'}")
      LaneView(:lanes="laneSpecs", :rowCount="lanes", :tool="tool",
        :margins="margins", :rowH="laneH",
        :gap="gap", :scrollTop="scrollTop", :handles="0.5", :snap="snap",
        :gridLines="gridLines", :loop="loopWin", :cursor="cursorAt",
        :head="headAt", :defaultPoints="flat", :valueFmt="entryFmt",
        @pick="onPick", @hover="onHover", :clipSnap="clipSnap",
        @clip="onClip", @clips="onClips", @newclip="onNewClip", @menu="onMenu",
        :ghost="ghost", @drop="onDrop", :minAt="barsAt(0)",
        @preview="onPreview", @change="onChange")

  //- Under the stack rather than in it, so it stays put while the lanes scroll
  .auto-scroll(ref="scroll", @wheel="onWheel")
    .auto-track(ref="track", :style="{marginLeft: left + 'px', width: width + 'px'}",
      title="Drag to scroll; Ctrl-wheel to zoom",
      @pointerdown="onBar", @pointermove="onBarMove", @pointerup="onBarUp",
      @pointercancel="onBarUp", @lostpointercapture="onBarUp")
      .auto-thumb(:style="thumb")

  PopupMenu(v-if="menuOn", ref="menu", label="Clip", :menu="clipMenu()",
    @select="onMenuPick")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", :format="mediaFormat", @pick="onPickMedia",
    @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
// A tab of the bottom panel: the toolbar, the lane stack, and the timeline's own
// scroll bar under it
.automation-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  outline none                    // focused for Ctrl-Z, not to be drawn round

  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .auto-bar
    gap 6px
    padding 4px 8px
    border-bottom 1px solid #333

    // Beside the snap button, being what it snaps TO
    .auto-snap
      flex none
      background #2e2e2e
      color #ccc
      border 1px solid #444
      border-radius 3px
      padding 2px 4px
      font-size 12px

    // A lane's length, in bars.  Next to Reset lane, since both are the
    // selected lane's rather than the stack's.
    .auto-bars
      display flex
      align-items center
      gap 4px
      color #aaa
      font-size 12px

      input
        width 5em
        background #2e2e2e
        color #ccc
        border 1px solid #444
        border-radius 3px
        padding 2px 4px
        font-size 12px
        text-align left           // Input.vue's own rule right-aligns it

    // The gap that pushes the readout to the far end, not a rule (see .pb-rule)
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
    background #000                 // under the last lane, and nowhere else

  // The horizontal scroll bar, lined up with the lanes above it
  .auto-scroll
    flex none
    padding 3px 0
    background #111
    border-top 1px solid #333

    .auto-track
      position relative
      height 10px
      background #0a0a0a
      border-radius 5px
      cursor pointer

    .auto-thumb
      position absolute
      top 1px
      bottom 1px
      background #3d3d3d
      border-radius 4px

      &:hover
        background #4d4d4d

  // The shared ruler stays put while the lanes scroll under it: a stack taller
  // than the panel is exactly when the timeline is most needed, and it was the
  // first thing to go off the top.  Opaque, since the lanes pass beneath it.
  .auto-corner, .auto-ruler
    height 30px
    position sticky
    top 0
    z-index 2
    background #141414

  .auto-ruler
    border-bottom 1px solid #333

  .auto-corner
    border-right 1px solid #333

  .auto-label
    grid-column 1          // a run of them now, not one per lane row (see above)
    display flex
    align-items center
    padding 0 4px
    border-right 1px solid #333
    border-top 1px solid #222
    background #141414
    cursor pointer

    &.on
      background #1d2530

    // `input.input` rather than `input`: Input.vue's own rules are scoped, so a
    // bare selector here loses the specificity contest to them and the label
    // comes out right-aligned and teal.
    input.input
      width 100%
      padding 2px 0
      background transparent
      border 0
      color #ccc
      text-align left
      font-size 11px
      outline none

  // One canvas over every lane row, pinned below the ruler while the rows
  // scroll past under it (see the template).  The line between two lanes is
  // drawn ON it, since there is no longer an element per lane to carry a border
  // (see ui/curvePaint.paintEdge).
  .auto-canvas
    grid-column 2
    position sticky
    top 30px
    align-self start
    min-height 0
    min-width 0
    overflow hidden

    .lane-view
      height 100%
</style>
