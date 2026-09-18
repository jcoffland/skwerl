<script>
import TimeRuler    from './TimeRuler.vue'
import LaneView     from '../ui/LaneView.vue'
import {PADX}       from '../ui/curveLane.js'
import mediaHolder  from '../ui/mediaHolder.js'
import docEditor, {docKeyOf} from '../ui/docEditor.js'
import editorKeys   from '../ui/editorKeys.js'
import registry, {parse, stemName} from '../engine/MediaRegistry.js'
import {elValue, elDataPath} from './uiElement.js'
import {stripDest, stripLabel, fmtOf} from '../ui/portDests.js'
import Input        from './Input.vue'
import PanelFile    from '../ui/PanelFile.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import PanelTools   from '../ui/PanelTools.vue'
import {makeTools}  from '../ui/panelTools.js'
import {wheelAct, wheelPx, isPan} from '../ui/pointer.js'
import {MAX_BARS, beatsFor} from '../engine/MusicalTime.js'
import {barBeats, barPulses, unitsPerBar, unitsPerBeat, snapPos, ticks, clamp,
  spanOf, posOf, fmtBar, fmtTime, secondsAt, extendLane}
  from '../engine/transport.js'

const GAP   = 4       // px between one lane's plot and the next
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


const FLAT = [{t: 0, v: 0}, {t: 1, v: 0}]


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
  components: {TimeRuler, LaneView, Input, PanelFile, PanelSteps, PanelTools},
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


  props: {
    compID: {type: String},
    comp:   {type: Object},
    lane:   {type: Number, default: 0},   // which one was clicked
  },


  // `zoomH` is the live lane height while zooming, before it is committed;
  // `win` the slice of the timeline on show, or null for the whole of it
  data() {
    return {sel: this.lane, hoverPos: null, hoverV: null, hoverLane: null,
      width: 600, left: 0,
      zoomH: null, win: null, scrollTop: 0, viewH: 200}
  },


  // Not reactive: the scroll bar drag in progress, on which pointer, and the
  // frame its next window move is waiting on (see onBarMove)
  created() {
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

    // Cover the song before anything is drawn.  A lane keeps the length it was
    // drawn over, so a song extended since then leaves a stretch of timeline
    // that cannot be drawn on at all (see extendLanes).
    this.extendLanes()
  },


  unmounted() {
    this.ro?.disconnect()
    clearTimeout(this._zoomT)
    cancelAnimationFrame(this.barRaf)
  },


  watch: {
    // ...and again if the song grows while the view is open
    songBars() {this.extendLanes()},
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
    minBars() {return MIN_BARS},
    maxBars() {return MAX_BARS},

    // The bag mediaHolder browses and saves: the selected lane's, addressed
    // exactly as its face element addresses it (see uiElement.elPath)
    ui()   {return {data: 'curves', index: this.sel}},
    port() {return undefined},         // a class component ignores it


    // --- the stack's own session (see ui/docEditor.js) ------------------------
    // Every curve in the stack, and the names beside them: a lane is named for
    // what it holds, so renaming it is part of the same session's work.
    docBag()   {return this.comp.data},
    docStamp() {return docKeyOf(this.comp.data?.curves)},
    docDesc()  {return 'edit lanes'},


    name() {return this.comp.name || 'Automation'},
    lanes() {return this.comp.data?.lanes ?? 1},

    // Local, so the watcher above has something to watch: a watcher named for a
    // `$root` property is watching a name this component does not have
    songBars() {return this.$root.songBars},
    snap()     {return this.comp.data?.snap ?? true},
    snapDiv()  {return this.comp.data?.snapDiv ?? '1/4'},
    snapDivs() {return SNAPS},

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
      return Array.from({length: this.lanes}, (_, i) => {
        const bars = this.comp.data?.curves?.[i]?.bars
        return 0 < bars ? bars : song
      })
    },


    // The selected lane's, which is the one the toolbar edits
    selBars() {return this.laneBars[this.sel] ?? this.songBars},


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
    laneSpecs() {
      const v = this.view
      const q = this.snapUnits

      return this.spans.map((s, i) => ({
        points: this.comp.data?.curves?.[i]?.points ?? FLAT,
        axis:   {start: v.start / s, end: v.end / s},
        snapTo: t => snapPos(v, t * s, q) / s,
      }))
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


    // ...and back, which is what the view reports a hover as.  The value stays
    // the lane's, and is the only part of the readout the ruler cannot work out.
    onHover(at, v, lane) {
      const w = this.view
      this.hoverPos  = at == null ? null : w.start + at * spanOf(w)
      this.hoverV    = v
      this.hoverLane = lane
    },


    // Where lane i's curve lives: its face element already says it -- `curves`
    // and the index -- so this asks it rather than repeating the path (see
    // uiElement.elDataPath)
    lanePath(i) {return elDataPath(this.comp, {...this.ui, index: i})},


    // What one session undoes back TO, and what leaving lays down to say so
    docOpen() {
      const d = this.comp.data
      return JSON.parse(JSON.stringify(
        {curves: d?.curves ?? null, labels: d?.labels ?? null}))
    },


    docExit(was) {
      const d = this.comp.data
      return {
        patch: [['set', ['data', 'curves'],
          JSON.parse(JSON.stringify(d?.curves ?? null))],
        ['set', ['data', 'labels'],
          JSON.parse(JSON.stringify(d?.labels ?? null))]],
        inverse: [['set', ['data', 'curves'], was.curves],
          ['set', ['data', 'labels'], was.labels]],
      }
    },


    // A lane's bag, detached from Vue's proxies so it can go to the worker.
    // Undefined for a lane that has never been drawn on -- which is why edits
    // replace the whole bag: a patch op cannot create one on the way past (see
    // engine/Patch.js), and `curves` starts empty.
    bag(i) {
      const at = elValue(this.comp, {...this.ui, index: i})
      return at == undefined ? undefined : JSON.parse(JSON.stringify(at))
    },


    // A loaded curve names its lane.  A stack of lanes is unreadable without
    // names, and the file's own is the only name a curve has -- the contents
    // hold none (see mediaSave.SAVABLE.Curve).  Loading several names each lane
    // it fills, since they land on lanes the drop never mentioned.
    //
    // It overwrites a name already there: the lane now holds a different curve,
    // so a name describing the old one would be worse than none.
    mediaAlso(ui, uri, patch, inverse) {
      if (!uri) return

      const i    = ui.index ?? 0
      const name = stemName(parse(uri).path)
      const prev = this.comp.data?.labels?.[i]
      if (!name || name === prev) return

      patch.push(['set', ['data', 'labels', i], name])
      inverse.push(['set', ['data', 'labels', i], prev])
    },


    // Blank and unset are the same lane name, so clearing an empty one is not
    // an edit -- Input hands back undefined for a field emptied, and `labels`
    // holds '' for one never filled in
    setLabel(i, text) {
      const prev = this.label(i)
      if (prev === (text ?? '')) return
      this.hostEditAt(['data', 'labels', i], text, prev, 'name lane')
    },


    // Committed edit: the lane's whole bag (see bag)
    laneSet(i, next, prev, desc) {
      const at = this.lanePath(i)
      this.hostEdit([['set', at, next]], [['set', at, prev]], desc)
    },


    // Every lane one gesture touched, as ONE undo step -- which is the thing a
    // canvas per lane could not do: the lanes had no way to know they were part
    // of the same gesture, so a band select across four of them and a Delete was
    // four steps to undo.
    //
    // Drawing on a lane is also what pins its LENGTH: from here the curve
    // carries it and the song's own length never touches it again.
    onChange(list) {
      const patch = [], inverse = []

      for (const {lane, points} of list) {
        const at   = this.lanePath(lane)
        const prev = this.bag(lane)

        patch.push(['set', at,
          {...prev, points, bars: prev?.bars || this.laneBars[lane]}])
        inverse.push(['set', at, prev])
      }

      this.hostEdit(patch, inverse,
        `edit lane${1 < patch.length ? 's' : ''}`)
    },


    // Grow every lane shorter than the song, so the whole timeline can be drawn
    // on.  The compensation that keeps the shape where it is in time -- and the
    // reason this cannot change the sound -- is in transport.extendLane.
    //
    // Done here rather than from the song-length change itself, for two
    // reasons: the lanes only have to be long enough by the time someone looks
    // at them, and an Automation nested inside a CLOSED compound cannot be
    // reached by an `edit` from the top level at all
    // (ComponentGraph._resolveComp is a flat lookup, not a path walk).
    extendLanes() {
      const song  = Math.min(this.songBars, MAX_BARS)
      const patch = [], inverse = []

      for (let i = 0; i < this.lanes; i++) {
        const prev = this.bag(i)
        const next = extendLane(prev, song)
        if (!next) continue

        patch.push(['set', this.lanePath(i), next])
        inverse.push(['set', this.lanePath(i), prev])
      }

      // One undo step for the lot, and none at all when nothing was short
      if (patch.length)
        this.hostEdit(patch, inverse,
          `extend lane${patch.length > 1 ? 's' : ''}`)
    },


    // How long the selected lane's curve is.  Nothing is rescaled: saying a
    // curve is eight bars long says the shape happens over eight bars, so the
    // points stay where they are and the time under them changes.
    setBars(text) {
      const bars = clamp(+text || 0, MIN_BARS, MAX_BARS)
      const prev = this.bag(this.sel)
      if (bars == prev?.bars) return
      this.laneSet(this.sel, {...prev, bars}, prev, 'lane length')
    },


    // Live worker-only shape while dragging (no undo entry)
    onPreview(list) {
      this.hostPreview(list.map(({lane, points}) =>
        ['set', this.lanePath(lane), {...this.bag(lane), points}]))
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


    resetLane() {this.onChange([{lane: this.sel, points: FLAT.map(p => ({...p}))}])},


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

        return {points, bars: 0 < bars ? bars : this.songBars}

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
.automation-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  //- Open and Save, then Undo and Redo, then this editor -- the run every panel
  //- toolbar opens with (see ui/PanelFile.vue).  The pair acts on the SELECTED
  //- lane, which is what its tooltips say.
  .auto-bar.panel-bar(v-help)
    PanelFile(:openTitle="`Open a curve into lane ${sel + 1}`",
      :saveTitle="`Save lane ${sel + 1} to the library`",
      @open="browsing = 'open'", @save="saveToLibrary")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    .pb-rule
    button(v-help="'tool.snap'", :class="{on: snap}", @click="setSnap(!snap)",
      title="Snap to the grid (hold Alt to ignore it)")
      MagnetIcon(:size="14")
    select.auto-snap(v-help="'part.snap'", :value="snapDiv",
      title="What the snap lands on",
      @change="setPref('snapDiv', $event.target.value, 'snap step')")
      option(v-for="d in snapDivs", :value="d") {{d}}
    //- Not the eraser: that is the lane view's own tool, further along this
    //- same bar, and it acts on the SELECTED points rather than the lane
    button(v-help="'tool.reset-lane'", @click="resetLane",
      :title="`Clear lane ${sel + 1}`")
      RotateCcwIcon(:size="14")
    button(v-help="'tool.del-lane'", @click="delLane",
      :title="`Delete lane ${sel + 1} and its wires`")
      Trash2Icon(:size="14")
    label.auto-bars(v-help="'part.bars'",
      :title="`How many bars lane ${sel + 1} is drawn over`")
      | bars
      //- Input, not a bare field: a bound `value` is re-patched over what is
      //- being typed on every re-render, and this re-renders on every pointer
      //- move (the cursor readout) and every transport frame
      Input(type="number", step="any", :min="minBars", :max="maxBars",
        :modelValue="+selBars.toFixed(3)", @change="setBars($event)")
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
      LaneView(:lanes="laneSpecs", :margins="margins", :rowH="laneH",
        :gap="gap", :scrollTop="scrollTop", :handles="0.5", :snap="snap",
        :gridLines="gridLines", :loop="loopWin", :cursor="cursorAt",
        :head="headAt", :defaultPoints="flat", :valueFmt="laneFmt",
        @pick="sel = $event", @hover="onHover",
        @preview="onPreview", @change="onChange")

  //- Under the stack rather than in it, so it stays put while the lanes scroll
  .auto-scroll(ref="scroll", @wheel="onWheel")
    .auto-track(ref="track", :style="{marginLeft: left + 'px', width: width + 'px'}",
      title="Drag to scroll; Ctrl-wheel to zoom",
      @pointerdown="onBar", @pointermove="onBarMove", @pointerup="onBarUp",
      @pointercancel="onBarUp", @lostpointercapture="onBarUp")
      .auto-thumb(:style="thumb")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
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
