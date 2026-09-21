<script>
import MIDIFile    from '../algo/MIDIFile.js'
import registry    from '../engine/MediaRegistry.js'
import mediaHolder from '../ui/mediaHolder.js'
import elemLeaf    from '../ui/elemLeaf.js'
import elBox       from '../ui/elBox.js'
import editorKeys  from '../ui/editorKeys.js'
import docEditor   from '../ui/docEditor.js'
import rollDraw, {KEYW, EDGE, LANEH, clamp, pc} from '../ui/rollDraw.js'
import {extend, ctrlKey, isPan, isRemove, lockAxis, freeform, wheelAct,
  wheelPx, fine} from '../ui/pointer.js'
import {typing} from '../ui/keys.js'
import {deleteTime, insertTime, duplicateTime} from '../algo/timeRange.js'
import TOOLS, {BY_KEY, MODES, MODE_SEL, LANE_DEF, LANE_SEL}
  from '../ui/rollTools.js'
import {PLAY_ICONS} from '../algo/PlayHead.js'
import Random       from '../algo/Random.js'
import {mix32}      from '../algo/seed.js'
import {patternLen} from '../engine/mediaDrop.js'
import {kindOf}     from '../engine/clipKinds.js'
import {MIN_LEN, regionOf, regionTo} from '../engine/clips.js'
import {MINDUR, SCALES} from '../engine/note.js'
import PopupMenu    from './PopupMenu.vue'
import Select       from './Select.vue'
import Input        from './Input.vue'

let clipboard = null                        // shared across piano rolls

// The editor's own stream, for the commands that need a wobble.  Seeded once
// per session and shared by every roll -- these are one-shot edits, not a DSP
// stream, so what matters is only that it is not the global `Math.random`
// every other part of the app is drawing from (see algo/seed.js).
const rand = new Random(mix32(Date.now()))

// What a span of TIME can be done to, as against what the NOTES in it can be
// -- which is the whole tool row, and reaches them already because the range
// selected them as it was drawn (see commitTime).  These four move time
// itself, which nothing else here does.
const TIME_MENU = [
  {label: 'Set loop region (Ctrl-L)', fn: 'loopToSel'},
  {type: 'separator'},
  {label: 'Delete time',    fn: 'deleteTime'},
  {label: 'Insert time',    fn: 'insertTime'},
  {label: 'Duplicate time', fn: 'duplicateTime'},
]

// How far a press moves before it counts as a drag (px).  What it decides is
// what the press did to the SELECTION, which is settled on the way up: see
// startNote.
const TRAVEL = 3


// A cheap key over the patterns, for deciding whether a stored history still
// describes the notes that are actually there (see `mounted`).  FNV-1a, exactly
// as the frame document keys its own (see engine/frameDoc.docKey).
const fold = (h, v) => Math.imul(h ^ (v | 0), 0x01000193)

function patKey(patterns) {
  let h = 0x811c9dc5
  const num = v => {h = fold(h, Math.round((+v || 0) * 1e6))}

  for (const p of patterns ?? []) {
    num(p?.len)
    for (const n of p?.notes ?? []) {
      num(n?.t); num(n?.dur); num(n?.note)
      num(n?.vel); num(n?.pres); num(n?.glide)
    }
  }

  return h
}


