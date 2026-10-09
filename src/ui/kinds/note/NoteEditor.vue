<script>
import MIDIFile    from '../../../algo/MIDIFile.js'
import registry    from '../../../engine/MediaRegistry.js'
import mediaHolder from '../../mediaHolder.js'
import elemLeaf    from '../../elemLeaf.js'
import elBox       from '../../elBox.js'
import editorKeys  from '../../editorKeys.js'
import docEditor   from '../../docEditor.js'
import {NoteUI}    from './NoteUI.js'
import {elPort}    from '../../../components/uiElement.js'
import noteDraw, {KEYW, EXPRH, clamp, pc} from './noteDraw.js'
import {NoteEdit}   from './noteEdit.js'
import {ItemEdit}   from '../../editor/ItemEdit.js'
import {TIME_TOOLS} from '../../editor/tools.js'
import {ctrlKey, isRemove, freeform, fine} from '../../pointer.js'
import {typing} from '../../keys.js'
import {deleteTime, insertTime, duplicateTime} from '../../../algo/timeRange.js'
import TOOLS, {BY_KEY, MODES, MODE_SEL, EXPR_SEL}
  from './noteTools.js'
import Random       from '../../../algo/Random.js'
import {mix32}      from '../../../algo/seed.js'
import {notePattern} from '../../../engine/mediaDrop.js'
import {Axis, PAD}  from '../../editor/Axis.js'
import editorBase, {RULER_H} from '../../editor/editorBase.js'
import Patch        from '../../../engine/Patch.js'
import T            from '../../theme.js'
import {MINDUR, SCALES} from '../../../engine/note.js'
import Select       from '../../../components/Select.vue'
import EditorBar    from '../../editor/EditorBar.vue'

// The editor's own stream, for the commands that need a wobble.  Seeded once
// per session and shared by every roll -- these are one-shot edits, not a DSP
// stream, so what matters is only that it is not the global `Math.random`
// every other part of the app is drawing from (see algo/seed.js).
const rand = new Random(mix32(Date.now()))

// The closest the roll zooms in, px per beat: a 1/64 note some 60px wide.  It
// was 200, and a fit on a short pattern in a wide panel stopped there, with the
// slack all after the notes (Joseph, 2026-09-24).
const MAXPPB = 4000

// How long the wheel rests before a velocity turn is one step (see wheelValue)
const WHEEL_MS = 500