// The Piano Roll editor: the roll at a size worth editing at, under a toolbar
// of the settings that drive it.  Mounted by the face element wherever there is
// room for one -- which is the bottom panel (see ui/PianoRoll.vue and elBox.js)
// -- exactly as a Beat Seq brings BeatSeqEditor with it, so a compound's face
// opens the same editor with no special case.
//
// What it draws is the rollDraw mixin; what is here is the gestures, the
// selection, the clipboard, recording, banks and the library -- everything a
// thumbnail has no use for.
export default {
  name: 'PianoRollEditor',
  components: {Input, PopupMenu, Select},
  // `docEditor` LAST: it owns the edit surface `mediaHolder` also brings in
  mixins:    [mediaHolder, elBox, elemLeaf, rollDraw, editorKeys, docEditor],
  mediaKind: 'midi',
  // How far back the roll's own stack reaches.  Higher than the frame editor's
  // 100: an entry here is a handful of note ops, not a whole frame
  // description, so the same room costs a fraction as much to carry.
  histMax:   400,

  // The roll owns the scope, so it owns the step: a hundred note edits here are
  // a hundred entries on the pattern and ONE on the project, pushed on the way
  // out.  The same second scope the frame editor keeps, for the same reason --
  // see ui/FrameEditor.vue and docs/Wavetable_Editor.md, Undo.
  //
  // Provided as well, so a view mounted inside would write through here rather
  // than around it (see ui/editHost.js).
  provide() {return {editHost: this}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    el:     {type: Object, default: {}},   // the face element that opened this
    config: {type: Object, default: {}},   // state.pattern port
    // A pattern this editor is opened ON, rather than the component's own: the
    // path into `config.data` where it lives.  A Lanes note clip is one (see
    // ui/rollDraw.patPath).  Absent, it edits its own component.
    bag:    {type: Array, default: null},

    // ...and where the CLIP lives, where a clip is what was opened.  The same
    // place as `bag` here -- a note clip IS a pattern -- and asked separately
    // because it is a different question: a seq clip's pattern sits one level
    // inside its clip (see ui/panels/Lanes.vue).
    clipAt: {type: Array, default: null},
  },

  emits: ['close'],


  data() {
    return {
      pxPerBeat: 40,                         // x zoom
      rowH:      12,                         // y zoom (semitone height)
      scrollX:   0,                          // beats at left edge
      topNote:   84,                         // MIDI note at top edge
      tip:       '',                         // tooltip for what is hovered
      hoverBeat: null,                       // where the pointer last was
      foldTop:   0,                          // first folded row on show
      selected:  new Set(),
      drag:      null,
      importData: null,
      recording: false,                      // capturing live MIDI
      stepping:  false,                      // step input: keys write at `cue`
      cue:       0,                          // ...where the next note lands
      // What the left button does (see ui/rollTools.js).  NOT a pref: a
      // pattern that reopened in Erase is a trap, so every open is Pointer.
      tool:      'point',
      // The region a band or a Time drag left behind, in beats and pitches:
      // {b0, b1, n0, n1, time}.  It STAYS after the drag that made it, since
      // its edges are how it is adjusted (see selEdge); `time` says it spans
      // every pitch and owns the right button.
      sel:       null,
      menuOn:    false,                      // ...and its menu, laid down once
    }
  },


  // None of them reactive: `recPending` is note -> {beat, vel} while held,
  // `held` the notes down while stepping, and `pending`/`added` what a commit
  // has told the host but the echo has not brought back yet (see noteNow).
  // The session's own bookkeeping -- what it undoes back to, whether anything
  // has been done, the pending autosave -- is `docEditor`'s (see
  // ui/docEditor.js).
  created() {
    this.recPending = new Map()
    this.held       = new Set()
    this.pending    = new Map()      // index -> the fields a commit set
    this.added      = []             // ...the notes it wrote
    this.pendingList = null          // ...or the whole list it replaced
  },


  computed: {
    // What the media mixin and the shared drawing address: the face element
    // this editor stands in for (see rollDraw and mediaHolder)
    ui()      {return this.el},
    editing() {return true},
    laneOn()  {return !!this.lane},
    rulerH()  {return 18},
    folded()  {return !!this.data.fold},

    // Only the pitch rows holding notes, highest first (see rollDraw)
    foldRows() {
      if (!this.folded) return null
      const s = new Set()
      for (const n of this.pattern.notes) s.add(n.note)
      return s.size ? [...s].sort((a, b) => b - a) : null
    },

    // Editing prefs live in config.data, so they survive closing the panel and
    // are one setting however many places draw the component (cf. BeatSeq's
    // div).  `snap` is one of them, on the mixin: the picture is drawn from it.
    lane() {return this.data.lane ?? ''},    // '' | vel | pres | glide


    // The active mode, and what the roll wears while it is on
    modeSel()    {return MODE_SEL},
    mode()       {return MODES.find(m => m.id == this.tool) ?? MODES[0]},
    toolCursor() {return this.mode.cursor},
    toolTip()    {return `${this.mode.name} — ${this.mode.hint} (1-5)`},
    timeMenu()   {return TIME_MENU},

    // The other two dropdowns that are down to a glyph on the bar.  A tooltip
    // each, because what they are is no longer written beside them.
    laneSel()   {return LANE_SEL},
    playIcons() {return PLAY_ICONS},
    laneTip()   {return `Edit lane: ${LANE_SEL.labels[this.lane]}`},
    playTip()   {
      return `What a gate edge starts: ${this.leaf.inputs.play?.value}`
    },


    // Everything this writes is the COMPONENT's own -- the patterns, which one
    // is on show, the scale -- and not one element's subtree of config.data, so
    // it addresses the root of it and not `elDataPath`.  A Piano Roll has no
    // per-element division of its data: the element IS the component's view.
    notesPath() {return [...this.patPath, 'notes']},


    // Whether this editor owns a LIST of patterns.  It does when it is editing
    // its own component; it does not when a host opened it on one bag -- a
    // Lanes clip IS a pattern and there is no bank to switch to (see
    // ui/rollDraw.patPath, docs/Lanes.md).
    //
    // Everything below that reads `data.patterns` is bank machinery and is only
    // reachable when this is true.  Without it the bank readout alone crashed
    // the whole panel the moment a note clip was opened (Joseph, 2026-09-20).
    banked() {return !this.bag},


    bankLabel() {
      const d = this.data
      if (!this.banked) return ''

      return `${d.pattern + 1}/${d.patterns.length}`
    },


    bars() {return Math.max(1, Math.round(this.patBeats / this.barBeats))},


    // --- opened on a CLIP ------------------------------------------------------
    // A note clip on a Lanes lane, or null where this is a component's own
    // pattern.  The two differ in exactly two places and both are here: how long
    // the content is, and where the play region lives (see docs/Lanes.md).
    clipNow() {return this.clipAt ? this.pattern : null},


    // The pattern's length in BEATS.  A component's pattern carries its own; a
    // clip carries BARS, and its `len` is how much LANE it covers -- a different
    // number entirely, which this view read as beats and laid a bar's worth of
    // notes across a grid one beat long (Joseph, 2026-09-20).
    //
    // Through the kind, which is the one place that says what a content's own
    // units are (see clipKinds.NoteClip.units).
    patBeats() {
      return this.clipNow
        ? kindOf(this.clipNow).units(this.clipNow, {beats: this.barBeats})
        : this.pattern.len || 1
    },


    // What plays, as 0..1 of the pattern: a component holds it on two inputs, a
    // clip holds it as its play region -- the same region a curve's two markers
    // move and a wave editor's selection sets (see clips.regionOf)
    start() {
      if (!this.clipNow) return this.leaf.inputs.start?.value ?? 0
      return regionOf(this.clipNow, this.patBeats).from / this.patBeats
    },

    end() {
      if (!this.clipNow) return this.leaf.inputs.end?.value ?? 1
      return regionOf(this.clipNow, this.patBeats).to / this.patBeats
    },

    scaleNames() {return Object.keys(SCALES)},
    channel()    {return this.data.channel ?? 0},
    tools()      {return TOOLS},

    // What a command names in its tooltip: how far it reaches
    scope() {
      const n = this.selected.size
      return n ? `${n} selected note${n == 1 ? '' : 's'}` : 'the whole pattern'
    },


    noteCount() {return this.pattern.notes.length},


    // --- the pattern's own stack (see ui/docEditor.js) ------------------------
    // Where the notes and the history live, and what says whether a stored
    // history still describes the notes it was made against
    docBag()   {return this.data},
    docStamp() {
      return patKey(this.bag ? [this.pattern] : this.data?.patterns)
    },
    docDesc()  {return 'edit notes'},


    // The loop range in bars, which the two markers otherwise only imply
    loopText() {
      const bb = this.barBeats
      const at = f => +(f * this.patBeats / bb + 1).toFixed(2)
      return `${at(this.start)} – ${at(this.end)}`
    },
  },


  watch: {
    pxPerBeat() {this.draw()},
    rowH()      {this.draw()},
    scrollX()   {this.draw()},
    topNote()   {this.draw()},
    foldTop()   {this.draw()},
    cue()       {this.draw()},
    stepping()  {this.draw()},
    sel() {this.draw()},


    // A region belongs to the tool that made it: left lying about under Draw
    // it is a wash over the notes that nothing acts on
    tool() {
      this.sel = null
      if (this.$refs.room) this.$refs.room.style.cursor = this.toolCursor
      this.draw()
    },


    // The echo, which is what a held commit was waiting for: `command` only
    // SENDS, and the config is written when the worker sends the edit back
    // (see App.command and ui/editHost.js).  The notes changing IS that echo,
    // so what was being held for it can go.
    //
    // The NOTES and not `data`: the session's undo stack lives in
    // `data.history` and is pushed to SYNCHRONOUSLY by the very edit that took
    // the hold (see ui/docEditor.js, hostEdit).  Watching the whole bag let go
    // of it one line after it was taken, and the flash it exists to stop was
    // still there (Joseph, 2026-09-11).
    //
    // It draws as well as clearing: the mixin's own watcher runs first, so the
    // frame it drew still had the hold in it.
    'pattern.notes': {deep: true, handler() {
      if (!this.pending.size && !this.added.length && !this.pendingList) return
      this.pending.clear()
      this.added.length = 0
      this.pendingList  = null
      this.draw()
    }},


    // A note is addressed by its INDEX -- there are no note ids -- so a list
    // that shrank leaves the selection pointing past the end of it: an undo, a
    // bank switch, an import, or one of the commands that rewrites the whole
    // list.  Reading one of those threw.  Pruned here so every path that
    // iterates the selection sees only notes that exist (see selIdx).
    noteCount(n) {
      if (![...this.selected].some(i => n <= i)) return
      this.selected = new Set([...this.selected].filter(i => i < n))
      this.draw()
    },
  },


  mounted() {
    // Non-passive so preventDefault() blocks page scroll / browser zoom
    this.$refs.room.addEventListener('wheel', this.onWheel, {passive: false})
    window.addEventListener('keydown', this.onEscKey)
    this.fitToNotes()
  },


  unmounted() {
    this.$refs.room?.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('keydown', this.onEscKey)

    const mh = this.$root.engine?.midiHandler
    if (this.recording) mh?.off('note', this.onRecMIDINote)
    if (this.stepping)  mh?.off('note', this.onStepNote)
    if (this.recording || this.stepping) this.previewAllOff()
  },


  methods: {
    snapTo(b, e, round) {
      if (e && freeform(e)) return b
      return round(b / this.snap) * this.snap
    },


    // --- the session scope (see ui/docEditor.js) ------------------------------
    // What one session undoes back TO, and what leaving lays down to say so.
    // Which pattern is on show goes with the notes: switching bank mid-session
    // is part of what the session did.
    docOpen() {
      const raw = v => JSON.parse(JSON.stringify(v ?? null))

      // Opened on one bag there is no list and no "which one": the session is
      // that pattern, and undoing back to it is one `set`.
      if (!this.banked) return {one: raw(this.pattern)}

      return raw({patterns: this.data.patterns, pattern: this.data.pattern})
    },


    docExit(was) {
      const d   = this.data
      const raw = v => JSON.parse(JSON.stringify(v ?? null))

      if (!this.banked) return {
        patch:   [['set', this.patPath, raw(this.pattern)]],
        inverse: [['set', this.patPath, was.one]],
      }

      return {
        patch:   [['set', ['data', 'patterns'], raw(d.patterns)],
          ['set', ['data', 'pattern'], d.pattern]],
        inverse: [['set', ['data', 'patterns'], was.patterns],
          ['set', ['data', 'pattern'], was.pattern]],
      }
    },


    // A note is addressed by its index, and a step just rewrote the list
    docStep() {this.selected = new Set()},


    // Every change to the NOTES comes through here (see docEditor.hostEdit)
    edit(patch, inverse, desc) {this.hostEdit(patch, inverse, desc)},


    // ...and a SETTING, which is applied and persisted with no undo entry at
    // all.  Nothing about the pattern changed: the snap an edit lands on, the
    // lane on show, whether the roll is folded, the scale the grid is lit by
    // and the channel recording listens to are all state about the editor.
    setPref(key, val) {
      if (val === this.data?.[key]) return
      this.hostSet([['set', ['data', key], val]], 'set ' + key)
    },


    // The selection, as indices that are still notes.  The watcher on
    // `noteCount` prunes it, but an edit reaches the graph by the WORKER ECHO
    // and a read can land in between -- so every path that dereferences the
    // selection goes through this rather than iterating the Set.
    selIdx() {
      const n = this.noteTotal()
      return [...this.selected].filter(i => i < n)
    },


    // A note as the host will have it once the echo lands: the fields a
    // just-released drag committed, over the ones the config still holds.
    //
    // An edit is applied by the ECHO (see the `data` watcher), so for the
    // round trip after a release the config still says where the note WAS --
    // and a note let go of flashed back to where it started before jumping to
    // where it had been put (Joseph, 2026-09-11).  Every read of a note's
    // geometry goes through here, the ones that build the next edit included:
    // a second drag inside that window must start from what the first one set,
    // or its inverse puts back a value that was already undone.
    noteNow(i) {
      if (this.pendingList) return this.pendingList[i]
      const n = this.pattern.notes[i]
      const p = n && this.pending.get(i)
      return p ? {...n, ...p} : n
    },


    // ...the whole of it, for the commands that read every note, and how many
    // there are, for the loop that draws them (rollDraw.renderScene)
    notesNow() {
      return this.pendingList ?? this.pattern.notes.map((n, i) => this.noteNow(i))
    },

    noteTotal() {return this.pendingList?.length ?? this.pattern.notes.length},


    // Where the next note WRITTEN lands: the end of the list the host will
    // have, which is longer than the one here by whatever has been written and
    // not echoed back yet.  Two notes drawn inside one round trip would
    // otherwise both claim the same index.
    addIndex() {return this.noteTotal() + this.added.length},


    // ...what puts a commit there, by the same fields it patched
    hold(i, fields) {
      this.pending.set(i, {...this.pending.get(i), ...fields})
    },


    // ...and for the notes an edit ADDS, which have no index to hold yet: they
    // are drawn over the roll until the echo brings them into the pattern
    holdAdd(notes) {this.added.push(...notes.map(n => ({...n})))},


    hitTest(x, y) {
      const n = this.yToNote(y)

      for (let i = this.noteTotal() - 1; 0 <= i; i--) {
        const note = this.noteNow(i)
        if (note.note != n) continue
        const x0 = this.beatToX(note.t)
        const x1 = this.beatToX(note.t + note.dur)
        if (x < x0 || x1 < x) continue
        // A handle never eats more than half the note, so a short one keeps a
        // body to grab and both ends stay reachable
        const w = Math.min(EDGE, (x1 - x0) / 2)
        return {i, edge: x1 - w <= x ? 'r' : x <= x0 + w ? 'l' : null}
      }

      return null
    },


    onPointerDown(e) {
      if (isRemove(e)) return                // right button: delete (contextmenu)

      e.preventDefault()
      e.stopPropagation()
      this.$refs.room.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.room.focus()
      this.clearGridSelection()              // editing notes deselects comps

      const x = this.startX = this.px(e)
      const y = this.startY = this.py(e)

      if (isPan(e)) {                        // middle button: pan
        this.drag = {mode: 'pan', scroll0: this.scrollX, top0: this.topNote,
          foldTop0: this.foldTop}
        this.$refs.room.style.cursor = 'grabbing'
        return
      }

      if (y < this.rulerH) {                 // the ruler: markers, then zoom
        if (x < KEYW) return
        const m = this.nearMarker(x)
        if (m) return this.startMarker(m)
        this.drag = {mode: 'ruler', x0: x, beat0: this.xToBeat(x),
          ppb0: this.pxPerBeat}
        this.$refs.room.style.cursor = 'zoom-in'
        return
      }

      if (this.lane && KEYW <= x && this.laneTop() <= y)
        return this.startLane(x, y)

      if (x < KEYW) {                        // piano key column: audition only
        const n = this.yToNote(y)
        this.sendPreview(n)
        this.drag = {mode: 'key', note: n}
        this.$refs.room.style.cursor = 'pointer'
        this.draw()
        return
      }

      // Everything above this line means the same whichever tool is active --
      // the ruler zooms, the keys audition, the lane writes.  What a press on
      // the ROLL does is the tool's (see ui/rollTools.js).
      //
      // An edge of the region first, whatever the tool: it is a handle, and a
      // handle you cannot take hold of because a note is under it is no handle.
      const edge = this.selEdge(x, y)

      // The Time tool comes before the hit test because a span of time is
      // dragged over notes as often as over gaps; the rest read it first.
      if (edge) this.startSelEdge(edge)
      else if (this.tool == 'time' && !extend(e)) this.startTime(x, e)
      else {
        const hit = this.hitTest(x, y)

        if (this.tool == 'erase' || this.tool == 'cut')
          this.startStrike(hit, x, e)
        else if (hit) this.startNote(hit, e)
        else if (extend(e) || this.tool != 'draw') this.startMarquee(x, y, e)
        else this.startCreate(x, y, e)
      }

      this.$refs.room.style.cursor = this.cursor(this.drag.mode)
      this.draw()
    },


    cursor(mode) {
      if (mode == 'move')   return 'move'
      if (mode == 'resize') return 'ew-resize'
      if (mode == 'sel')    return this.edgeCursor(this.drag)
      if (mode == 'create' || mode == 'marquee') return 'crosshair'
      return this.toolCursor
    },


    // Where the region is on screen, UNCLIPPED -- a scrolled-away edge has to
    // land off the grid, or the top of it would answer as a handle wherever
    // the view happens to be.  Drawing clips it (see drawSel).
    //
    // A time range is the full grid height: what it holds is a span of time
    // and every pitch there is.
    selRect() {
      const s = this.sel
      if (!s) return null

      return {
        x0: this.beatToX(s.b0),
        x1: this.beatToX(s.b1),
        y0: s.time ? this.rulerH : this.noteToY(s.n1),
        y1: s.time ? this.laneTop() : this.noteToY(s.n0) + this.rowH,
      }
    },


    // Which edge of it a point is on, as {ex, ey} in -1/0/1 -- x0/x1 and the
    // low/high pitch.  That pair is also what a drag on the handle moves, so
    // there is one description of a corner and not four.
    selEdge(x, y) {
      const r = this.selRect()
      if (!r || x < r.x0 - EDGE || r.x1 + EDGE < x) return null
      if (y < r.y0 - EDGE || r.y1 + EDGE < y) return null

      const ex = Math.abs(x - r.x0) <= EDGE ? -1
        : Math.abs(x - r.x1) <= EDGE ? 1 : 0
      const ey = this.sel.time ? 0
        : Math.abs(y - r.y0) <= EDGE ? 1
          : Math.abs(y - r.y1) <= EDGE ? -1 : 0

      return ex || ey ? {ex, ey} : null
    },


    edgeCursor(g) {
      if (!g.ey) return 'ew-resize'
      if (!g.ex) return 'ns-resize'
      // Top-left and bottom-right lie along one diagonal, the other two along
      // the other
      return (g.ex < 0) == (0 < g.ey) ? 'nwse-resize' : 'nesw-resize'
    },


    startSelEdge(g) {
      // No base: the region IS the selection once it is being adjusted, so
      // what it no longer covers is let go (see selectSel).  `sel0` is what
      // Escape puts back.
      this.drag = {mode: 'sel', ...g, base: new Set(), sel0: {...this.sel}}
    },


    // A press on a note.  What it does to the SELECTION waits for the release:
    // a press on something already selected must leave it alone, or a Ctrl-drag
    // copies everything EXCEPT the note under the pointer, and a plain drag of
    // a chord collapses it to one note before it has moved (Joseph,
    // 2026-09-11).  `pick` is what the release settles if nothing moved.
    startNote(hit, e) {
      const had = this.selected.has(hit.i)

      if (!had) {
        if (!extend(e) && !ctrlKey(e)) this.selected.clear()
        this.selected.add(hit.i)
      }

      const how = {pick: had ? hit.i : -1, shift: extend(e), copy: ctrlKey(e)}

      this.drag = hit.edge ? {mode: 'resize', edge: hit.edge, dDur: 0, ...how}
        : {mode: 'move', dBeat: 0, dNote: 0, t0: this.noteNow(hit.i).t,
          ...how}
    },


    // Empty space with nothing to write there: a band that selects what it
    // covers, live, as it is dragged.  Plain it REPLACES the selection and
    // Shift adds to it -- the layout-surface rule, reached here by the Pointer
    // tool or by Shift (see docs/Mouse_Input.md).
    //
    // `base` is what the band is added TO, held so a note the band has left
    // again is dropped again: the selection is recomputed on every move rather
    // than accumulated (see selectSel).
    startMarquee(x, y, e) {
      this.drag = {mode: 'marquee', b0: this.xToBeat(x), n0: this.yToNote(y),
        base: extend(e) ? new Set(this.selected) : new Set()}
      this.sel = null
    },


    // The Draw tool's press: a note of one step, which the drag then sizes
    // from whichever end it is pulled (see onPointerMove)
    startCreate(x, y, e) {
      this.selected.clear()
      const t = Math.max(0, this.snapTo(this.xToBeat(x), e, Math.floor))
      this.drag = {mode: 'create', t0: t, end: t + this.snap,
        note: {t, note: clamp(this.snapPitch(this.yToNote(y)), 0, 127),
          dur: this.snap, vel: 0.8}}
      this.sendPreview(this.drag.note.note)   // audition while drawing
    },


    // Erase and Cut are one gesture with two commits: what the pointer crosses
    // while the button is down is remembered and drawn as good as gone, then
    // applied on release -- so a sweep through a chord is ONE undo step, and
    // the indices it holds cannot move under it on the way.
    startStrike(hit, x, e) {
      this.drag = {mode: this.tool, hit: new Map(), at: 0}
      this.strike(hit, x, e)
    },


    // ...one note into that sweep.  What is kept is where the cut lands; an
    // erase has nothing to remember but that the note was touched.
    strike(hit, x, e) {
      const d = this.drag
      if (d.mode == 'cut')
        d.at = Math.max(0, this.snapTo(this.xToBeat(x), e, Math.round))

      if (!hit || d.hit.has(hit.i)) return
      if (d.mode == 'erase') return d.hit.set(hit.i, true)

      // A cut that would leave nothing on one side of it is not a cut
      const n = this.noteNow(hit.i)
      if (d.at < n.t + MINDUR || n.t + n.dur - MINDUR < d.at) return
      d.hit.set(hit.i, d.at)
    },


    // The Time tool's press: the same band, spanning every pitch
    startTime(x, e) {
      this.drag = {mode: 'time', b0: this.timeAt(x, e), base: new Set()}
      this.sel  = null
    },


    // Where a time-range edge lands: on the snap, inside the pattern
    timeAt(x, e) {
      return clamp(this.snapTo(this.xToBeat(x), e, Math.round), 0,
        this.patBeats)
    },


    onPointerMove(e) {
      const x = this.px(e)
      const y = this.py(e)
      const d = this.drag

      if (!d) return this.hover(x, y)

      // Whether this press has become a drag, which is what the release asks
      // before it touches the selection (see startNote)
      if (!d.moved && TRAVEL <
        Math.abs(x - this.startX) + Math.abs(y - this.startY)) d.moved = true

      if (d.mode == 'pan') {
        this.scrollX = Math.max(0,
          d.scroll0 - (x - this.startX) / this.pxPerBeat)
        const rows = (y - this.startY) / this.rowH
        if (this.foldRows) this.foldTop = this.clampFold(d.foldTop0 - rows)
        else this.topNote = this.clampTop(d.top0 + rows)
        return
      }

      // A drag in the ruler zooms about where it started, as Live's does
      if (d.mode == 'ruler') {
        const f = Math.exp(-(y - this.startY) * 0.01)
        this.pxPerBeat = clamp(d.ppb0 * f, 8, 200)
        this.scrollX   = Math.max(0,
          d.beat0 - (d.x0 - KEYW) / this.pxPerBeat)
        return
      }

      if (d.mode == 'marker') {
        const L = this.patBeats
        let frac = clamp(this.snapTo(this.xToBeat(x), e, Math.round), 0, L) / L
        if (d.port == 'start') frac = Math.min(frac, this.end)
        else frac = Math.max(frac, this.start)
        d.frac = frac
        this.draw()
        return
      }

      if (d.mode == 'key') {
        const n = this.yToNote(y)
        if (n != d.note) {
          this.sendPreview(d.note, false)
          this.sendPreview(n)
          d.note = n
          this.draw()
        }
        return
      }

      if (d.mode == 'lane') {
        d.val = this.laneVal(y)
        this.previewLane()                                     // live audio
        return this.draw()
      }

      if (d.mode == 'erase' || d.mode == 'cut') {
        this.strike(this.hitTest(x, y), x, e)
        return this.draw()
      }

      // The three that drag a region out or reshape one.  Each writes `sel`
      // and then takes the selection off it, so what is held always matches
      // what is drawn -- there is no "on release" step to get them back in
      // line (Joseph, 2026-09-11).
      if (d.mode == 'time') {
        const b = this.timeAt(x, e)
        this.sel = {b0: Math.min(d.b0, b), b1: Math.max(d.b0, b),
          n0: 0, n1: 127, time: true}
        return this.selectSel(d.base)
      }

      if (d.mode == 'marquee') {
        const b = this.xToBeat(x)
        const n = this.yToNote(y)
        this.sel = {b0: Math.min(d.b0, b), b1: Math.max(d.b0, b),
          n0: Math.min(d.n0, n), n1: Math.max(d.n0, n), time: false}
        return this.selectSel(d.base)
      }

      if (d.mode == 'sel') return this.dragSelEdge(d, x, y, e)

      if (d.mode == 'move') {
        // Shift locks the drag to the axis it has moved furthest along, as
        // FL's does -- transposing a chord without nudging its timing, or the
        // other way round, is otherwise a very steady hand
        const lock = lockAxis(e) && (Math.abs(x - this.startX) <
          Math.abs(y - this.startY) ? 'y' : 'x')

        // What snaps is the grabbed note's START, not the distance travelled:
        // a note written off the grid lands ON it, and the rest of the
        // selection keeps its timing relative to that one
        const raw = this.xToBeat(x) - this.xToBeat(this.startX)
        d.dBeat = lock == 'y' ? 0
          : this.snapTo(d.t0 + raw, e, Math.round) - d.t0
        d.dNote = lock == 'x' ? 0
          : this.yToNote(y) - this.yToNote(this.startY)

      } else if (d.mode == 'resize') {
        d.dDur = this.xToBeat(x) - this.xToBeat(this.startX)   // raw delta
        d.free = freeform(e)
        this.previewResize()                                   // live audio
      }

      // Pulled right the note grows from where it was written; pulled left of
      // that the START moves and the end holds, so a note can be drawn out
      // either way without going back for the left edge afterwards
      else if (d.mode == 'create') {
        const back = x < this.startX
        const b    = this.snapTo(this.xToBeat(x), e,
          back ? Math.floor : Math.ceil)

        if (b < d.t0) {
          d.note.t   = Math.max(0, b)
          d.note.dur = Math.max(this.snap, d.end - d.note.t)
        } else {
          d.note.t   = d.t0
          d.note.dur = Math.max(this.snap, b - d.t0)
        }
      }

      this.draw()
    },


    // One edge (or one corner) of the region, following the pointer.  Dragged
    // past the opposite edge the two swap, and the handle swaps with them --
    // so the edge under the pointer stays the edge under the pointer.
    dragSelEdge(d, x, y, e) {
      const s = {...this.sel}

      if (d.ex) s[d.ex < 0 ? 'b0' : 'b1'] = this.timeAt(x, e)
      if (d.ey) s[d.ey < 0 ? 'n0' : 'n1'] = clamp(this.yToNote(y), 0, 127)
      if (s.b1 < s.b0) {[s.b0, s.b1] = [s.b1, s.b0]; d.ex = -d.ex}
      if (s.n1 < s.n0) {[s.n0, s.n1] = [s.n1, s.n0]; d.ey = -d.ey}

      this.sel = s
      this.$refs.room.style.cursor = this.edgeCursor(d)
      this.selectSel(d.base)
    },


    // What the region covers, plus whatever it was told to keep.  Recomputed
    // in full every time it moves, which is what makes a note the band has
    // slid off come back OUT of the selection.
    //
    // No draw: every caller has just assigned `sel`, and the watcher on it is
    // what redraws.
    selectSel(base) {
      const s   = this.sel
      const sel = new Set(base)

      if (s) this.notesNow().forEach((n, i) => {
        if (n.t + n.dur <= s.b0 || s.b1 <= n.t) return
        if (!s.time && (n.note < s.n0 || s.n1 < n.note)) return
        sel.add(i)
      })

      this.selected = sel
    },


    onPointerUp(e) {
      if (!this.drag) return
      const d   = this.drag
      this.drag = null

      if (d.mode == 'pan' || d.mode == 'ruler') {
        this.$refs.room.style.cursor = ''
        return
      }

      if (d.mode == 'key') {
        this.sendPreview(d.note, false)
        return this.draw()
      }

      if (d.mode == 'marker') {
        if (this.clipNow) this.setRegion(d.port, d.frac)
        else this.setSib(d.port, d.frac,
          d.port == 'start' ? this.start : this.end)

        return this.draw()
      }

      if (d.mode == 'lane') return this.commitLane(d)
      if (d.mode == 'erase' || d.mode == 'cut') return this.commitStrike(d)

      // A region drag has nothing to commit -- it wrote as it went -- except
      // when it never went anywhere: a press that did not travel is a click on
      // the roll, and a click on the roll drops the region and the selection.
      if (d.mode == 'time' || d.mode == 'marquee' || d.mode == 'sel') {
        if (!d.moved && d.mode != 'sel') {
          this.sel      = null
          this.selected = d.base
        }
        return this.draw()
      }

      // A press that never travelled settles the selection instead of moving
      // anything: Ctrl takes that note out of it, a plain click keeps only it,
      // and Shift leaves what it added alone (see startNote)
      if (!d.moved && 0 <= d.pick) {
        if (d.copy) this.selected.delete(d.pick)
        else if (!d.shift) this.selected = new Set([d.pick])
        return this.draw()
      }

      const path = this.notesPath

      if (d.mode == 'create') {
        this.sendPreview(d.note.note, false)   // stop audition, then commit
        this.addNote(d.note)

      } else if (d.mode == 'move' && d.copy && (d.dBeat || d.dNote)) {
        const patch = []
        const inv   = []
        const sel   = new Set()
        const made  = []
        const at0   = this.addIndex()
        let i = at0
        for (const idx of this.selIdx()) {
          const n = this.noteNow(idx)
          const copy = {...n,
            t:    Math.max(0, n.t + d.dBeat),
            note: this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote),
          }
          patch.push(['ins', [...path, i], copy])
          made.push(copy)
          sel.add(i)
          i++
        }
        for (let k = i - 1; at0 <= k; k--)
          inv.push(['del', [...path, k]])
        this.edit(patch, inv, 'copy notes')
        this.holdAdd(made)
        this.selected = sel

      } else if (d.mode == 'move' && (d.dBeat || d.dNote)) {
        const patch = []
        const inv   = []
        for (const i of this.selIdx()) {
          const n    = this.noteNow(i)
          const t    = Math.max(0, n.t + d.dBeat)
          const note = this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote)
          patch.push(['set', [...path, i, 't'], t])
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 't'], n.t])
          inv.push(['set', [...path, i, 'note'], n.note])
          this.hold(i, {t, note})
        }
        this.edit(patch, inv, 'move notes')

      } else if (d.mode == 'resize') {
        const patch = []
        const inv   = []
        for (const i of this.selIdx()) {
          const n = this.noteNow(i)
          const r = this.resizeNote(n, d)
          if (r.t == n.t && r.dur == n.dur) continue
          patch.push(['set', [...path, i, 't'], r.t],
            ['set', [...path, i, 'dur'], r.dur])
          inv.push(['set', [...path, i, 't'], n.t],
            ['set', [...path, i, 'dur'], n.dur])
          this.hold(i, {t: r.t, dur: r.dur})
        }
        if (patch.length) this.edit(patch, inv, 'resize notes')
      }

      this.draw()
    },


    // One note onto the end of the pattern, selected.  Every way of writing
    // one lands here: the Draw drag, a Pointer double-click, the library.
    addNote(note) {
      const i = this.addIndex()
      this.edit([['ins', [...this.notesPath, i], note]],
        [['del', [...this.notesPath, i]]], 'add note')
      this.holdAdd([note])
      this.selected = new Set([i])
      this.draw()
    },


    // The Erase sweep, as one step (see startStrike)
    commitStrike(d) {
      if (d.mode == 'erase')
        return this.deleteNotes([...d.hit.keys()], 'erase notes')

      // ...and the Cut sweep, which replaces the list outright: each struck
      // note becomes the two pieces the cut leaves, everything else is itself
      if (!d.hit.size) return this.draw()
      const out = []

      this.notesNow().forEach((n, i) => {
        const at = d.hit.get(i)
        if (at == undefined) return out.push({...n})
        out.push({...n, dur: at - n.t}, {...n, t: at, dur: n.t + n.dur - at})
      })

      this.replace('cut notes', out)
      this.draw()
    },


    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu

      const x = this.px(e)
      const y = this.py(e)

      // Inside a time range the right button opens what can be done TO the
      // range: the one place in a content editor where it is a menu and not a
      // delete, because a span of time is a dozen things and removing it is
      // only one of them (see docs/Mouse_Input.md)
      if (this.inTimeSel(x, y)) return this.openTimeMenu(e)

      const hit = this.hitTest(x, y)
      if (!hit) return
      if (!this.selected.has(hit.i)) this.selected = new Set([hit.i])
      this.deleteSelected()
    },


    // --- Time range -----------------------------------------------------------
    // Whether a point is inside a TIME range, which is what claims the right
    // button.  A band bounded in pitch is not one: the four things that menu
    // offers all move time across every pitch there is.
    inTimeSel(x, y) {
      const r = this.sel?.time ? this.selRect() : null
      return !!r && KEYW <= x && r.x0 <= x && x <= r.x1 &&
        r.y0 <= y && y <= r.y1
    },


    // `menuOn` lays the popup down on first use, as a pad's does: Popup
    // teleports to the body, and one hidden div per roll on screen is waste
    openTimeMenu(e) {
      if (this.menuOn) return this.$refs.menu.open(e)
      this.menuOn = true
      this.$nextTick(() => this.$refs.menu?.open(e))
    },


    onTimeMenu(item) {if (item.fn) this[item.fn]()},


    // The loop markers onto the range.  They are fractions of the pattern and
    // they are PORTS, so this is a value written to the leaf and not an edit
    // of the pattern (see ui/elemLeaf.js).
    // ...as ONE step, because a loop is the pair: an undo that put back one
    // marker and left the other is a range nobody ever set (see ui/eqApply.js)
    loopToSel() {
      const s = this.sel
      if (!s) return
      const L = this.patBeats

      // On a clip the pair IS one field pair, so it is already one step
      if (this.clipNow)
        return this.regionEdit({from: clamp(s.b0, 0, L), to: clamp(s.b1, 0, L)},
          'set loop region')

      this.$root.command('begin-block', 'set loop region')
      this.setSib('start', clamp(s.b0 / L, 0, 1), this.start)
      this.setSib('end',   clamp(s.b1 / L, 0, 1), this.end)
      this.$root.command('end-block')
    },


    // --- the clip's play region ------------------------------------------------
    // One marker moved, the other held: the same gesture the curve editor's two
    // markers make, in the beats this view lays out in (see clips.regionTo)
    setRegion(port, frac) {
      const u    = this.patBeats
      const was  = regionOf(this.clipNow, u)
      const at   = clamp(frac, 0, 1) * u

      this.regionEdit(port == 'start'
        ? {from: Math.min(at, was.to), to: was.to}
        : {from: was.from, to: Math.max(at, was.from)},
        port == 'start' ? 'region start' : 'region end')
    },


    // ...committed as the two fields the clip actually holds.  `regionTo` is
    // the only writer of those, so the shortest-region rule is stated once and
    // not in every editor's drag maths (see engine/clips.js).
    regionEdit(range, desc) {
      const c    = this.clipNow
      const base = this.patPath
      const next = regionTo(c, range, this.patBeats)

      this.edit(
        Object.entries(next).map(([k, v]) => ['set', [...base, k], v]),
        Object.keys(next).map(k => ['set', [...base, k], c[k] ?? null]), desc)
    },


    // The three that move time itself.  What each does to the notes is
    // algo/timeRange.js; what is here is the length that goes with it, and
    // where the range is left afterwards.
    deleteTime() {
      const s = this.sel
      if (!s) return
      this.setRange('delete time', deleteTime(this.notesNow(), s.b0, s.b1),
        Math.max(this.barBeats, this.patBeats - (s.b1 - s.b0)))
      this.sel = null                    // the span it named is gone
    },


    insertTime() {
      const s = this.sel
      if (!s) return
      this.setRange('insert time', insertTime(this.notesNow(), s.b0, s.b1),
        this.patBeats + s.b1 - s.b0)
    },


    // The range moves on to the copy, so running it again fills the bar
    duplicateTime() {
      const s = this.sel
      if (!s) return
      const by  = s.b1 - s.b0
      const out = duplicateTime(this.notesNow(), s.b0, s.b1)
      if (out.length == this.noteTotal()) return            // nothing in it

      this.setRange('duplicate time', out,
        Math.max(this.patBeats, s.b1 + by))
      this.sel = {...s, b0: s.b1, b1: s.b1 + by}
    },


    // The notes and the length as ONE step: every time op changes both, and an
    // undo that put the notes back but not the length would leave the pattern
    // a different shape than it started
    setRange(desc, notes, len) {
      const base = this.patPath
      const set  = (key, val) => ['set', [...base, key], val]
      const was  = this.notesNow().map(n => ({...n}))

      this.edit([set('notes', notes), this.lenOp(len)],
        [set('notes', was), this.lenOp(this.patBeats)], desc)

      this.selected = new Set()
      this.draw()
    },


    // The op that sets how long the pattern is, given a length in BEATS.  A
    // component's pattern holds that in `len`; a clip holds BARS, and its own
    // `len` is how much lane it covers -- so writing a beat count straight to
    // `len` would have moved the clip's end on the lane by a factor of the
    // signature (see engine/clipKinds.NoteClip).
    lenOp(beats) {
      const base = this.patPath

      return this.clipNow
        ? ['set', [...base, 'bars'], Math.max(MIN_LEN, beats / this.barBeats)]
        : ['set', [...base, 'len'], beats]
    },


    // The tool digits are the EDITOR's and not the roll's: a press on the
    // toolbar leaves the focus on a button, and `3` has to switch tools there
    // as well.  Everything else on this element is editorKeys' (ui/editorKeys).
    onRootKeys(e) {
      const i = +e.key - 1

      if (0 <= i && i < MODES.length && !ctrlKey(e) && !typing(e.target)) {
        e.preventDefault()
        e.stopPropagation()
        return this.setTool(MODES[i].id)
      }

      this.onKeys(e)
    },


    setTool(id) {this.tool = id},


    onKeyDown(e) {
      const k = e.key

      // A drag first, then the selection, and only then the panel: reaching
      // for Escape to drop a selection used to dismiss the whole editor
      if (k == 'Escape') {
        if (this.drag) {
          e.preventDefault()
          e.stopPropagation()
          return this.cancelDrag()
        }
        // ...and a time range goes with the selection it made
        if (!this.selected.size && !this.sel) return   // let it bubble
        e.preventDefault()
        e.stopPropagation()
        this.selected = new Set()
        this.sel  = null
        return this.draw()
      }

      if (k == 'Delete' || k == 'Backspace') {
        e.preventDefault()
        e.stopPropagation()                  // don't let the grid delete us
        return this.deleteSelected()
      }

      if (ctrlKey(e)) {
        if (k == 'a' || k == 'A') {
          e.preventDefault()
          e.stopPropagation()
          this.selected =
            new Set(Array.from({length: this.noteTotal()}, (_, i) => i))
          return this.draw()
        }
        if (k == 'c' || k == 'C') {
          e.preventDefault()
          e.stopPropagation()
          return this.copySelection()
        }
        if (k == 'x' || k == 'X') {
          e.preventDefault()
          e.stopPropagation()
          this.copySelection()
          return this.deleteSelected()
        }
        if (k == 'v' || k == 'V') {
          e.preventDefault()
          e.stopPropagation()
          return this.paste()
        }
        // The loop off the time range, which is why Legato is on Ctrl-T (see
        // ui/rollTools.js)
        if (k == 'l' || k == 'L') {
          e.preventDefault()
          e.stopPropagation()
          return this.loopToSel()
        }

        // The command tier, one key each (see ui/rollTools.js).  After the
        // clipboard, so nothing here can shadow Ctrl-C/X/V.
        const tool = BY_KEY[k.toLowerCase()]
        if (tool) {
          e.preventDefault()
          e.stopPropagation()
          return this.runTool(tool)
        }
      }

      // While stepping the arrows move the CUE: right is a rest, left takes
      // the last step back.  Nothing is selected in that mode anyway.
      if (this.stepping && (k == 'ArrowRight' || k == 'ArrowLeft')) {
        e.preventDefault()
        e.stopPropagation()
        return this.stepBy(k == 'ArrowRight' ? 1 : -1)
      }

      let dBeat = 0
      let dNote = 0
      if (k == 'ArrowUp')    dNote =  extend(e) ? 12 : 1
      if (k == 'ArrowDown')  dNote = -(extend(e) ? 12 : 1)
      if (k == 'ArrowRight') dBeat =  extend(e) ? this.barBeats : this.snap
      if (k == 'ArrowLeft')  dBeat = -(extend(e) ? this.barBeats : this.snap)

      if ((dBeat || dNote) && this.selected.size) {
        e.preventDefault()
        e.stopPropagation()
        this.nudge(dBeat, dNote)
      }
    },


    nudge(dBeat, dNote) {
      const path  = this.notesPath
      const patch = []
      const inv   = []

      for (const i of this.selIdx()) {
        const n = this.noteNow(i)
        if (dBeat) {
          const t = Math.max(0, n.t + dBeat)
          patch.push(['set', [...path, i, 't'], t])
          inv.push(['set', [...path, i, 't'], n.t])
          this.hold(i, {t})
        }
        if (dNote) {
          const note = this.snapPitch(clamp(n.note + dNote, 0, 127), dNote)
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 'note'], n.note])
          this.hold(i, {note})
        }
      }

      if (patch.length) this.edit(patch, inv, 'nudge notes')
    },


    // New start and duration for note n under the current resize drag: the
    // END BEING DRAGGED snaps to the grid (Alt = free/unsnapped), the other
    // one holds, and the note never shrinks past MINDUR
    resizeNote(n, d) {
      if (!d.dDur) return {t: n.t, dur: n.dur}     // not dragged yet
      const end  = n.t + n.dur
      const snap = v => d.free ? v : Math.round(v / this.snap) * this.snap

      if (d.edge != 'l')
        return {t: n.t, dur: Math.max(MINDUR, snap(end + d.dDur) - n.t)}

      const t = clamp(snap(n.t + d.dDur), 0, end - MINDUR)
      return {t, dur: end - t}
    },


    // Live audio while resizing: push the new geometry to the worker only, not
    // the undo history (committed on release)
    previewResize() {
      const d     = this.drag
      const path  = this.notesPath
      const patch = []

      for (const i of this.selIdx()) {
        const r = this.resizeNote(this.noteNow(i), d)
        patch.push(['set', [...path, i, 't'], r.t],
          ['set', [...path, i, 'dur'], r.dur])
      }

      if (patch.length) this.hostPreview(patch)
    },


    // Restore the worker to the committed geometry (cancelled resize)
    revertResize() {
      const path  = this.notesPath
      const patch = []
      for (const i of this.selIdx()) {
        const n = this.noteNow(i)
        patch.push(['set', [...path, i, 't'], n.t],
          ['set', [...path, i, 'dur'], n.dur])
      }
      if (patch.length) this.hostPreview(patch)
    },


    // Copy selected notes (times normalized so the earliest sits at 0)
    copySelection() {
      if (!this.selected.size) return
      const sel  = this.selIdx().sort((a, b) => a - b)
      const take = sel.map(i => this.noteNow(i))
      let minT = Infinity
      for (const n of take) minT = Math.min(minT, n.t)
      clipboard = take.map(n => ({...n, t: n.t - minT}))
    },


    // Paste the clipboard where the pointer is (snapped), else at the playhead
    // -- which is invisible, and 0, while the transport is stopped.  Selects
    // the new notes.
    paste() {
      if (!clipboard?.length) return
      const path  = this.notesPath
      const where = this.hoverBeat ?? this.playhead * this.patBeats
      const at    = Math.max(0, this.snapTo(where, null, Math.round))
      const patch = []
      const inv   = []
      const sel   = new Set()
      const at0   = this.addIndex()
      const made  = clipboard.map(
        n => ({...n, t: at + n.t, note: this.snapPitch(n.note)}))
      let i = at0
      for (const n of made) {
        patch.push(['ins', [...path, i], n])
        sel.add(i)
        i++
      }
      for (let k = i - 1; at0 <= k; k--) inv.push(['del', [...path, k]])
      this.edit(patch, inv, 'paste notes')
      this.holdAdd(made)
      this.selected = sel
      this.draw()
    },


    // A note being drawn owns Escape wherever the focus is -- the room's own
    // handler only sees it once something in the editor holds the keyboard.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      if (!this.drag) return
      const d = this.drag
      if (d.mode == 'key')    this.sendPreview(d.note, false)
      if (d.mode == 'create') this.sendPreview(d.note.note, false)
      if (d.mode == 'resize') this.revertResize()
      if (d.mode == 'lane')   this.revertLane()

      // A region drag has written both the region and the selection as it went
      // (see selectSel), so backing out of one is putting both back
      if (d.mode == 'marquee' || d.mode == 'time') this.sel = null
      if (d.mode == 'sel') this.sel = d.sel0
      if (d.mode == 'marquee' || d.mode == 'time' || d.mode == 'sel')
        this.selectSel(d.base)

      this.drag = null
      const el = this.$refs.room
      if (el) {
        if (this.dragId != null && el.hasPointerCapture?.(this.dragId))
          el.releasePointerCapture(this.dragId)
        el.style.cursor = ''
      }
      this.dragId = null
      this.draw()
    },


    // Pointer capture can be lost without a pointerup (e.g. element re-parented);
    // end the drag cleanly so it can't get stuck in draw mode
    onLostCapture() {if (this.drag) this.cancelDrag()},


    // Nearest in-scale pitch, only when snap-to-scale is on.  `dir` is the
    // motion that got here, searched first so a move across an off-scale row
    // advances instead of falling back to where it started.
    snapPitch(n, dir = -1) {
      if (!this.scaleLock || !this.scaleSet) return n
      const s = dir < 0 ? -1 : 1
      for (let d = 0; d < 12; d++) {
        if (this.inScale(n + s * d)) return n + s * d
        if (this.inScale(n - s * d)) return n - s * d
      }
      return n
    },


    // The scale settings light the grid and decide where a FUTURE edit lands;
    // none of them moves a note, so none of them is an edit (see setPref)
    setScale(name) {this.setPref('scale', name)},
    setRoot(r)     {this.setPref('root', pc(r))},
    toggleLock()   {this.setPref('scaleLock', !this.scaleLock)},


    // --- Expression lane (velocity/pressure/glide) ---------------------------
    laneVal(y) {return clamp(1 - (y - this.laneTop() - 2) / (LANEH - 4), 0, 1)},


    // What the open lane reads off a note, and what it puts back when the lane
    // is reset.  One table, so a lane added is named once.
    noteField(n) {return n[this.lane] ?? LANE_DEF[this.lane] ?? 0},


    // Current lane value of note i, including any live drag preview
    laneValue(i) {
      const d = this.drag
      if (d?.mode == 'lane' && d.targets.includes(i)) return d.val
      const n = this.noteNow(i)
      return n ? this.noteField(n) : 0
    },


    laneHit(x) {
      const notes = this.notesNow()
      for (let i = notes.length - 1; 0 <= i; i--) {
        const n = notes[i]
        if (this.beatToX(n.t) <= x && x <= this.beatToX(n.t + n.dur)) return i
      }
      return -1
    },


    // Which notes a lane gesture affects: the selection, else the note under x
    laneTargets(x) {
      if (this.selected.size) return this.selIdx()
      const hit = this.laneHit(x)
      return hit < 0 ? null : [hit]
    },


    laneDefault() {return LANE_DEF[this.lane] ?? 0},


    startLane(x, y) {
      const targets = this.laneTargets(x)
      if (!targets) return this.draw()
      this.drag = {mode: 'lane', targets, val: this.laneVal(y)}
      this.$refs.room.style.cursor = 'ns-resize'
      this.draw()
    },


    commitLane(d) {
      const path  = this.notesPath
      const key   = this.lane
      const patch = []
      const inv   = []
      for (const i of d.targets) {
        patch.push(['set', [...path, i, key], d.val])
        inv.push(['set', [...path, i, key], this.noteField(this.noteNow(i))])
        this.hold(i, {[key]: d.val})
      }
      if (patch.length) this.edit(patch, inv, 'set ' + key)
      this.draw()
    },


    // Live audio while dragging a lane value (worker only, no undo entry)
    previewLane() {
      const d     = this.drag
      const path  = this.notesPath
      const patch = d.targets.map(i => ['set', [...path, i, this.lane], d.val])
      if (patch.length) this.hostPreview(patch)
    },


    // Restore the worker to committed lane values (cancelled lane drag)
    revertLane() {
      const d     = this.drag
      const path  = this.notesPath
      const patch = d.targets.map(
        i => ['set', [...path, i, this.lane], this.noteField(this.noteNow(i))])
      if (patch.length) this.hostPreview(patch)
    },


    // Double-click: the ruler fits the view, a key selects its whole row, a
    // lane bar resets the param to its default
    onDblClick(e) {
      const x = this.px(e)
      const y = this.py(e)
      e.preventDefault()
      e.stopPropagation()

      if (y < this.rulerH) return this.fitToNotes()

      if (x < KEYW && y < this.laneTop()) return this.selectPitch(this.yToNote(y))

      // On the roll, the Pointer tool writes a note -- which is what leaves
      // its plain drag free to select, as Live's and Bitwig's do.  Never over
      // an existing note: that is a double-click on an OBJECT.
      if (y < this.laneTop()) {
        if (this.tool != 'point' || this.hitTest(x, y)) return
        const t = Math.max(0, this.snapTo(this.xToBeat(x), e, Math.floor))
        return this.addNote({t, dur: this.snap, vel: 0.8,
          note: clamp(this.snapPitch(this.yToNote(y)), 0, 127)})
      }

      if (!this.lane) return
      const targets = this.laneTargets(x)
      if (targets) this.commitLane({targets, val: this.laneDefault()})
    },


    // Every note of one pitch, as clicking a piano key does in Bitwig and
    // (with shift) in Live -- the fastest way to retune or thin one drum
    selectPitch(n) {
      const sel = new Set()
      this.notesNow().forEach((note, i) => {if (note.note == n) sel.add(i)})
      this.selected = sel
      this.draw()
    },


    // Bottom lane: one draggable bar per note for the selected expression param
    drawLane(ctx, w, h) {
      const top = h - LANEH
      ctx.fillStyle = '#181818'
      ctx.fillRect(0, top, w, LANEH)
      ctx.strokeStyle = '#000'
      this.line(ctx, 0, top, w, top)

      ctx.fillStyle = '#666'
      ctx.font      = '8px sans-serif'
      ctx.fillText(this.lane, 3, top + 9)

      const notes  = this.notesNow()
      const base   = h - 2
      const ppb    = this.v().pxPerBeat
      const hasSel = 0 < this.selected.size

      for (let i = 0; i < notes.length; i++) {
        const n  = this.noteNow(i)
        const x  = this.beatToX(n.t)
        const nw = Math.max(3, n.dur * ppb)
        if (x + nw < KEYW || w < x) continue
        const bx  = Math.max(KEYW, x)
        const bw  = x + nw - bx
        const bh  = this.laneValue(i) * (LANEH - 4)
        const sel = this.selected.has(i)

        // With a selection, non-selected bars fade so the target stands out
        ctx.globalAlpha = hasSel && !sel ? 0.2 : 0.8
        ctx.fillStyle   = sel ? '#7ab8ff' : '#4a9eff'
        ctx.fillRect(bx, base - bh, bw, bh)
        ctx.globalAlpha = 1
        ctx.fillStyle   = sel ? '#cfe6ff' : '#6aa8e0'
        ctx.fillRect(bx, base - bh, bw, 2)   // cap for readability
      }

      this.drawLaneValue(ctx, w, h)
    },


    // What the drag is setting, in figures.  A bar says roughly how much and
    // nothing about how much exactly, and these are the numbers a part gets
    // written against -- velocity in particular.  Only while dragging: a
    // permanent readout over a row of bars is in the way of reading them.
    drawLaneValue(ctx, w, h) {
      const d = this.drag
      if (d?.mode != 'lane') return

      const pct  = `${this.lane} ${Math.round(d.val * 100)}%`
      const n    = this.noteNow(d.targets[0])
      if (!n) return

      ctx.font = '11px sans-serif'
      const tw = ctx.measureText(pct).width
      // Beside the first bar it is setting, kept on screen at either end, and
      // above the bar top so the value and the level it names are together
      const x  = clamp(this.beatToX(n.t) + 4, KEYW + 2, w - tw - 6)
      const y  = clamp(h - 2 - d.val * (LANEH - 4) - 6, h - LANEH + 11, h - 4)

      ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'
      ctx.fillRect(x - 3, y - 10, tw + 6, 13)
      ctx.fillStyle = '#fff'
      ctx.fillText(pct, x, y)

      // How many it is setting, where that is not just the one under the
      // pointer -- a drag on a selection moves all of them at once
      if (1 < d.targets.length) {
        const s = `×${d.targets.length}`
        ctx.fillStyle = '#9cf'
        ctx.fillText(s, x + tw + 6, y)
      }
    },


    // --- Record ---------------------------------------------------------------
    // Which channel recording listens to is `data.channel`, set from the
    // inspector: it is what the component IS rather than how it is being
    // looked at, and this bar is for what is done to the notes (see
    // audio/PianoRoll.js `controls` and components/CompControls.vue).


    // Step input: the pattern is written a step at a time from the keyboard
    // rather than against the clock.  Every note held goes in together, so a
    // chord is one press of several keys, and the cue advances when the last
    // of them is let go -- which is what makes it a STEP and not a record.
    toggleStep() {
      const mh = this.$root.engine?.midiHandler
      if (!mh) return
      this.stepping = !this.stepping

      if (this.stepping) {
        if (this.recording) this.toggleRecord()   // one writer at a time
        this.cue = 0
        this.held = new Set()
        mh.on('note', this.onStepNote)

      } else {
        mh.off('note', this.onStepNote)
        this.previewAllOff()
      }

      this.draw()
    },


    onStepNote(d) {
      if (!this.stepping) return
      if (this.channel && d.channel != this.channel - 1) return

      if (d.on) {
        this.held.add(d.note)
        this.sendPreview(d.note)
        return this.putStep(d.note, d.velocity)
      }

      this.sendPreview(d.note, false)
      this.held.delete(d.note)
      // The chord is finished: move on by one step
      if (!this.held.size) this.stepBy(1)
    },


    // One note at the cue, a step long.  Written immediately so a chord builds
    // up on screen as it is held.
    putStep(note, vel) {
      const path = this.notesPath
      const i    = this.addIndex()

      this.edit([['ins', [...path, i],
        {t: this.cue, dur: this.snap, note, vel: vel ?? 0.8}]],
        [['del', [...path, i]]], 'step note')
    },


    // Move the cue, wrapping inside the pattern.  A rest is just a step with
    // nothing written at it.
    stepBy(n) {
      const len = this.patBeats
      let at = this.cue + n * this.snap
      while (at < 0) at += len
      this.cue = at % len
      this.draw()
    },


    // Record: capture live MIDI notes against the playhead, quantized to snap
    toggleRecord() {
      const mh = this.$root.engine?.midiHandler
      if (!mh) return
      this.recording = !this.recording
      if (this.recording) {
        if (this.stepping) this.toggleStep()     // one writer at a time
        mh.on('note', this.onRecMIDINote)
      }
      else {
        mh.off('note', this.onRecMIDINote)
        this.recPending.clear()
        this.previewAllOff()
      }
    },


    qBeat(b) {return Math.round(b / this.snap) * this.snap},


    onRecMIDINote(d) {
      if (!this.recording) return
      if (this.channel && d.channel != this.channel - 1) return
      const beat = this.qBeat(this.playhead * this.patBeats)
      if (d.on) {
        this.recPending.set(d.note, {beat, vel: d.velocity})
        this.sendPreview(d.note)             // audition through our output
      } else {
        this.sendPreview(d.note, false)
        this.finishRec(d.note)
      }
    },


    finishRec(n) {
      const p = this.recPending.get(n)
      if (!p) return
      this.recPending.delete(n)
      let dur = this.qBeat(this.playhead * this.patBeats) - p.beat
      if (dur <= 0) dur = this.snap            // note-off after a loop wrap
      const i   = this.addIndex()
      const put = {t: p.beat, dur, note: n, vel: p.vel}
      this.edit([['ins', [...this.notesPath, i], put]],
        [['del', [...this.notesPath, i]]], 'record note')
      this.holdAdd([put])
    },


    // --- Commands -------------------------------------------------------------
    // Which notes a command acts on: the selection, else all of them (Live's
    // rule -- see ui/rollTools.js).  Sorted, so an op that rewrites in place
    // and one that appends both see the pattern in time order.
    targets() {
      const notes = this.notesNow()
      const idx   = this.selected.size ? this.selIdx()
        : notes.map((_, i) => i)
      return idx.sort((a, b) => notes[a].t - notes[b].t || a - b)
    },


    // A command that rewrites fields of existing notes: it says what one note
    // becomes and this makes the patch, dropping the notes it does not change
    rewrite(desc, each) {
      const path  = this.notesPath
      const notes = this.notesNow()
      const idx   = this.targets()
      const patch = []
      const inv   = []

      idx.forEach((i, k) => {
        const n    = notes[i]
        const next = each(n, k, idx) ?? {}
        for (const [key, val] of Object.entries(next)) {
          if (val === (n[key] ?? undefined) || val == undefined) continue
          patch.push(['set', [...path, i, key], val])
          inv.push(['set', [...path, i, key], n[key]])
          this.hold(i, {[key]: val})
        }
      })

      if (patch.length) this.edit(patch, inv, desc)
    },


    // ...and one that replaces the note list outright, for the commands that
    // add or remove notes.  Whole-array, since indices move under them.
    replace(desc, list) {
      const path = this.notesPath
      const was  = this.notesNow().map(n => ({...n}))
      this.edit([['set', path, list]], [['set', path, was]], desc)
      this.pendingList = list                // ...until the echo (see noteNow)
      this.selected    = new Set()
    },


    runTool(t) {this[t.fn]()},


    quantize() {
      this.rewrite('quantize', n => ({t: Math.max(0, this.qBeat(n.t))}))
    },


    // Each note runs to the start of the next ON ITS OWN PITCH-INDEPENDENT
    // TIMELINE: the next note in time, whatever its pitch, which is what makes
    // a monophonic line legato.  The last one keeps its length.
    legato() {
      const notes = this.notesNow()
      const idx   = this.targets()

      this.rewrite('legato', (n, k) => {
        const next = notes[idx[k + 1]]
        if (!next || next.t <= n.t) return null
        return {dur: Math.max(MINDUR, next.t - n.t)}
      })
    },


    // The selection again, directly after itself -- Live's Ctrl-D.  Its span
      // is what it moves by, so a bar of notes duplicates into the next bar.
    duplicate() {
      const notes = this.notesNow()
      const idx   = this.targets()
      if (!idx.length) return

      let lo = Infinity
      let hi = 0
      for (const i of idx) {
        lo = Math.min(lo, notes[i].t)
        hi = Math.max(hi, notes[i].t + notes[i].dur)
      }
      // Snapped up to the grid, so duplicating a bar of 1/16s lands on the bar
      const by = Math.max(this.snap,
        Math.ceil((hi - lo) / this.snap) * this.snap)

      const path  = this.notesPath
      const patch = []
      const inv   = []
      const sel   = new Set()
      const at0   = this.addIndex()
      let at = at0

      const made = idx.map(i => ({...notes[i], t: notes[i].t + by}))
      for (const n of made) {
        patch.push(['ins', [...path, at], n])
        sel.add(at)
        at++
      }
      for (let k = at - 1; at0 <= k; k--)
        inv.push(['del', [...path, k]])

      this.edit(patch, inv, 'duplicate notes')
      this.holdAdd(made)
      this.selected = sel
    },


    // Notes of one pitch that touch or overlap become one, keeping the first
    // note's expression -- the inverse of chop
    join() {
      const notes = this.notesNow()
      const idx   = new Set(this.targets())
      const keep  = []
      const open  = new Map()                // pitch -> index into `keep`

      notes.forEach((n, i) => {
        if (!idx.has(i)) return keep.push({...n})

        const at   = open.get(n.note)
        const prev = at == undefined ? null : keep[at]

        // Only a run: a gap means the next note starts a new one
        if (prev && n.t <= prev.t + prev.dur + 1e-9) {
          prev.dur = Math.max(prev.dur, n.t + n.dur - prev.t)
          return
        }

        open.set(n.note, keep.length)
        keep.push({...n})
      })

      if (keep.length != notes.length) this.replace('join notes', keep)
    },


    // Split at every grid line inside each note (Live's chop), so a held note
    // becomes a row of them at the current snap
    chop() {
      const idx  = new Set(this.targets())
      const out  = []
      let cut = false

      this.notesNow().forEach((n, i) => {
        if (!idx.has(i)) return out.push({...n})

        // First line strictly inside it, and the last that leaves a piece
        let at = Math.ceil((n.t + 1e-9) / this.snap) * this.snap
        const end = n.t + n.dur
        let from  = n.t

        for (; at < end - 1e-9; at += this.snap) {
          out.push({...n, t: from, dur: at - from})
          from = at
          cut  = true
        }

        out.push({...n, t: from, dur: end - from})
      })

      if (cut) this.replace('chop notes', out)
    },


    // Mirror the pitches about the middle of what is selected, scale-aware if
    // the lock is on (Live's Invert is the same shape)
    invert() {
      const notes = this.notesNow()
      const idx   = this.targets()
      if (!idx.length) return

      let lo = 127
      let hi = 0
      for (const i of idx) {
        lo = Math.min(lo, notes[i].note)
        hi = Math.max(hi, notes[i].note)
      }

      this.rewrite('invert notes', n => ({
        note: this.snapPitch(clamp(lo + hi - n.note, 0, 127), 1),
      }))
    },


    // Mirror the timing about the same span, each note ending where it began
    reverse() {
      const notes = this.notesNow()
      const idx   = this.targets()
      if (!idx.length) return

      let lo = Infinity
      let hi = 0
      for (const i of idx) {
        lo = Math.min(lo, notes[i].t)
        hi = Math.max(hi, notes[i].t + notes[i].dur)
      }

      this.rewrite('reverse notes',
        n => ({t: Math.max(0, lo + hi - (n.t + n.dur))}))
    },


    // A little off the grid and a little off the velocity.  Bounded by the
    // snap, so it loosens the feel without moving anything to another step.
    //
    // The app's generator, not `Math.random`: one stream, seeded once, so
    // humanizing twice does not draw the same wobble as anything else in the
    // patch that happens to be asking at the same moment (see algo/seed.js).
    humanize() {
      const by = this.snap * 0.15

      this.rewrite('humanize notes', n => ({
        t:   Math.max(0, +(n.t + rand.bipolar() * by).toFixed(6)),
        vel: clamp(Math.round(((n.vel ?? 0.8) +
          rand.bipolar() * 0.12) * 100) / 100, 0.05, 1),
      }))
    },


    // `pane`, not `grid`: the grid is inside GraphPane, which is what App holds
    // a ref to (see App.openCompound, which clears it the same way)
    clearGridSelection() {this.$root.$refs.pane?.clearSelection()},


    sendPreview(note, on = true) {
      this.$root.engine?.previewNote(this.compID, {n: note, on})
    },
    previewAllOff() {this.$root.engine?.previewNote(this.compID, {n: -1})},


    // --- Banks ----------------------------------------------------------------
    setBank(i) {
      const d = this.data
      i = clamp(i, 0, d.patterns.length - 1)
      if (i == d.pattern) return
      this.edit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern]], 'switch bank')
      this.selected = new Set()
    },


    addBank() {
      const d = this.data
      const i = d.patterns.length
      this.edit(
        [['ins', ['data', 'patterns', i], {len: this.patBeats, notes: []}],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'add bank')
      this.selected = new Set()
    },


    dupBank() {
      const d   = this.data
      const i   = d.patterns.length
      const src = d.patterns[d.pattern]
      const copy = {len: src.len, notes: src.notes.map(n => ({...n}))}
      this.edit(
        [['ins', ['data', 'patterns', i], copy], ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'duplicate bank')
      this.selected = new Set()
    },


    delBank() {
      const d = this.data
      if (d.patterns.length <= 1) return
      const i       = d.pattern
      const removed = d.patterns[i]
      const active  = Math.min(i, d.patterns.length - 2)
      this.edit(
        [['del', ['data', 'patterns', i]], ['set', ['data', 'pattern'], active]],
        [['ins', ['data', 'patterns', i], removed],
          ['set', ['data', 'pattern'], i]], 'delete bank')
      this.selected = new Set()
    },


    setLen(val) {
      const len = Math.max(1, Math.round(+val || 1)) * this.barBeats
      const cur = this.patBeats
      if (len == cur) return

      this.edit([this.lenOp(len)], [this.lenOp(cur)], 'set length')
    },


    // Twice as long, the current pattern copied into the new half
    double() {
      const base  = this.patPath
      const len   = this.patBeats
      const notes = this.notesNow().map(n => ({...n}))

      this.edit(
        [this.lenOp(len * 2),
          ['set', [...base, 'notes'],
            [...notes, ...notes.map(n => ({...n, t: n.t + len}))]]],
        [this.lenOp(len),
          ['set', [...base, 'notes'], notes]], 'double pattern')
    },


    clearPattern() {
      const notes = this.notesNow()
      if (!notes.length) return
      const path = this.notesPath
      this.edit([['set', path, []]],
        [['set', path, notes.map(n => ({...n}))]], 'clear pattern')
      this.selected = new Set()
    },


    // --- Library --------------------------------------------------------------
    // Load and save both go through the library, which is also where getting a
    // file on or off the disk lives (see MediaGallery's Import/Export)
    //
    // The list load is the mixin's, and a MIDI file is not a bag of data keys:
    // which bank its tracks land on is the import dialog's question, so a pick
    // comes back here one file at a time (see ui/mediaHolder.js)
    loadMediaList(uris) {return this.loadMedia(uris[0])},


    async loadMedia(uri) {
      try {
        this.importData = MIDIFile.parse(await registry.bytes(uri))
      } catch (e) {
        return this.$root.message(`Could not read MIDI: ${e.message}`)
      }

      if (this.importData.tracks.length) this.$refs.importDlg.showModal()
      else this.$root.message('No notes in that file')
    },


    closeImport() {
      this.$refs.importDlg.close()
      this.importData = null
    },


    applyImport(mode) {
      const tracks = this.importData?.tracks || []
      this.$refs.importDlg.close()
      this.importData = null
      if (!tracks.length) return

      const d    = this.data
      const path = ['data', 'patterns']

      if (mode == 'replace') {
        const notes = tracks.flatMap(t => t.notes)
        const i     = d.pattern
        this.edit([['set', [...path, i], {len: patternLen(notes), notes}]],
          [['set', [...path, i], d.patterns[i]]], 'import MIDI')

      } else if (mode == 'merge') {
        const notes = tracks.flatMap(t => t.notes)
        const i     = d.patterns.length
        this.edit(
          [['ins', [...path, i], {len: patternLen(notes), notes}],
            ['set', ['data', 'pattern'], i]],
          [['set', ['data', 'pattern'], d.pattern], ['del', [...path, i]]],
          'import MIDI')

      } else {                               // one bank per track
        const base  = d.patterns.length
        const patch = tracks.map((t, k) => ['ins', [...path, base + k],
          {len: patternLen(t.notes), notes: t.notes}])
        patch.push(['set', ['data', 'pattern'], base])
        const inv = [['set', ['data', 'pattern'], d.pattern]]
        for (let k = tracks.length - 1; 0 <= k; k--)
          inv.push(['del', [...path, base + k]])
        this.edit(patch, inv, 'import MIDI')
      }

      this.selected = new Set()
    },


    // --- Loop markers ----------------------------------------------------------
    startMarker(port) {
      this.drag = {mode: 'marker', port,
        frac: port == 'start' ? this.start : this.end}
      this.$refs.room.style.cursor = 'ew-resize'
      this.draw()
    },


    markerVal(port) {
      if (this.drag?.mode == 'marker' && this.drag.port == port)
        return this.drag.frac
      return port == 'start' ? this.start : this.end
    },


    // Which loop marker's handle x is over, if any
    nearMarker(x) {
      const L = this.patBeats
      if (Math.abs(x - this.beatToX(this.end * L)) <= EDGE) return 'end'
      if (Math.abs(x - this.beatToX(this.start * L)) <= EDGE) return 'start'
      return null
    },


    // Cursor and tooltip for what is under the pointer.  The roll is one canvas,
    // so the native tooltip has to follow the pointer itself.
    hover(x, y) {
      this.hoverBeat = KEYW <= x ? this.xToBeat(x) : null

      const ruler = y < this.rulerH
      const mark  = ruler ? this.nearMarker(x) : null
      const keys  = !ruler && x < KEYW && y < this.laneTop()
      const hit   = !ruler && !keys ? this.hitTest(x, y) : null

      if (mark)       this.tip = mark == 'start' ? 'Loop start' : 'Loop end'
      else if (ruler) this.tip = 'Drag to zoom, double-click to fit'
      else if (keys)  this.tip = `${this.noteName(this.yToNote(y))} — ` +
        'double-click selects the row'
      // Naming what is under the pointer is most of what a note-info readout
      // in a panel would say, and it costs nothing to put it in the tooltip
      else if (hit)   this.tip = this.noteTip(hit.i)
      else            this.tip = ''

      // A note is grabbable only under the tools that move one; everywhere
      // else the roll wears what its tool wears (see ui/rollTools.js).  The
      // region's handles come first, as the press does (see onPointerDown).
      const grab = hit && (this.tool == 'point' || this.tool == 'draw')
      const edge = ruler || keys ? null : this.selEdge(x, y)

      this.$refs.room.style.cursor = mark ? 'ew-resize'
        : ruler ? 'zoom-in' : keys ? 'pointer'
          : edge ? this.edgeCursor(edge)
            : grab ? (hit.edge ? 'ew-resize' : 'move') : this.toolCursor
    },


    noteTip(i) {
      const n  = this.noteNow(i)
      const bb = this.barBeats
      const at = `${Math.floor(n.t / bb) + 1}:` +
        `${(n.t % bb + 1).toFixed(2).replace(/\.00$/, '')}`
      return `${this.noteName(n.note)} @ ${at} · ${+n.dur.toFixed(3)} beats · ` +
        `vel ${Math.round((n.vel ?? 0.8) * 100)}%`
    },


    deleteSelected() {this.deleteNotes(this.selIdx(), 'delete notes')},


    // One step that takes a list of notes out.  Descending, so an earlier
    // `del` cannot move the index of a later one.
    //
    // A COPY of each note goes on the inverse: what an edit puts back is what
    // the note was when it went, not a live reference into the pattern.
    deleteNotes(idx, desc) {
      idx = [...idx].sort((a, b) => b - a)
      if (!idx.length) return
      const path  = this.notesPath
      const patch = idx.map(i => ['del', [...path, i]])
      const inv   = [...idx].reverse().map(
        i => ['ins', [...path, i], {...this.noteNow(i)}])

      this.edit(patch, inv, desc)
      this.selected = new Set()
      this.draw()
    },


    onWheel(e) {
      e.preventDefault()
      e.stopPropagation()

      // Alt over a note is its velocity, so the commonest expression edit
      // needs neither the lane open nor a selection (FL's Alt-wheel)
      const act = wheelAct(e)
      if (act == 'value') return this.wheelVel(e)

      // WHICH AXIS is decided by the column the pointer is in: over the keys
      // the wheel is pitch, over the roll it is time, and Shift is the other
      // one either way (Joseph, 2026-09-11).  Ctrl zooms that same axis --
      // which is the one thing a piano roll asks of the general rule, since it
      // is two surfaces side by side and each has its own idea of "primary"
      // (see docs/Mouse_Input.md).
      const cross = act == 'scrollX' || act == 'zoomY'
      const vert  = (this.px(e) < KEYW) != cross

      if (act == 'zoom' || act == 'zoomY')
        return vert ? this.zoomRows(e) : this.zoomTime(e)

      if (vert) return this.scrollRows(e)
      this.scrollX = Math.max(0, this.scrollX + wheelPx(e) / this.pxPerBeat)
    },


    // Two rows a notch, folded or not
    scrollRows(e) {
      const by = Math.sign(e.deltaY) * 2
      if (this.foldRows) this.foldTop = this.clampFold(this.foldTop + by)
      else this.topNote = this.clampTop(Math.round(this.topNote - by))
    },


    // Both zooms hold what is under the pointer still: the beat stays under it
    // horizontally, the row vertically.  A zoom that did not was a view that
    // crept away from whatever you were looking at.
    zoomTime(e) {
      const x  = this.px(e)
      const at = this.xToBeat(x)
      this.pxPerBeat = clamp(this.pxPerBeat * Math.exp(-e.deltaY * 0.002),
        8, 200)
      this.scrollX = Math.max(0, at - (x - KEYW) / this.pxPerBeat)
    },


    zoomRows(e) {
      const y   = this.py(e)
      const at  = this.foldRows ? this.yToRowF(y) : this.yToNoteF(y)
      this.rowH = clamp(this.rowH * Math.exp(-e.deltaY * 0.002), 6, 32)
      const off = (y - this.rulerH) / this.rowH

      if (this.foldRows) this.foldTop = this.clampFold(at - off)
      else this.topNote = this.clampTop(at + off)
    },


    // Velocity by the wheel: the selection if the note under the pointer is in
    // it, else that note alone -- the same rule the lane follows
    wheelVel(e) {
      const hit = this.hitTest(this.px(e), this.py(e))
      if (!hit) return
      const targets = this.selected.has(hit.i) ? this.selIdx() : [hit.i]
      const by      = -Math.sign(e.deltaY) * (fine(e) ? 0.01 : 0.05)
      const path    = this.notesPath
      const patch   = []
      const inv     = []

      for (const i of targets) {
        const n   = this.noteNow(i)
        const was = n.vel ?? 0.8
        const vel = clamp(Math.round((was + by) * 100) / 100, 0, 1)
        if (vel == was) continue
        patch.push(['set', [...path, i, 'vel'], vel])
        inv.push(['set', [...path, i, 'vel'], n.vel])
        this.hold(i, {vel})
      }

      if (patch.length) this.edit(patch, inv, 'set velocity')
    },


    // Display geometry of note i, with any active drag transform applied
    noteRect(i) {
      const n = this.noteNow(i)
      const d = this.drag
      const sel = this.selected.has(i)
      let {t, note, dur, vel, chance} = n

      if (d && sel) {
        if (d.mode == 'move' && !d.copy) {   // copy leaves originals in place
          t    = Math.max(0, t + d.dBeat)
          note = this.snapPitch(clamp(note + d.dNote, 0, 127), d.dNote)
        } else if (d.mode == 'resize') ({t, dur} = this.resizeNote(n, d))
      }

      return {t, note, dur, vel, chance, sel}
    },


    // The drag feedback rollDraw's scene leaves to the editor: the note being
    // drawn, the ghost copies of a ctrl-drag, and what a sweep has struck.
    // Plus the selection region and the step cue, which are not drags at all
    // but belong on the same layer.
    drawOverlays(ctx, w, rowH, ppb) {
      if (this.stepping) this.drawCue(ctx, w)
      this.drawSel(ctx, w)

      // Notes written but not yet echoed back: they have no index in the
      // pattern to be drawn from, and without this one flickers out between
      // the release that wrote it and the round trip (see holdAdd)
      for (const n of this.added)
        this.drawNote(ctx, w, rowH, ppb, {...n, sel: true})

      const d = this.drag
      if (!d) return

      if (d.mode == 'erase' || d.mode == 'cut')
        return this.drawStrike(ctx, w, rowH, ppb)

      if (d.mode == 'create')
        this.drawNote(ctx, w, rowH, ppb, {...d.note, sel: true})

      if (d.mode == 'move' && d.copy)
        for (const i of this.selIdx()) {
          const n = this.noteNow(i)
          this.drawNote(ctx, w, rowH, ppb, {
            t:    Math.max(0, n.t + d.dBeat),
            note: this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote),
            dur:  n.dur,
            sel:  true,
          })
        }

    },


    // The region: the Time tool's gold span across every pitch, or the band a
    // Pointer drag left round the notes it holds.  It is drawn whether or not
    // a drag is on, because it STAYS -- there is no separate marquee any more,
    // only this at the size the pointer last left it (see selRect).
    drawSel(ctx, w) {
      const r = this.selRect()
      if (!r) return

      // Clipped to the grid, so a region reaching past an edge is drawn to it
      // and not over the ruler, the keys or the lane.  Folded, a pitch with no
      // row of its own has no y at all: it still holds what it holds, it is
      // simply drawn to the full height.
      const gy0 = this.rulerH
      const gy1 = this.laneTop()
      const to  = (v, dflt) => Number.isNaN(v) ? dflt : clamp(v, gy0, gy1)
      const time = this.sel.time
      const x0 = clamp(r.x0, KEYW, w)
      const x1 = clamp(r.x1, KEYW, w)
      const y0 = to(r.y0, gy0)
      const y1 = to(r.y1, gy1)

      ctx.fillStyle = time ? 'rgba(255, 210, 74, 0.12)'
        : 'rgba(74, 158, 255, 0.15)'
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
      ctx.strokeStyle = time ? 'rgba(255, 210, 74, 0.7)'
        : 'rgba(255, 255, 255, 0.5)'
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1)
    },


    // What a sweep has struck, drawn as good as gone -- which is what makes it
    // safe to hold the whole sweep back to one step on release (see
    // startStrike).  An erased note fades into the background; a cut one shows
    // the line it will come apart on, under the guide the pointer carries.
    drawStrike(ctx, w, rowH, ppb) {
      const d  = this.drag
      const nh = Math.max(1, rowH - 2)

      if (d.mode == 'cut') {
        const gx = this.beatToX(d.at)
        if (KEYW <= gx && gx <= w) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'
          ctx.setLineDash([3, 3])
          this.line(ctx, gx, this.rulerH, gx, this.laneTop())
          ctx.setLineDash([])
        }
      }

      for (const [i, at] of d.hit) {
        const n = this.noteNow(i)
        if (!n) continue
        const y = this.noteToY(n.note)
        if (Number.isNaN(y)) continue

        if (d.mode == 'erase') {
          const x = this.beatToX(n.t)
          ctx.globalAlpha = 0.7
          ctx.fillStyle   = '#1e1e1e'
          ctx.fillRect(Math.max(KEYW, x), y + 1,
            x + n.dur * ppb - Math.max(KEYW, x), nh)
          ctx.globalAlpha = 1

        } else {
          const cx = this.beatToX(at)
          ctx.strokeStyle = '#fff'
          this.line(ctx, cx, y + 1, cx, y + 1 + nh)
        }
      }
    },


    // Where the next stepped note lands: a band one step wide, so it reads as
    // a place to write rather than as a play head
    drawCue(ctx, w) {
      const x0 = this.beatToX(this.cue)
      const x1 = this.beatToX(this.cue + this.snap)
      if (x1 < KEYW || w < x0) return

      const x = Math.max(KEYW, x0)
      ctx.fillStyle = 'rgba(255, 210, 74, 0.18)'
      ctx.fillRect(x, this.rulerH, x1 - x, this.laneTop() - this.rulerH)
      ctx.strokeStyle = '#ffd24a'
      this.line(ctx, x0, this.rulerH, x0, this.laneTop())
    },


    // --- View -----------------------------------------------------------------
    // Clamp the top-edge note so the visible window stays within MIDI 0-127
    clampTop(top) {
      const el   = this.$refs.canvas
      const gh   = this.gridH(el ? el.clientHeight : 0) - this.rulerH
      // Lowest top-edge note that keeps C-1 (note 0) flush with the bottom;
      // fractional, so the bottom row lands exactly (no partial strip)
      const min = gh / this.rowH - 1
      return clamp(top, Math.min(127, min), 127)
    },


    // ...and the same for a folded view, where the window is over the ROWS
    clampFold(top) {
      const rows = this.foldRows?.length ?? 0
      const el   = this.$refs.canvas
      const fits = (this.gridH(el ? el.clientHeight : 0) - this.rulerH) / this.rowH
      return clamp(Math.round(top), 0, Math.max(0, rows - Math.floor(fits)))
    },


    // How tall a row can be and still show `rows` of them
    fitRowH(rows) {
      const el = this.$refs.canvas
      const gh = this.gridH(el ? el.clientHeight : 0) - this.rulerH
      return clamp(gh / Math.max(1, rows), 6, 32)
    },


    // Frame the view to all notes (the Fit button, and once on open)
    fitToNotes() {
      let minB = Infinity
      let maxB = 0
      for (const n of this.notesNow()) {
        minB = Math.min(minB, n.t)
        maxB = Math.max(maxB, n.t + n.dur)
      }
      if (maxB <= minB) {                    // empty: the whole pattern
        minB = 0
        maxB = this.patBeats
      }

      const c = this.$refs.canvas
      if (!c) return
      this.pxPerBeat = clamp((c.width - KEYW) / ((maxB - minB) * 1.1), 8, 200)
      this.scrollX   = Math.max(0, minB - 0.5)

      const fold = this.foldRows
      if (fold) {
        this.rowH    = this.fitRowH(fold.length)
        this.foldTop = 0
        return
      }

      const {hi, rows} = this.noteRange()
      this.rowH    = this.fitRowH(rows + 4)
      this.topNote = this.clampTop(hi + 2)
    },


    // A notch of zoom, as the Beat Seq editor's buttons give one
    zoom(by, rows) {
      if (rows) this.rowH = clamp(this.rowH * by, 6, 32)
      else {
        const mid = this.scrollX + this.span() / 2
        this.pxPerBeat = clamp(this.pxPerBeat * by, 8, 200)
        this.scrollX   = Math.max(0, mid - this.span() / 2)
      }
      if (this.foldRows) this.foldTop = this.clampFold(this.foldTop)
      else this.topNote = this.clampTop(this.topNote)
    },


    // Beats across the grid
    span() {
      const c = this.$refs.canvas
      return ((c?.width ?? 0) - KEYW) / this.pxPerBeat
    },


    toggleFold() {this.setPref('fold', !this.folded)},


    // The view stays inside the pattern: at most its own length wide, at most
    // the 128 note rows tall, and never scrolled past either end
    clampView(w, h) {
      const len      = this.patBeats
      this.pxPerBeat = Math.max(this.pxPerBeat, (w - KEYW) / len)
      const span     = (w - KEYW) / this.pxPerBeat
      this.scrollX   = clamp(this.scrollX, 0, Math.max(0, len - span))

      if (this.foldRows) {
        // A folded view has as many rows as there are pitches, which is
        // nothing like 128: fitting them is a floor, not a ceiling
        this.rowH    = Math.max(this.rowH, 6)
        this.foldTop = this.clampFold(this.foldTop)
        return
      }

      this.rowH    = Math.max(this.rowH, (this.gridH(h) - this.rulerH) / 128)
      this.topNote = this.clampTop(this.topNote)
    },
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the pattern's own stack while the editor is being
//- worked in (see ui/editorKeys.js)
.pr-editor(tabindex="-1", @keydown="onRootKeys", @pointerdown="takeFocus")
  //- Two rows: what the pattern IS above, what is done TO it below.  One row
  //- of all of it ran off the end of any panel narrower than the graph.
  .pr-bar(v-help)
    //- Back to whatever opened this, where something did.  A roll opened on a
    //- Lanes clip has a stack behind it and no other way out of it -- the curve
    //- editor has had this since the clip editor existed and this did not
    //- (Joseph, 2026-09-20).
    button(v-if="bag", @click="$emit('close')", title="Back to the lanes")
      .fa.fa-chevron-left

    //- What the left button does, first: it governs every gesture on the roll,
    //- and its place in the list is the digit that picks it (ui/rollTools.js).
    //- Down to its glyph on the bar, spelled out when it is opened.
    Select.pr-sel(v-help="'part.tool'", :modelValue="tool", :title="toolTip",
      :choices="modeSel.choices", :labels="modeSel.labels",
      :icons="modeSel.icons", :hints="modeSel.hints", iconOnly,
      @update:modelValue="setTool")
    .pr-sep

    //- The library pair and the eraser act on the whole pattern -- opening,
    //- saving and emptying it -- so they come before anything inside it
    button(v-help="'tool.open'", @click="browsing = 'open'",
      title="Browse the library")
      .fa.fa-folder-open
    button(v-help="'tool.save'", @click="saveToLibrary",
      title="Save to the library")
      .fa.fa-floppy-o
    button(v-help="'tool.clear'", @click="clearPattern",
      title="Clear the pattern")
      .fa.fa-eraser
    .pr-sep

    button(v-help="'tool.record'", @click="toggleRecord",
      :class="{'pr-rec': recording}", title="Record live MIDI") ●
    button(v-help="'tool.step'", @click="toggleStep", :class="{on: stepping}",
      title="Step input: play notes to write them a step at a time")
      .fa.fa-step-forward
    .pr-sep

    label.pr-num(v-help="'part.bars'", title="Pattern length (bars)")
      | bars
      //- Input, not a bare field: a bound `value` is re-patched over what is
      //- being typed on every re-render, and the roll re-renders every frame
      Input(type="number", min="1", :modelValue="bars", @change="setLen($event)")
    button(v-help="'tool.double'", @click="double",
      title="Double the length, pattern and all") ×2
    Select.pr-sel(v-if="leaf.inputs.play", v-help="'PianoRoll:input.play'",
      :modelValue="leaf.inputs.play.value", :title="playTip",
      :choices="leaf.inputs.play.choices", :icons="playIcons", iconOnly,
      @update:modelValue="setSib('play', $event)")
    .pr-sep

    select(v-help="'part.scale'", :value="scaleRoot",
      @change="setRoot(+$event.target.value)", title="Scale root")
      option(v-for="(nm, i) in noteNames", :value="i") {{nm}}
    select(v-help="'part.scale'", :value="scaleName",
      @change="setScale($event.target.value)", title="Scale")
      option(v-for="nm in scaleNames", :value="nm") {{nm}}
    button(v-help="'tool.lock'", @click="toggleLock", :class="{on: scaleLock}",
      title="Snap notes to scale")
      .fa.fa-lock
    .pr-sep

    Select.pr-sel(v-help="'part.lane'", :modelValue="lane", :title="laneTip",
      :choices="laneSel.choices", :labels="laneSel.labels",
      :icons="laneSel.icons", iconOnly,
      @update:modelValue="setPref('lane', $event)")
    select(v-help="'part.snap'", :value="snap",
      @change="setPref('snap', +$event.target.value)",
      title="Snap step (hold Alt to ignore it)")
      option(:value="4") 1/1
      option(:value="2") 1/2
      option(:value="1") 1/4
      option(:value="0.6667") 1/4T
      option(:value="0.5") 1/8
      option(:value="0.375") 1/8•
      option(:value="0.3333") 1/8T
      option(:value="0.25") 1/16
      option(:value="0.1875") 1/16•
      option(:value="0.1667") 1/16T
      option(:value="0.125") 1/32
      option(:value="0.0625") 1/64

    //- What the gestures are, at the far end of the row that holds the
    //- settings they modify
    .pr-hint(v-help="'part.gestures'", title="1-5 pick a tool · Ctrl-drag copies · Shift locks the axis · Alt ignores the snap · Alt-wheel sets velocity · right-click deletes")
      | ctrl = copy, shift = lock

  .pr-bar(v-help)
    //- What steps the work comes first, as it does on the frame editor's bar.
    //- These are the ROLL's own stack -- the whole session is one step on the
    //- project's (see beforeUnmount).
    button(v-help="'tool.undo'", :disabled="!hostUndoable",
      :title="undoTitle", @click="hostUndo")
      .fa.fa-undo
    button(v-help="'tool.redo'", :disabled="!hostRedoable",
      :title="redoTitle", @click="hostRedo")
      .fa.fa-repeat
    .pr-sep

    //- The commands, all of which act on the selection else the whole pattern
    template(v-for="(t, i) in tools", :key="i")
      .pr-sep(v-if="t.sep")
      //- Each command's own name is what its help is written under (rollTools)
      button(v-else, v-help="`tool.${t.fn}`", @click="runTool(t)",
        :title="`${t.name} — ${t.hint} (${t.key ? 'Ctrl-' + t.key.toUpperCase() + ', ' : ''}${scope})`")
        | {{t.label}}
    .pr-sep

    button(v-help="'tool.fold'", @click="toggleFold", :class="{on: folded}",
      title="Show only the pitches that have notes")
      .fa.fa-compress
    //- The same icon the graph's own zoom-to-fit wears (see MenuBar.snap)
    button(v-help="'tool.fit'", @click="fitToNotes",
      title="Fit the view to the notes")
      .fa.fa-plus-square-o
    button(v-help="'tool.zoom'", @click="zoom(1 / 1.25)",
      title="Zoom out (Ctrl-wheel)")
      .fa.fa-search-minus
    button(v-help="'tool.zoom'", @click="zoom(1.25)",
      title="Zoom in (Ctrl-wheel)")
      .fa.fa-search-plus
    .pr-sep

    //- The banks last of the left-hand group: which pattern is on show is the
    //- coarsest thing here, and switching one is a step you take between edits
    //- rather than during them.
    //-
    //- Only where there IS a list of them.  Opened on one bag -- a Lanes note
    //- clip -- the pattern is the whole of what there is, and every one of
    //- these reads a list that is not there (see `banked`).
    template(v-if="banked")
      button(v-help="'part.banks'", @click="setBank(data.pattern - 1)",
        title="Previous bank") ‹
      span.pr-bank(v-help="'part.banks'") {{bankLabel}}
      button(v-help="'part.banks'", @click="setBank(data.pattern + 1)",
        title="Next bank") ›
      button(v-help="'part.banks'", @click="addBank", title="Add bank") +
      button(v-help="'part.banks'", @click="dupBank", title="Duplicate bank") ⧉
      button(v-help="'part.banks'", @click="delBank", title="Delete bank") ✕

    span.pr-loop(v-help="'part.loop'",
      title="The loop, in bars — drag the markers in the ruler")
      | ⟲ {{loopText}}

  .pr-room(v-help="'part.roll'", ref="room", :title="tip", tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @dblclick="onDblClick",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown")
    canvas(ref="canvas")

  //- What a time range can be done to, on the right button inside it
  PopupMenu(v-if="menuOn", ref="menu", label="Time", :menu="timeMenu",
    @select="onTimeMenu")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @close="onCloseBrowser")

  //- How a MIDI file's tracks map onto banks
  dialog.pr-import(ref="importDlg", @cancel.prevent="closeImport")
    .pr-import-body
      p Import {{importData ? importData.tracks.length : 0}} MIDI track(s) into:
      button(@click="applyImport('bank')") One bank per track
      button(@click="applyImport('merge')") One new merged bank
      button(@click="applyImport('replace')") Replace current bank
      button.pr-cancel(@click="closeImport") Cancel