// The Piano Roll editor: the roll at a size worth editing at, under a toolbar
// of the settings that drive it.  Mounted by the face element wherever there is
// room for one -- which is the bottom panel (see ui/kinds/note/NoteFace.vue and elBox.js)
// -- exactly as a Beat Seq brings SeqEditor with it, so a compound's face
// opens the same editor with no special case.
//
// What it draws is the noteDraw mixin, the view it draws at is the editor
// base's, and a gesture on the notes is NoteEdit's (see ui/editor/ItemEdit.js)
// -- the selection, the region, the clipboard with it.  What is here is the
// keys, the expression row, recording, the commands, banks and the library:
// everything a thumbnail has no use for.
export default {
  name: 'NoteEditor',
  components: {Select, EditorBar},
  // `docEditor` LAST: it owns the edit surface `mediaHolder` also brings in.
  // The view is the editor base's, over noteDraw's picture of it.
  mixins:    [mediaHolder, elBox, elemLeaf, noteDraw, editorBase, editorKeys,
    docEditor],
  mediaKind: 'midi',

  // The roll owns the scope, so it owns the step: a hundred note edits here are
  // a hundred steps in it and ONE from the grid (see ui/docEditor.js).
  //
  // Provided as well, so a view mounted inside would write through here rather
  // than around it (see ui/editHost.js).
  provide() {return {editHost: this}},


  // What every editor is handed (see docs/Clip_Kinds.md): the component, the
  // element naming what is edited -- its face element, or a clip's path (see
  // ui/panels/Lanes.vue) -- and where it is playing, in beats into the pattern
  props: {
    compID:   {type: String},
    comp:     {type: Object},
    el:       {type: Object, default: {}},
    head:     {type: Number, default: -1},
    headBank: {type: Number, default: -1},    // ...and the bank it is in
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
      hoverAt:   null,                       // ...while it is over the roll
      foldTop:   0,                          // first folded row on show
      // How many notes are selected, for the tooltips that name it: the
      // selection itself is NoteEdit's and not reactive (see redraw)
      nPicked:   0,
      // A gesture of the VIEW's own -- the bars, a pan, the ruler, the loop's
      // edges, a key auditioned (see ui/editor/editorBase.viewDown).  One on
      // the notes is NoteEdit's.
      drag:      null,
      recording: false,                      // capturing live MIDI
      stepping:  false,                      // step input: keys write at `cue`
      cue:       0,                          // ...where the next note lands
      // What the left button does (see ui/kinds/note/noteTools.js).  NOT a pref: a
      // pattern that reopened in Erase is a trap, so every open is Pointer.
      tool:      'point',
      timeSel:   null,                       // what the time buttons act on
    }
  },


  // None of them reactive: `recPending` is note -> {beat, vel} while held,
  // `held` the notes down while stepping, and `previewed` the notes the
  // worker was last sent to play while a drag was heard (see preview).  The
  // gestures on the notes, and what a commit has told the host but the echo
  // has not brought back yet, are NoteEdit's (see noteNow).  The visit and the
  // pending autosave are `docEditor`'s (see ui/docEditor.js).
  created() {
    this.recPending = new Map()
    this.held       = new Set()
    this.itemEdit   = new NoteEdit(this)
    this.previewed  = null
    this.wheelHold  = undefined      // a velocity turn, held (see wheelValue)
    this.wheelT     = 0
  },


  computed: {
    // What the media mixin and the shared drawing address: the face element
    // this editor stands in for (see noteDraw and mediaHolder)
    ui()      {return this.el},
    editing() {return true},
    exprOn()  {return !!this.expr},
    rulerH()  {return RULER_H},
    port()    {return elPort(this.el)},

    // What the editor base asks of the view (see ui/editor/editorBase.js): the
    // keys left of the roll, how far in time may zoom -- a 1/64 note some 60px
    // wide -- and how tall a row may be
    gutterW()     {return KEYW},
    maxScale()    {return MAXPPB},
    crossBounds() {return [6, 32]},
    folded()  {return !!this.prefs.fold},

    // Only the pitch rows holding notes, highest first (see noteDraw)
    foldRows() {
      if (!this.folded) return null
      const s = new Set()
      for (const n of this.pattern.notes) s.add(n.note)
      return s.size ? [...s].sort((a, b) => b - a) : null
    },

    // Editing prefs live in config.data, so they survive closing the panel and
    // are one setting however many places draw the component (cf. BeatSeq's
    // div).  `snap` is one of them, on the mixin: the picture is drawn from it.
    // The expression row on show.  Stored as `lane`, which is what it was
    // called when it was saved.
    expr() {return this.prefs.lane ?? ''},    // '' | vel | pres | glide


    // The active mode, and what the roll wears while it is on
    modeSel()    {return MODE_SEL},
    mode()       {return MODES.find(m => m.id == this.tool) ?? MODES[0]},
    toolCursor() {return this.mode.cursor},
    toolTip()    {return `${this.mode.name} — ${this.mode.hint} (1-5)`},
    timeTools()  {return TIME_TOOLS},

    // The other two dropdowns that are down to a glyph on the bar.  A tooltip
    // each, because what they are is no longer written beside them.
    exprSel()   {return EXPR_SEL},
    exprTip()   {return `Expression row: ${EXPR_SEL.labels[this.expr]}`},

    // Where the pointer is, top right of the bar: bar:beat, and what is under
    // it -- a pitch, a value (Joseph, 2026-10-06)
    readout() {
      const h = this.hoverAt
      if (!h) return ''
      const val = this.readoutValue(h.y)
      return `${this.beatText(Math.max(0, h.beat))}${val ? '  ' + val : ''}`
    },

    // Everything this writes is the COMPONENT's own -- the patterns, which one
    // is on show, the scale -- and not one element's subtree of config.data, so
    // it addresses the root of it and not `elDataPath`.  A Piano Roll has no
    // per-element division of its data: the element IS the component's view.
    notesPath() {return [...this.patPath, 'notes']},



    bankLabel() {
      const d = this.data
      if (!this.banked) return ''

      return `${d.pattern + 1}/${d.patterns.length}`
    },

    // Where a wired `bank` has the head in another bank than the one on show
    playOther() {
      const b = this.headBank
      return this.banked && 0 <= b && b != this.data.pattern
    },


    scaleNames() {return Object.keys(SCALES)},
    channel()    {return this.prefs.channel ?? 0},
    tools()      {return TOOLS},

    // What a command names in its tooltip: how far it reaches
    scope() {
      const n = this.nPicked
      return n ? `${n} selected` : 'the whole pattern'
    },


    noteCount() {return this.pattern.notes.length},


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // Its own component, or the CLIP where it is opened on one, which is where
    // every edit then lands (see noteDraw.patPath)
    docPath() {return this.banked ? null : this.patPath},
    docDesc() {return 'edit notes'},


    // The loop in bars, which its two edges otherwise only imply
    loopText() {
      const at = b => +(b / this.barBeats + 1).toFixed(2)
      return `${at(this.loop.from)} – ${at(this.loop.to)}`
    },
  },


  watch: {
    // The host's play head, drawn as the thumbnail draws its own (see
    // noteDraw.onMessage)
    head: {handler(h) {this.playhead = Math.max(0, h)}, immediate: true},

    pxPerBeat() {this.draw()},
    rowH()      {this.draw()},
    scrollX()   {this.draw()},
    topNote()   {this.draw()},
    foldTop()   {this.draw()},
    cue()       {this.draw()},
    stepping()  {this.draw()},


    // A region belongs to the tool that made it: left lying about under Draw
    // it is a wash over the notes that nothing acts on
    tool() {
      this.itemEdit.sel = null
      this.cursorTo(this.toolCursor)
      this.redraw()
    },


    // The echo, which is what a held commit was waiting for: `command` only
    // SENDS, and the config is written when the worker sends the edit back
    // (see App.command and ui/editHost.js).  The notes changing IS that echo,
    // so what was being held for it can go.
    //
    // The NOTES and not `data`: anything else written to the bag lets go of the
    // hold early.  The roll's own undo stack did, when it was kept in `data`,
    // one line after the hold was taken -- and the flash it exists to stop was
    // still there (Joseph, 2026-09-11).
    //
    // It draws as well as clearing: the mixin's own watcher runs first, so the
    // frame it drew still had the hold in it.
    // ...and the loop, by the same rule
    'pattern.play'() {
      if (!this.pendLoop) return
      this.pendLoop = null
      this.draw()
    },


    'pattern.notes': {deep: true, handler() {this.itemEdit.echoed(0)}},


    // A note is addressed by its INDEX -- there are no note ids -- so a list
    // that shrank leaves the selection pointing past the end of it: an undo, a
    // bank switch, an import, or one of the commands that rewrites the whole
    // list.  Reading one of those threw.  Pruned here so every path that
    // iterates the selection sees only notes that exist (see selIdx).
    noteCount() {
      this.itemEdit.prune()
      this.redraw()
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
    this.endWheel()

    const mh = this.$root.engine?.midiHandler
    if (this.recording) mh?.off('note', this.onRecMIDINote)
    if (this.stepping)  mh?.off('note', this.onStepNote)
    if (this.recording || this.stepping) this.previewAllOff()
  },


  methods: {
    // The grid lock off is Alt held for every gesture (Joseph, 2026-10-01)
    snapTo(b, e, round) {
      if (!this.snapOn || e && freeform(e)) return b
      return round(b / this.snap) * this.snap
    },


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // A note is addressed by its index, and a step just rewrote the list
    docStep() {this.itemEdit.clearPicks()},

    // A wheel turn still held is committed inside the visit, not after it
    docFlush() {this.endWheel()},


    // Every change to the NOTES comes through here (see docEditor.hostEdit).  A
    // wheel turn still being held is finished first: it is a step of its own.
    edit(patch, inverse, desc) {
      this.endWheel()
      this.hostEdit(patch, inverse, desc)
    },


    // ...and a SETTING -- the snap an edit lands on, the expression row on show, whether
    // the roll is folded, the scale the grid is lit by and the channel
    // recording listens to -- is `setPref` (see ui/editor/prefs.js)


    // --- what NoteEdit asks of the roll (see ui/editor/ItemEdit.js) -----------
    items() {return this.pattern.notes},


    // Where the notes are: beats across, a row a pitch down, in the grid
    // between the keys and the scrollbar, the ruler and the expression row
    mapOf() {
      return {xOf: b => this.beatToX(b), tOf: x => this.xToBeat(x),
        yOf: n => this.noteToY(n), cOf: y => this.yToNote(y), ch: this.rowH,
        snapT: (b, e, round) => this.snapTo(b, e, round),
        top: this.rulerH, bottom: this.exprTop(), left: KEYW, right: this.vw}
    },


    // An edit of the notes, as what changed in them -- against the list the
    // gesture STARTED from, which is also what undoes it (see Patch.lean)
    commit([{now, was}], desc) {
      this.edit(Patch.diff(this.notesPath, was, now),
        [['set', this.notesPath, was]], desc)
    },


    // ...and heard as it goes, which is the worker alone.  Against what the
    // worker was last sent, so a drag abandoned sends back what it had moved.
    preview([{now}]) {
      const was = this.previewed ?? this.notesNow()
      this.previewed = now
      if (now == this.notesNow()) this.previewed = null

      const patch = Patch.diff(this.notesPath, was, now)
      if (patch.length) this.hostPreview(patch)
    },


    redraw() {
      this.nPicked = this.itemEdit.count()
      this.timeSel = this.timeSpan()
      this.draw()
    },


    // A paste lands where the pointer is, else at the play head -- which is
    // invisible, and 0, while the transport is stopped
    pasteAt() {return this.hoverBeat ?? this.playhead},

    audition(note, on) {this.sendPreview(note, on)},


    // The selection, as indices that are still notes, in order
    selIdx() {return this.itemEdit.picks(0)},


    // A note as the host will have it once the echo lands (see
    // ui/editor/echo.js): every read of a note's geometry goes through here,
    // the ones that build the next edit included
    noteNow(i) {return this.itemEdit.now(0)[i]},


    // ...the whole of it, for the commands that read every note, and how many
    // are DRAWN -- the drag's working list, a note being drawn and all (see
    // noteDraw.renderScene)
    notesNow() {return this.itemEdit.now(0)},

    noteTotal() {return this.itemEdit.shown(0).length},


    // One note onto the end of the pattern, selected (see NoteEdit.addNote)
    addNote(note, desc) {this.itemEdit.addNote(0, note, desc)},


    // --- the pointer -----------------------------------------------------------
    onPointerDown(e) {
      if (isRemove(e)) return                // right button: delete (contextmenu)

      e.preventDefault()
      e.stopPropagation()
      this.$refs.room.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
      this.$refs.room.focus()
      this.clearGridSelection()              // editing notes deselects comps

      const x = this.px(e)
      const y = this.py(e)

      // The scrollbars, the middle button's pan and the ruler (see
      // ui/editor/editorBase.viewDown)
      if (this.viewDown(e, x, y)) return

      if (this.inExpr(x, y)) {
        if (this.itemEdit.startExpr(0, x, y)) this.cursorTo('ns-resize')
        return this.draw()
      }

      if (x < KEYW) {                        // piano key column: audition only
        if (!this.pitched) return
        const n = this.yToNote(y)
        this.sendPreview(n)
        this.drag = {mode: 'key', note: n}
        this.cursorTo('pointer')
        this.draw()
        return
      }

      // Everything above this line means the same whichever tool is active --
      // the ruler zooms, the keys audition, the expression row writes.  What a press on
      // the ROLL does is the tool's (see ui/kinds/note/noteTools.js).
      this.itemEdit.down(e, x, y, 0)
      this.cursorTo(this.cursor(this.itemEdit.drag))
    },


    cursor(d) {
      const mode = d?.mode
      if (mode == 'move')   return 'move'
      if (mode == 'resize') return 'ew-resize'
      if (mode == 'sel')    return ItemEdit.edgeCursor(d)
      if (mode == 'create' || mode == 'band') return 'crosshair'
      return this.toolCursor
    },


    onPointerMove(e) {
      const x = this.px(e)
      const y = this.py(e)
      const d = this.drag

      this.hoverAt = KEYW <= x ? {beat: this.xToBeat(x), y} : null

      if (this.itemEdit.move(e, x, y)) {
        const s = this.itemEdit.drag
        if (s.mode == 'sel') this.cursorTo(ItemEdit.edgeCursor(s))
        return
      }

      if (!d) return this.hover(x, y)
      if (this.viewMove(d, x, y, e)) return

      if (d.mode == 'key') {
        const n = this.yToNote(y)
        if (n != d.note) {
          this.sendPreview(d.note, false)
          this.sendPreview(n)
          d.note = n
          this.draw()
        }
      }
    },


    onPointerUp() {
      const d = this.drag
      this.drag = null
      this.previewed = null

      if (this.itemEdit.drag) return this.itemEdit.up()
      if (!d || this.viewUp(d)) return

      if (d.mode == 'key') {
        this.sendPreview(d.note, false)
        return this.draw()
      }
    },


    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu

      const x = this.px(e)
      const y = this.py(e)

      const hit = this.itemEdit.hit(0, x, y)
      if (!hit) return
      if (!this.itemEdit.pickedIn(0).has(hit.k))
        this.itemEdit.setPicks(0, new Set([hit.k]))
      this.deleteSelected()
    },


    // --- Time range -----------------------------------------------------------
    // What the time buttons act on (see ui/editor/tools.TIME_TOOLS): the span
    // the Select tool marked out, else from the first selected note's start to
    // the last one's end -- the time the selection covers, rounded up to the
    // grid, so a bar of short 1/16s duplicates into the next bar
    timeSpan() {
      const s = this.itemEdit.sel
      if (s?.time) return {t0: s.t0, t1: s.t1}

      const all   = this.notesNow()
      const picks = this.itemEdit.picks(0).map(k => all[k])
      if (!picks.length) return null

      const t0 = Math.min(...picks.map(n => n.t))
      const by = Math.max(...picks.map(n => n.t + n.dur)) - t0
      const q  = this.snap
      return 0 < by ? {t0, t1: t0 + (0 < q ? Math.ceil(by / q - 1e-9) * q : by)}
        : null
    },


    runTime(t) {this[t.fn]()},


    // The loop onto the range
    loopToSel() {
      const s = this.timeSpan()
      if (s) this.setLoop({from: s.t0, to: s.t1}, 'set loop region')
    },


    // --- the loop ------------------------------------------------------------
    // The pattern's own `play`, as a sample document holds its loop: where it
    // starts, in beats, and how long it is in bars (see NoteKind).
    // Committed as one field, so the pair is always one step.
    setLoop(loop, desc) {
      const [op, inv] = this.loopOps(loop)
      this.edit([op], [inv], desc)
    },


    // ...the op that writes it and the one that puts it back.  What was
    // written is held until the echo brings it back, as a note is, or an edge
    // let go of flashes back to where it was (see noteNow, `pattern.play`).
    loopOps(loop) {
      const path = [...this.patPath, 'play']
      const op   = ['set', path,
        {from: loop.from, bars: (loop.to - loop.from) / this.barBeats}]
      const inv  = ['set', path, this.pattern.play ?? null]

      this.pendLoop = loop
      return [op, inv]
    },


    // The three that move time itself.  What each does to the notes is
    // algo/timeRange.js; what is here is where the loop goes with them, and
    // where the range is left afterwards.
    //
    // A loop edge moves as a note starting there would, so the loop keeps
    // playing the same notes -- less what was deleted, plus what was inserted.
    deleteTime() {
      const s = this.timeSpan()
      if (!s) return
      const by  = s.t1 - s.t0
      const cut = b => b <= s.t0 ? b : b < s.t1 ? s.t0 : b - by
      const {from, to} = this.loopNow()

      this.setRange('delete time', deleteTime(this.notesNow(), s.t0, s.t1),
        {from: cut(from), to: Math.max(cut(from) + (this.snap || MINDUR), cut(to))})
      this.itemEdit.sel = null           // the span it named is gone
    },


    // An insert AT the loop's start is inside it, and so is one at its end:
    // the time goes into the loop either way
    insertTime() {
      const s = this.timeSpan()
      if (!s) return
      const by = s.t1 - s.t0
      const {from, to} = this.loopNow()

      this.setRange('insert time', insertTime(this.notesNow(), s.t0, s.t1),
        {from: s.t0 < from ? from + by : from, to: s.t0 <= to ? to + by : to})
    },


    // The range moves on to the copy, so running it again fills the bar.  The
    // loop reaches the copy if it did not already.
    duplicateTime() {
      const s = this.timeSpan()
      if (!s) return
      const by  = s.t1 - s.t0
      const out = duplicateTime(this.notesNow(), s.t0, s.t1)
      if (out.length == this.notesNow().length) return      // nothing in it
      const {from, to} = this.loopNow()

      this.setRange('duplicate time', out,
        {from, to: Math.max(to, s.t1 + by)})
      this.itemEdit.sel = {i: 0, c0: -Infinity, c1: Infinity, time: true,
        t0: s.t1, t1: s.t1 + by}
    },


    // The notes and the loop as ONE step: every time op changes both, and an
    // undo that put the notes back but not the loop would leave the pattern a
    // different shape than it started.  The notes as what changed in them --
    // the ones past the range moved, the ones in it gone or copied -- against
    // the list the host will have (see Patch.diff, notesNow).
    setRange(desc, notes, loop) {
      const path = this.notesPath
      const was  = this.notesNow()
      const [op, inv] = this.loopOps(loop)

      this.edit([...Patch.diff(path, was, notes), op],
        [['set', path, was], inv], desc)

      this.itemEdit.echo.hold(0, notes)
      this.itemEdit.clearPicks()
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
      const on = () => {
        e.preventDefault()
        e.stopPropagation()
      }

      // A key being auditioned is the view's, and goes first
      if (k == 'Escape' && this.drag) {
        on()
        return this.cancelDrag()
      }

      if (ctrlKey(e)) {
        // The loop off the time range, which is why Legato is on Ctrl-T (see
        // ui/kinds/note/noteTools.js)
        if (k == 'l' || k == 'L') {
          on()
          return this.loopToSel()
        }

        // The command tier, one key each (see ui/kinds/note/noteTools.js).
        // None of them is a clipboard key, so nothing here shadows Ctrl-C/X/V.
        const tool = BY_KEY[k.toLowerCase()]
        if (tool) {
          on()
          return this.runTool(tool)
        }
      }

      // While stepping the arrows move the CUE: right is a rest, left takes
      // the last step back.  Nothing is selected in that mode anyway.
      if (this.stepping && (k == 'ArrowRight' || k == 'ArrowLeft')) {
        on()
        return this.stepBy(k == 'ArrowRight' ? 1 : -1)
      }

      // Esc, Delete, the clipboard, select-all and the arrows are every
      // editor's (see ui/editor/ItemEdit.key)
      this.itemEdit.key(e)
    },


    // A note being drawn owns Escape wherever the focus is -- the room's own
    // handler only sees it once something in the editor holds the keyboard.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag && !this.itemEdit.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      const d = this.drag
      if (d?.mode == 'key') this.sendPreview(d.note, false)
      this.drag = null
      this.itemEdit.cancel()
      this.previewed = null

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
    onLostCapture() {if (this.drag || this.itemEdit.drag) this.cancelDrag()},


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


    // --- Expression row (velocity/pressure/glide) ----------------------------
    // Its gestures are NoteEdit's (see startExpr); what is here is where a
    // value is up the row, and the drawing.
    exprVal(y) {return clamp(1 - (y - this.exprTop() - 2) / (EXPRH - 4), 0, 1)},

    // Whether a press here writes the expression: anywhere in its row
    inExpr(x, y) {return !!this.expr && KEYW <= x && this.exprTop() <= y},

    setExpr(id) {this.setPref('lane', id)},


    // Double-click: the ruler fits the view, a key selects its whole row, a
    // bar in the expression row resets the param to its default
    onDblClick(e) {
      const x = this.px(e)
      const y = this.py(e)
      e.preventDefault()
      e.stopPropagation()

      if (y < this.rulerH) return this.fitToNotes()

      if (x < KEYW && y < this.exprTop())
        return this.pitched && this.selectPitch(this.yToNote(y))

      if (this.inExpr(x, y)) return this.itemEdit.resetExpr(0, x)

      // On the roll, the Pointer tool writes a note (see NoteEdit.dbl)
      if (y < this.exprTop()) this.itemEdit.dbl(e, x, y, 0)
    },


    // Every note of one pitch, as clicking a piano key does in Bitwig and
    // (with shift) in Live -- the fastest way to retune or thin one drum
    selectPitch(n) {
      const sel = new Set()
      this.notesNow().forEach((note, i) => {if (note.note == n) sel.add(i)})
      this.itemEdit.setPicks(0, sel)
    },


    // The expression row: one draggable bar per note for the selected expression param
    drawExpr(ctx, w, h) {
      const top = h - EXPRH
      ctx.fillStyle = T.exprBg
      ctx.fillRect(0, top, w, EXPRH)
      ctx.strokeStyle = T.exprEdge
      this.line(ctx, 0, top, w, top)

      ctx.fillStyle = T.exprLabel
      ctx.font      = '8px sans-serif'
      ctx.fillText(this.expr, 3, top + 9)

      const ie     = this.itemEdit
      const notes  = ie.shown(0)
      const base   = h - 2
      const ppb    = this.v().pxPerBeat
      const hasSel = 0 < ie.count()

      for (let i = 0; i < notes.length; i++) {
        const n  = notes[i]
        const x  = this.beatToX(n.t)
        const nw = Math.max(3, n.dur * ppb)
        if (x + nw < KEYW || w < x) continue
        const bx  = Math.max(KEYW, x)
        const bw  = x + nw - bx
        const bh  = ie.field(n) * (EXPRH - 4)
        const sel = ie.isPicked(0, i)

        // With a selection, non-selected bars fade so the target stands out
        ctx.globalAlpha = hasSel && !sel ? 0.2 : 0.8
        ctx.fillStyle   = sel ? T.noteOn : T.notes
        ctx.fillRect(bx, base - bh, bw, bh)
        ctx.globalAlpha = 1
        ctx.fillStyle   = sel ? T.noteCapOn : T.noteCap
        ctx.fillRect(bx, base - bh, bw, 2)   // cap for readability
      }

      this.drawExprValue(ctx, w, h)
    },


    // What the drag is setting, in figures.  A bar says roughly how much and
    // nothing about how much exactly, and these are the numbers a part gets
    // written against -- velocity in particular.  Only while dragging: a
    // permanent readout over a row of bars is in the way of reading them.
    drawExprValue(ctx, w, h) {
      const d = this.itemEdit.drag
      if (d?.mode != 'expr') return

      const pct  = `${this.expr} ${Math.round(d.val * 100)}%`
      const n    = d.orig[d.targets[0]]
      if (!n) return

      ctx.font = '11px sans-serif'
      const tw = ctx.measureText(pct).width
      // Beside the first bar it is setting, kept on screen at either end, and
      // above the bar top so the value and the level it names are together
      const x  = clamp(this.beatToX(n.t) + 4, KEYW + 2, w - tw - 6)
      const y  = clamp(h - 2 - d.val * (EXPRH - 4) - 6, h - EXPRH + 11, h - 4)

      ctx.fillStyle = T.valueBox
      ctx.fillRect(x - 3, y - 10, tw + 6, 13)
      ctx.fillStyle = T.valueInk
      ctx.fillText(pct, x, y)

      // How many it is setting, where that is not just the one under the
      // pointer -- a drag on a selection moves all of them at once
      if (1 < d.targets.length) {
        const s = `×${d.targets.length}`
        ctx.fillStyle = T.valueCount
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
      this.append([{t: this.cue, dur: this.snap, note, vel: vel ?? 0.8}],
        'step note')
    },


    // Move the cue, wrapping inside the loop.  A rest is just a step with
    // nothing written at it.
    stepBy(n) {
      const {from, to} = this.loopNow()
      const len = to - from

      this.cue = from + (((this.cue - from + n * this.snap) % len) + len) % len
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
      const beat = this.qBeat(this.playhead)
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
      let dur = this.qBeat(this.playhead) - p.beat
      if (dur <= 0) dur = this.snap            // note-off after a loop wrap
      this.append([{t: p.beat, dur, note: n, vel: p.vel}], 'record note')
    },


    // --- Commands -------------------------------------------------------------
    // Which notes a command acts on: the selection, else all of them (Live's
    // rule -- see ui/kinds/note/noteTools.js).  Sorted, so an op that rewrites in place
    // and one that appends both see the pattern in time order.
    targets() {
      const notes = this.notesNow()
      const sel   = this.selIdx()
      const idx   = sel.length ? sel : notes.map((_, i) => i)
      return idx.sort((a, b) => notes[a].t - notes[b].t || a - b)
    },


    // A command that rewrites fields of existing notes: it says what one note
    // becomes and this makes the list, leaving the notes it does not change
    rewrite(desc, each) {
      const notes = this.notesNow()
      const idx   = this.targets()
      const out   = [...notes]
      let changed = false

      idx.forEach((i, k) => {
        const n    = notes[i]
        const next = each(n, k, idx) ?? {}
        for (const [key, val] of Object.entries(next)) {
          if (val === (n[key] ?? undefined) || val == undefined) continue
          out[i]  = {...out[i], [key]: val}
          changed = true
        }
      })

      if (changed) this.itemEdit.commit(0, out, notes, desc)
    },


    // ...and one that hands back the whole note list, for the commands that
    // add or remove notes.  Written as the notes that changed, against the list
    // the host will have: a cut is one note shortened and one inserted, not the
    // pattern again (see commit, Patch.diff).
    replace(desc, list) {
      const was = this.notesNow()
      if (!Patch.diff(this.notesPath, was, list).length) return

      this.itemEdit.commit(0, list, was, desc)
      this.itemEdit.clearPicks()
    },


    // ...and one that ADDS notes, onto the end of the list, handing back
    // where they went
    append(notes, desc) {
      const was = this.notesNow()
      const {list, at} = this.itemEdit.add(was, notes)

      this.itemEdit.commit(0, list, was, desc)
      return new Set(at)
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


    // Notes of one pitch that touch or overlap become one, keeping the first
    // note's expression -- the inverse of chop
    //
    // In TIME order, which the list is not once anything has been moved or
    // copied: walked as stored, an earlier note met after a later one read as
    // overlapping it, joined into nothing and was gone (Joseph, 2026-10-06).
    // A sequence's events have no pitch, so they are all one.
    join() {
      const notes = this.notesNow()
      const out   = notes.map(n => ({...n}))
      const gone  = new Set
      const open  = new Map()                // pitch -> index of its run

      for (const i of this.targets()) {
        const n    = out[i]
        const at   = open.get(n.note)
        const prev = at == undefined ? null : out[at]

        // Only a run: a gap means the next note starts a new one
        if (prev && n.t <= prev.t + prev.dur + 1e-9) {
          prev.dur = Math.max(prev.dur, n.t + n.dur - prev.t)
          gone.add(i)
          continue
        }

        open.set(n.note, i)
      }

      if (gone.size)
        this.replace('join notes', out.filter((_, i) => !gone.has(i)))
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


    // Heard on the host, which the pattern's path tells where: a Lanes plays it
    // on the lane the clip is on (see audio/Lanes.onNote)
    sendPreview(note, on = true) {
      this.$root.engine?.previewNote(this.compID, {n: note, on, path: this.patPath})
    },
    previewAllOff() {
      this.$root.engine?.previewNote(this.compID, {n: -1, path: this.patPath})
    },


    // --- Banks ----------------------------------------------------------------
    setBank(i) {
      const d = this.data
      i = clamp(i, 0, d.patterns.length - 1)
      if (i == d.pattern) return
      this.edit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern]], 'switch bank')
      this.itemEdit.clearPicks()
    },


    addBank() {
      const d = this.data
      const i = d.patterns.length
      this.edit(
        [['ins', ['data', 'patterns', i],
          {notes: [], play: {from: 0,
            bars: (this.loop.to - this.loop.from) / this.barBeats}}],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'add bank')
      this.itemEdit.clearPicks()
    },


    dupBank() {
      const d   = this.data
      const i   = d.patterns.length
      const src = d.patterns[d.pattern]
      const copy = {notes: src.notes.map(n => ({...n})), play: {...src.play}}
      this.edit(
        [['ins', ['data', 'patterns', i], copy], ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], d.pattern],
          ['del', ['data', 'patterns', i]]], 'duplicate bank')
      this.itemEdit.clearPicks()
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
      this.itemEdit.clearPicks()
    },


    // Twice as long: the loop's notes copied in after it, and anything past the
    // loop moved on to make room -- or the selected time, where there is one,
    // which is Duplicate time over it (Joseph, 2026-10-06)
    double() {
      if (this.timeSpan()) return this.duplicateTime()

      const path = this.notesPath
      const {from, to} = this.loopNow()
      const by    = to - from
      const notes = this.notesNow().map(n => ({...n}))
      const out   = notes.map(n => to <= n.t ? {...n, t: n.t + by} : {...n})

      for (const n of notes)
        if (from <= n.t && n.t < to) out.push({...n, t: n.t + by})

      const [op, inv] = this.loopOps({from, to: to + by})
      this.edit([op, ...Patch.diff(path, notes, out)],
        [inv, ['set', path, notes]], 'double pattern')
      this.itemEdit.echo.hold(0, out)
    },


    // ...and the selection, where there is one
    clearPattern() {
      if (this.itemEdit.count()) return this.deleteSelected()

      const notes = this.notesNow()
      if (!notes.length) return
      const path = this.notesPath
      this.edit([['set', path, []]],
        [['set', path, notes.map(n => ({...n}))]], 'clear pattern')
      this.itemEdit.echo.hold(0, [])
      this.itemEdit.clearPicks()
    },


    // --- Library --------------------------------------------------------------
    // What Save writes: the kind's file of what is open -- the banks, or the one
    // pattern a clip is.  The element's own kind was the Lanes' where a clip
    // was opened, and saved the whole stack (see ClipUI.save).
    mediaComp() {
      return {type: NoteUI.save,
        data: this.banked ? this.doc : NoteUI.saveData(this.doc)}
    },


    // Load and save both go through the library, which is also where getting a
    // file on or off the disk lives (see MediaGallery's Import/Export)
    //
    // A MIDI file is not a bag of data keys: its tracks land on banks, so the
    // load is this view's own rather than the mixin's (see ui/mediaHolder.js)
    async loadMedia(uri) {
      let tracks

      try {
        tracks = MIDIFile.parse(await registry.bytes(uri)).tracks
      } catch (e) {
        return this.$root.message(`Could not read MIDI: ${e.message}`)
      }

      if (!tracks.length) return this.$root.message('No notes in that file')

      this.applyImport(tracks)
    },


    // A MIDI file's tracks: one per bank, or -- opened on a clip -- all of them
    // in one, looping over them all
    applyImport(tracks) {
      const bb = this.barBeats
      this.putPatterns(this.banked ? tracks.map(t => notePattern(t.notes, bb))
        : [notePattern(tracks.flatMap(t => t.notes), bb)], 'import MIDI')
    },


    // Patterns from a file: the first into the bank on show, and each one after
    // it into the next bank along, replaced where there is one and added where
    // there is not.
    //
    // Opened on a lane CLIP, the first one's notes and loop, and nothing else:
    // how much lane it covers is its edges' business, so a shorter pattern
    // repeats rather than moving them.  Everything past this is bank machinery,
    // and read `data.patterns` off a Lanes component that has none (Joseph,
    // 2026-09-23; see `banked`).
    putPatterns(pats, desc) {
      if (!this.banked) {
        const [op, inv] = this.loopOps({from: pats[0].play.from,
          to: pats[0].play.from + pats[0].play.bars * this.barBeats})

        this.edit([['set', this.notesPath, pats[0].notes], op],
          [['set', this.notesPath, this.pattern.notes ?? []], inv], desc)
        this.itemEdit.clearPicks()
        return
      }

      const d     = this.data
      const n     = d.patterns.length
      const patch = [], inv = []

      pats.forEach((pat, k) => {
        const i  = d.pattern + k
        const at = ['data', 'patterns', i]

        if (i < n) {
          patch.push(['set', at, pat])
          inv.push(['set', at, d.patterns[i]])
        } else {
          patch.push(['ins', at, pat])
          inv.unshift(['del', at])
        }
      })

      this.edit(patch, inv, desc)
      this.itemEdit.clearPicks()
    },


    // Cursor and tooltip for what is under the pointer.  The roll is one canvas,
    // so the native tooltip has to follow the pointer itself.
    hover(x, y) {
      this.hoverBeat = KEYW <= x ? this.xToBeat(x) : null

      // The ruler's own, and nothing of the roll under it (see
      // ui/editor/editorBase.hoverRuler)
      const ruler = this.hoverRuler(x, y)
      if (ruler) {
        this.tip = ruler.tip
        return this.cursorTo(ruler.cursor)
      }

      const keys  = this.pitched && x < KEYW && y < this.exprTop()
      const hit   = !keys ? this.itemEdit.hit(0, x, y) : null

      if (keys)       this.tip = `${this.noteName(this.yToNote(y))} — ` +
        'double-click selects the row'
      // Naming what is under the pointer is most of what a note-info readout
      // in a panel would say, and it costs nothing to put it in the tooltip
      else if (hit)   this.tip = this.noteTip(hit.k)
      else            this.tip = ''

      // A note is grabbable only under the tools that move one; everywhere
      // else the roll wears what its tool wears (see ui/kinds/note/noteTools.js).  The
      // region's handles come first, as the press does (see onPointerDown).
      const grab = hit && (this.tool == 'point' || this.tool == 'draw')
      const edge = keys ? null : this.itemEdit.selEdge(0, x, y)

      // ...after what writes the expression, which the press takes first
      this.cursorTo(keys ? 'pointer' : this.inExpr(x, y) ? 'ns-resize'
        : edge ? ItemEdit.edgeCursor(edge)
          : grab ? (hit.edge ? 'ew-resize' : 'move') : this.toolCursor)
    },


    // A time as bar:beat, both from one
    beatText(t) {
      const bb = this.barBeats
      return `${Math.floor(t / bb) + 1}:` +
        `${(t % bb + 1).toFixed(2).replace(/\.00$/, '')}`
    },


    // What the corner of the bar reads for the pointer at `y`: the pitch of
    // its row, or in the expression row that row's value
    readoutValue(y) {
      if (y < this.rulerH) return ''
      if (this.exprTop() <= y)
        return this.expr ? `${this.expr} ${this.exprVal(y).toFixed(2)}` : ''
      return this.pitched ? this.noteName(this.yToNote(y)) : ''
    },


    noteTip(i) {
      const n  = this.noteNow(i)
      const at = this.beatText(n.t)
      return `${this.pitched ? this.noteName(n.note) + ' ' : ''}@ ${at} · ` +
        `${+n.dur.toFixed(3)} beats · vel ${Math.round((n.vel ?? 0.8) * 100)}%`
    },


    deleteSelected() {this.itemEdit.deleteSelected()},


    // --- the wheel (see ui/editor/editorBase.onWheel) -------------------------
    // Two rows a notch, folded or not
    scrollCross(e) {
      const by = Math.sign(e.deltaY) * 2
      const at = this.foldRows ? this.foldTop + by
        : 127 - Math.round(this.topNote - by)
      this.setCross(this.clampCross(new Axis(this.rowH, at)))
    },


    // The row under the pointer, unrounded: the row a press landed IN is an
    // integer, but the point the pointer is holding still is somewhere inside
    // it, and rounding it makes the view creep
    crossAt(y) {return this.foldRows ? this.yToRowF(y) : 127 - this.yToNoteF(y)},


    // Alt over a note is its velocity, so the commonest expression edit needs
    // neither the expression row open nor a selection (FL's Alt-wheel): the selection if
    // the note under the pointer is in it, else that note alone -- the same
    // rule the expression row follows.
    //
    // A turn is ONE step however many notches it takes: held while it turns,
    // and committed once it has stopped for WHEEL_MS (see History.hold).
    wheelValue(e) {
      const ie  = this.itemEdit
      const hit = ie.hit(0, this.px(e), this.py(e))
      if (!hit) return
      const targets = ie.pickedIn(0).has(hit.k) ? this.selIdx() : [hit.k]
      const by      = -Math.sign(e.deltaY) * (fine(e) ? 0.01 : 0.05)
      const was     = this.notesNow()
      const out     = [...was]

      for (const i of targets) {
        const at  = was[i].vel ?? 0.8
        const vel = clamp(Math.round((at + by) * 100) / 100, 0, 1)
        if (vel != at) out[i] = {...was[i], vel}
      }

      if (out.every((n, i) => n === was[i])) return

      // Straight to the host rather than through `edit`, which would end the
      // very hold this is inside
      const path = this.notesPath
      this.wheelHold ??= this.$root.holdIn(this.undoScope, 'set velocity')
      this.hostEdit(Patch.diff(path, was, out), [['set', path, was]],
        'set velocity')
      ie.echo.hold(0, out)
      this.draw()
      clearTimeout(this.wheelT)
      this.wheelT = setTimeout(this.endWheel, WHEEL_MS)
    },


    endWheel() {
      if (this.wheelHold == undefined) return
      clearTimeout(this.wheelT)
      this.$root.releaseHold(this.wheelHold, true)
      this.wheelHold = undefined
    },


    // Display geometry of note i, as drawn: the drag's working list while one
    // is changing it, a note being drawn and a Ctrl-drag's copies included, all
    // of them selected (see ui/editor/ItemEdit.shown)
    noteRect(i) {
      const {t, note, dur, vel, chance} = this.itemEdit.shown(0)[i]
      return {t, note, dur, vel, chance, sel: this.itemEdit.isPicked(0, i)}
    },


    // The editor's own marks over the notes, which noteDraw's scene leaves to
    // it: the region a band or a Time drag left (see ItemEdit.paintSel), the
    // step cue, and what a sweep has struck
    drawOverlays(ctx, w, rowH, ppb) {
      if (this.stepping) this.drawCue(ctx, w)
      this.itemEdit.paintSel(ctx)

      const d = this.itemEdit.drag
      if (d?.mode == 'erase' || d?.mode == 'cut')
        this.drawStrike(ctx, w, rowH, ppb)
    },


    // What a sweep has struck, drawn as good as gone -- which is what makes it
    // safe to hold the whole sweep back to one step on release (see
    // ItemEdit.startStrike).  An erased note fades into the background; a cut
    // one shows the line it will come apart on, under the guide the pointer
    // carries.
    drawStrike(ctx, w, rowH, ppb) {
      const d  = this.itemEdit.drag
      const nh = Math.max(1, rowH - 2)

      if (d.mode == 'cut') {
        const gx = this.beatToX(d.at)
        if (KEYW <= gx && gx <= w) {
          ctx.strokeStyle = T.cut
          ctx.setLineDash([3, 3])
          this.line(ctx, gx, this.rulerH, gx, this.exprTop())
          ctx.setLineDash([])
        }
      }

      for (const [i, at] of d.hit) {
        const n = d.orig[i]
        if (!n) continue
        const y = this.noteToY(n.note)
        if (Number.isNaN(y)) continue

        if (d.mode == 'erase') {
          const x = this.beatToX(n.t)
          ctx.globalAlpha = 0.7
          ctx.fillStyle   = T.editorBg
          ctx.fillRect(Math.max(KEYW, x), y + 1,
            x + n.dur * ppb - Math.max(KEYW, x), nh)
          ctx.globalAlpha = 1

        } else {
          const cx = this.beatToX(at)
          ctx.strokeStyle = T.cut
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
      ctx.fillStyle = T.cueWash
      ctx.fillRect(x, this.rulerH, x1 - x, this.exprTop() - this.rulerH)
      ctx.strokeStyle = T.cue
      this.line(ctx, x0, this.rulerH, x0, this.exprTop())
    },


    // --- View -----------------------------------------------------------------
    // Both axes are the editor base's (see ui/editor/editorBase.js): beats
    // across, from `scrollX` at `pxPerBeat`; and rows down at `rowH`, counted
    // from the TOP -- the highest note is row 0, so the row at the top edge is
    // `127 - topNote` -- or, folded, from `foldTop` over the rows shown
    timeAxis() {return new Axis(this.pxPerBeat, this.scrollX)},
    crossAxis() {
      return new Axis(this.rowH, this.foldRows ? this.foldTop : 127 - this.topNote)
    },

    setTime(a) {
      this.pxPerBeat = a.scale
      this.scrollX   = a.start
    },

    setCross(a) {
      this.rowH = a.scale
      if (this.foldRows) this.foldTop = a.start
      else this.topNote = 127 - a.start
    },


    xOfTime(b) {return this.beatToX(b)},
    timeOfX(x) {return this.xToBeat(x)},

    // The rows are the grid less the expression row
    crossH(h) {return this.gridH(h)},


    // How far time may reach: TWICE the pattern's extent -- the loop or the
    // notes, whichever reaches further -- so there is room past both to draw
    // into (Joseph, 2026-09-24)
    timeRoom() {return [0, 2 * this.extent]},


    // The 128 rows, or the pitches a fold shows -- whole ones, so the rows on
    // show are the whole rows that fit
    crossRoom() {return [0, this.foldRows?.length ?? 128]},
    crossSpan(a, gh) {return this.foldRows ? Math.floor(gh / a.scale) : gh / a.scale},


    // The rows kept within MIDI 0-127, the bottom row flush with the bottom of
    // the grid; folded, whole rows of the pitches shown
    clampCross(a, gh = this.viewH(), least = 0) {
      return this.foldRows ? a.clamp(gh, {to: this.foldRows.length, whole: true,
        least}) : a.clamp(gh, {to: 128, least})
    },


    // At most the 128 note rows tall.  A folded view has as many rows as there
    // are pitches, which is nothing like 128: fitting them is a floor, not a
    // ceiling.
    crossLeast(gh) {return this.foldRows ? 6 : Axis.least(gh, 0, 128)},


    // How tall a row can be and still show `rows` of them
    fitRowH(rows) {return clamp(this.viewH() / Math.max(1, rows), 6, 32)},


    // Frame the view to all notes and the loop (the Fit button, and once on
    // open): time across, the pitches they span down
    fitToNotes() {
      if (!this.$refs.canvas) return
      this.fitTime()
      this.fitRows()
    },


    // The loop with it: a pattern of one short note opened zoomed onto that
    // note, with nothing of where it plays (Joseph, 2026-10-01)
    fitTime() {
      let minB = this.loop.from
      let maxB = this.loop.to
      for (const n of this.notesNow()) {
        minB = Math.min(minB, n.t)
        maxB = Math.max(maxB, n.t + n.dur)
      }

      // Centred, so the gap is the same either side: the margin the view may
      // hang over at each end (see ui/editor/editorBase.clampView)
      this.setTime(new Axis(1).fit(minB, maxB, this.viewW(), PAD,
        ...this.timeBounds()))
    },


    fitRows() {
      const fold = this.foldRows
      if (fold) {
        this.rowH    = this.fitRowH(fold.length)
        this.foldTop = 0
        return
      }

      const {hi, rows} = this.noteRange()
      this.setCross(this.clampCross(new Axis(this.fitRowH(rows + 4), 125 - hi)))
    },


    // The shortest the loop drags to: a step
    loopMin() {return this.snap || MINDUR},


    toggleFold() {this.setPref('fold', !this.folded)},
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the pattern's own changes while the editor is
//- being worked in (see ui/editorKeys.js)
.pr-editor(tabindex="-1", @keydown="onRootKeys", @pointerdown="takeFocus")
  //- Two rows: what the pattern IS above, what is done TO it below.  One row
  //- of all of it ran off the end of any panel narrower than the graph.
  .pr-bar.panel-bar(v-help)
    //- Back to whatever opened this, where something did, then the library
    //- pair and the steps: the run every editor's bar opens with (see
    //- ui/editor/EditorBar.vue).  A roll opened on a Lanes clip has a stack
    //- behind it and no other way out of it (Joseph, 2026-09-20).  The steps
    //- are the ROLL's own changes -- the whole visit is one step from the grid
    //- (see ui/docEditor.js).
    EditorBar(:back="!banked", openTitle="Browse the library",
      saveTitle="Save to the library", @back="$emit('close')",
      @open="browsing = 'open'", @save="saveToLibrary")

    //- What the left button does, first: it governs every gesture on the roll,
    //- and its place in the list is the digit that picks it (ui/kinds/note/noteTools.js).
    //- Down to its glyph on the bar, spelled out when it is opened.
    Select.pr-sel(v-help="'part.tool'", :modelValue="tool", :title="toolTip",
      :choices="modeSel.choices", :labels="modeSel.labels",
      :icons="modeSel.icons", :hints="modeSel.hints", iconOnly,
      @update:modelValue="setTool")
    .pb-rule

    //- The eraser acts on the whole pattern, so it comes before anything inside
    //- it
    button(v-help="'tool.clear'", @click="clearPattern",
      title="Delete the selection, else clear the pattern")
      .fa.fa-eraser
    .pb-rule

    //- What has pitch: recording one, stepping one in, and the scale they land on
    template(v-if="pitched")
      button(v-help="'tool.record'", @click="toggleRecord",
        :class="{'pr-rec': recording}", title="Record live MIDI") ●
      button(v-help="'tool.step'", @click="toggleStep", :class="{on: stepping}",
        title="Step input: play notes to write them a step at a time")
        .fa.fa-step-forward
      .pb-rule

      label Scale:
      select(v-help="'part.scale'", :value="scaleRoot",
        @change="setRoot(+$event.target.value)", title="Scale root")
        option(v-for="(nm, i) in noteNames", :value="i") {{nm}}
      select(v-help="'part.scale'", :value="scaleName",
        @change="setScale($event.target.value)", title="Scale")
        option(v-for="nm in scaleNames", :value="nm") {{nm}}
      button(v-help="'tool.lock'", @click="toggleLock",
        :class="{on: scaleLock}", title="Snap notes to scale")
        .fa.fa-music
      .pb-rule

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
    //- Beside the grid it locks to, as on the Lanes toolbar.  The scale's
    //- lock sat here, and read as this one (Joseph, 2026-10-01).
    button(v-help="'tool.snap'", @click="setPref('snapOn', !snapOn)",
      :class="{on: snapOn}", title="Snap to the grid (hold Alt to ignore it)")
      .fa.fa-lock

    label.pr-at(title="Where the pointer is: bar:beat, and what is under it")
      | {{readout}}

  .pr-bar.panel-bar(v-help)
    //- The commands, all of which act on the selection else the whole pattern
    template(v-for="(t, i) in tools", :key="i")
      .pb-rule(v-if="t.sep")
      //- Each command's own name is what its help is written under (noteTools)
      button(v-else, v-help="`tool.${t.fn}`", @click="runTool(t)",
        :title="`${t.name} — ${t.hint} (${t.key ? 'Ctrl-' + t.key.toUpperCase() + ', ' : ''}${scope})`")
        component(v-if="t.icon", :is="`${t.icon}Icon`", :size="14")
        template(v-else) {{t.label}}
    .pb-rule

    //- What a span of time can be done to: the Select span, else the time the
    //- selection covers (ui/editor/tools.TIME_TOOLS)
    button(v-for="t in timeTools", :key="t.fn", v-help="`tool.${t.fn}`",
      :disabled="!timeSel", :title="t.title", @click="runTime(t)")
      component(v-if="t.icon", :is="`${t.icon}Icon`", :size="14")
      template(v-else) {{t.label}}
    .pb-rule

    button(v-if="pitched", v-help="'tool.fold'", @click="toggleFold",
      :class="{on: folded}", title="Show only the pitches that have notes")
      .fa.fa-compress
    //- The same icon the graph's own zoom-to-fit wears (see MenuBar.snap)
    button(v-help="'tool.fit'", @click="fitToNotes",
      title="Fit the view to the events and the loop")
      ScanSquareIcon(:size="14")
    button(v-help="'tool.zoom'", @click="zoom(1 / 1.25)",
      title="Zoom out (Ctrl-wheel)")
      .fa.fa-search-minus
    button(v-help="'tool.zoom'", @click="zoom(1.25)",
      title="Zoom in (Ctrl-wheel)")
      .fa.fa-search-plus

    //- The banks last of the left-hand group: which pattern is on show is the
    //- coarsest thing here, and switching one is a step you take between edits
    //- rather than during them.
    //-
    //- Only where there IS a list of them.  Opened on one bag -- a Lanes note
    //- clip -- the pattern is the whole of what there is, and every one of
    //- these reads a list that is not there (see `banked`).
    template(v-if="banked")
      .pb-rule
      span Banks:
      button(v-help="'part.banks'", @click="setBank(data.pattern - 1)",
        title="Previous bank") ‹
      span.pr-bank(v-help="'part.banks'") {{bankLabel}}
      button(v-help="'part.banks'", @click="setBank(data.pattern + 1)",
        title="Next bank") ›
      button(v-help="'part.banks'", @click="addBank", title="Add bank") +
      button(v-help="'part.banks'", @click="dupBank", title="Duplicate bank") ⧉
      button(v-help="'part.banks'", @click="delBank", title="Delete bank") ✕
      span.pr-playing(v-if="playOther", v-help="'part.banks'",
        title="The bank playing") ▶ {{headBank + 1}}

    label.pr-loop(v-help="'part.loop'",
      title="The loop, in bars — drag its edges in the ruler")
      | ⟲ {{loopText}}

  .pr-room(v-help="'part.roll'", ref="room", :title="tip", tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @dblclick="onDblClick",
    @pointerleave="hoverAt = null",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown")
    canvas(ref="canvas")

    //- Which expression row is open, down in the corner where the row is --
    //- or, with no pitch, what a drag on an event does (see SeqEditor)
    Select.pr-expr-sel(v-help="'part.expr'", :modelValue="expr",
      :title="exprTip", :choices="exprSel.choices", :labels="exprSel.labels",
      :icons="exprSel.icons", iconOnly, @contextmenu.stop, @dblclick.stop,
      @update:modelValue="setExpr")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @close="onCloseBrowser")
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

  // Two rows of the panel bar (see base.styl): what the pattern IS above, what
  // is done TO it below, with a line between and under them
  .pr-bar
    gap 4px
    padding 4px 8px
    border-bottom 1px solid var(--bar-edge)
    overflow-x auto
    font-size 12px
    color var(--bar-ink)

    > *
      flex-shrink 0

    select
      font-size 12px
      padding 2px 4px
      color var(--bar-ink)
      background var(--button)
      border 1px solid var(--button-edge)
      border-radius 3px

    button.pr-rec
      background var(--record)
      border-color var(--record-edge)

    .pr-bank
      min-width 34px
      text-align center

    .pr-playing
      color var(--button-on-ink)
      white-space nowrap

    // The tool dropdown: sized by its glyph, and to the height of the buttons
    // beside it (see components/Select.vue)
    .pr-sel
      height 20px

    // One of these ends each row, pushed right by the slack: the gestures on
    // the settings row, the loop range on the one that acts on the notes
    .pr-at, .pr-loop
      margin-left auto
      padding-left 12px
      white-space nowrap

    .pr-at
      padding-left 10px
      color var(--bar-ink)
      font-family monospace
      font-size 11px
      white-space nowrap

    .pr-loop
      color var(--bar-dim)
      font-size 11px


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

    .pr-expr-sel
      position absolute
      left 2px
      bottom 2px
      height 20px
      font-size 12px
      cursor default
</style>