</template>


<style lang="stylus">
// A tab of the bottom panel: the toolbar and the roll (cf. .beat-editor)
.pr-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  outline none                    // focused for Ctrl-Z, not to be drawn round

  .pr-bar
    display flex
    align-items center
    gap 4px
    padding 4px 8px
    background #111
    // Between the rows, then under them both.  The inner one is dimmer: it
    // divides one bar from another, it does not end the bar.
    border-bottom 1px solid #222
    overflow-x auto
    font-size 12px
    color #ccc

    &:last-of-type
      border-bottom-color #333

    > *
      flex-shrink 0

    button, select, input
      font-size 12px
      color #ccc
      background #2e2e2e
      border 1px solid #444
      border-radius 3px

    button
      padding 2px 8px
      cursor pointer

      &:hover
        background #3a3a3a

      &.on
        color #fff
        background #3a5a8a
        border-color #5a7aaa

      &.pr-rec
        color #fff
        background #a33
        border-color #c55

      &:disabled
        opacity 0.35
        cursor default
        background #2e2e2e

    select
      padding 2px 4px

    .pr-num
      display flex
      align-items center
      gap 4px
      color #aaa

      input
        width 3.5em
        padding 2px 4px
        text-align left           // Input.vue's own rule right-aligns it

    .pr-bank
      min-width 34px
      text-align center

    // The three icon dropdowns: sized by their glyph, and to the height of the
    // buttons beside them (see components/Select.vue)
    .pr-sel
      height 20px

    // One of these ends each row, pushed right by the slack: the gestures on
    // the settings row, the loop range on the one that acts on the notes
    .pr-hint, .pr-loop
      margin-left auto
      padding-left 12px
      white-space nowrap

    .pr-hint
      color #777
      font-size 10px

    .pr-loop
      color #888
      font-size 11px

    .pr-sep
      width 1px
      height 14px
      margin 0 4px
      background #444

  .pr-room
    flex 1
    min-height 0
    position relative
    outline none
    touch-action none

    canvas
      width 100%
      height 100%
      display block
      cursor inherit


// The MIDI import dialog
.pr-import
  padding 0
  color #e0e0e0
  background #2e2e2e
  border 1px solid #3a3a3a

  &::backdrop
    background rgba(0, 0, 0, 0.4)

  .pr-import-body
    display flex
    flex-direction column
    gap 6px
    padding 16px
    min-width 200px

    p
      margin 0 0 4px 0
      font-size 12px

    button
      font-size 12px
      padding 6px 10px
      text-align left
      color #e0e0e0
      background #3a3a3a
      border none
      border-radius 4px
      cursor pointer

      &:hover
        background #4a4a4a

    .pr-cancel
      text-align center
      margin-top 4px
</style>
