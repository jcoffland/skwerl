<script>
import MIDIFile    from '../algo/MIDIFile.js'
import registry    from '../engine/MediaRegistry.js'
import mediaHolder from '../ui/mediaHolder.js'
import elemLeaf    from '../ui/elemLeaf.js'
import elBox       from '../ui/elBox.js'
import rollDraw, {KEYW, EDGE, LANEH, MINDUR, clamp, pc}
  from '../ui/rollDraw.js'
import {extend, ctrlKey, isPan, isRemove, lockAxis, freeform, wheelAct,
  fine} from '../ui/pointer.js'
import TOOLS, {BY_KEY} from '../ui/rollTools.js'
import {patternLen} from '../engine/mediaDrop.js'
import {SCALES}     from '../engine/note.js'

let clipboard = null                        // shared across piano rolls

// What each expression lane rests at.  `chance` is 1 -- a note plays unless
// you say otherwise -- and everything else is 0 but velocity.
const LANE_DEF = {vel: 0.8, pres: 0, glide: 0, chance: 1, range: 0}


// How far back the roll's own stack reaches.  Higher than the frame editor's
// 100: an entry here is a handful of note ops, not a whole frame description,
// so the same room costs a fraction as much to carry.
const HIST_MAX = 400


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
  mixins:    [mediaHolder, elBox, elemLeaf, rollDraw],
  mediaKind: 'midi',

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
  },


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
    }
  },


  // None of it reactive:
  //  - recPending: note -> {beat, vel} while held
  //  - opened:     the patterns this session undoes back TO
  //  - dirty:      whether anything has been done since, so leaving is a step
  //  - store:      the debounced autosave a transient edit has to ask for
  created() {
    this.recPending = new Map()
    this.held       = new Set()      // notes down, while stepping
    this.opened     = null
    this.dirty      = false
    this.store      = null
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
    // are one setting however many places draw the component (cf. BeatSeq's div)
    snap() {return this.data.snap ?? 0.25},  // grid, in beats
    lane() {return this.data.lane ?? ''},    // '' | vel | pres | glide


    // Everything this writes is the COMPONENT's own -- the patterns, which one
    // is on show, the scale -- and not one element's subtree of config.data, so
    // it addresses the root of it and not `elDataPath`.  A Piano Roll has no
    // per-element division of its data: the element IS the component's view.
    notesPath() {return ['data', 'patterns', this.data.pattern, 'notes']},


    bankLabel() {
      const d = this.data
      return `${d.pattern + 1}/${d.patterns.length}`
    },


    bars() {return Math.max(1, Math.round(this.pattern.len / this.barBeats))},

    scaleNames() {return Object.keys(SCALES)},
    channel()    {return this.data.channel ?? 0},
    tools()      {return TOOLS},

    // What a command names in its tooltip: how far it reaches
    scope() {
      const n = this.selected.size
      return n ? `${n} selected note${n == 1 ? '' : 's'}` : 'the whole pattern'
    },


    noteCount() {return this.pattern.notes.length},


    // --- the pattern's own stack ---------------------------------------------
    // It lives in `config.data`, exactly where a compound and a frame document
    // keep theirs, so closing the panel and coming back resumes where it left
    // off.  Mutated in place and never patched: the worker never reads it, and
    // a patch per keystroke carrying the whole history would be most of the
    // project on every note.
    stack() {return this.data?.history ?? null},

    hostUndoable() {return !!this.stack?.undo?.length},
    hostRedoable() {return !!this.stack?.redo?.length},

    // What the buttons SAY, which is what they would do: a stack of "move
    // notes" and "quantize" is worth naming, and "Undo" alone is not
    undoTitle() {return this.stepTitle('Undo', this.stack?.undo)},
    redoTitle() {return this.stepTitle('Redo', this.stack?.redo)},


    // The loop range in bars, which the two markers otherwise only imply
    loopText() {
      const bb = this.barBeats
      const at = f => +(f * this.pattern.len / bb + 1).toFixed(2)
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

    // A history is only valid for the notes it was made against.  Anything
    // that moved them while this was closed -- a project undo of the session
    // entry, a MIDI file dropped on the face, a bank loaded over them -- leaves
    // entries describing a pattern that is not there, and the answer is to
    // throw them away rather than to apply them to something else.
    const d = this.data
    if (d?.history && d.history.key != patKey(d.patterns)) d.history = null

    // Opened means focused, so Ctrl-Z is the ROLL's from the first keystroke.
    // Without this the editor only claimed the keyboard once something in it
    // had been clicked -- open the panel, press Ctrl-Z, and the graph undid
    // instead, which is not what the editor in front of you should do.
    //
    // Not in `mounted` directly: a panel mounts its view hidden for a tick to
    // measure it (see PanelView.settled), and a `visibility: hidden` element
    // cannot take focus.
    setTimeout(() => this.$el?.focus(), 0)
  },


  // Leaving is what puts ONE entry on the project's stack: a session is
  // fine-grained from inside and a single step from outside, which is the whole
  // of what the second scope buys.  Closing the panel, picking another
  // component and switching the panel's tab all reach here, so nothing else has
  // to be defined as "exit" (see ui/FrameEditor.vue).
  beforeUnmount() {
    clearTimeout(this.store)
    if (!this.dirty || !this.opened) return

    try {
      const d   = this.data
      const now = JSON.parse(JSON.stringify(d.patterns))

      // Stamped HERE and nowhere else: an edit is applied through the worker
      // and arrives back as an echo, so the notes are only settled once the
      // editing has stopped -- and the stamp is read on the next mount, which
      // is the only place it is needed.
      if (this.stack) this.stack.key = patKey(now)

      this.$root.command('edit', {id: this.compID, port: this.port,
        desc: 'edit notes',
        patch:   [['set', ['data', 'patterns'], now],
          ['set', ['data', 'pattern'], d.pattern]],
        inverse: [['set', ['data', 'patterns'], this.opened.patterns],
          ['set', ['data', 'pattern'], this.opened.pattern]]})

    } catch (e) {
      console.log(`Piano Roll: could not close the session (${e.message})`)
    }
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


    // --- where an edit goes ---------------------------------------------------
    // Every change to the NOTES comes through here.  It applies to the graph --
    // the worker hears it, so it is audible as it is made -- and goes on the
    // roll's own stack rather than the project's; leaving pushes the one entry
    // that stands for the lot (see beforeUnmount).
    edit(patch, inverse, desc) {
      // What this session undoes back to, captured before its FIRST edit
      this.opened ??= JSON.parse(JSON.stringify(
        {patterns: this.data.patterns, pattern: this.data.pattern}))

      const stack = this.open()
      this.apply(patch, desc)

      stack.undo.push({patch, inverse, desc})
      stack.redo.length = 0
      if (HIST_MAX < stack.undo.length) stack.undo.splice(0, HIST_MAX >> 2)

      this.dirty = true
    },


    // ...and a SETTING, which is applied and persisted with no undo entry at
    // all.  Nothing about the pattern changed: the snap an edit lands on, the
    // lane on show, whether the roll is folded, the scale the grid is lit by
    // and the channel recording listens to are all state about the editor.  A
    // stack of "set lane" between the edits you actually want to step is worse
    // than useless (Joseph, 2026-09-02).
    //
    // `begin-transient` is exactly what the app has for this, and it is also
    // what stops the project being stored -- so `apply` asks for the autosave.
    setPref(key, val) {
      if (val === this.data?.[key]) return
      this.apply([['set', ['data', key], val]], 'set ' + key)
    },


    // Applied to the graph and the worker, with nothing on the project's stack
    apply(patch, desc) {
      this.$root.command('begin-transient')
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse: [], desc})
      this.$root.command('end-transient')

      // A transient edit is deliberately not stored, so the autosave is asked
      // for here -- debounced, because an edit reaches the graph as a worker
      // ECHO and storing it synchronously would serialize the pattern as it was
      // a moment ago.  The entry pushed on the way out is not transient, so it
      // stores by itself and is the backstop for this.
      clearTimeout(this.store)
      this.store = setTimeout(() => {
        this.$root.modified = true
        this.$root.storeProject()
      }, 250)
    },


    // The stack, laid down on first use.  Assigned rather than patched, for the
    // reasons in `stack` above.
    open() {
      const d = this.data
      if (!d.history) d.history = {undo: [], redo: [], key: 0}
      return d.history
    },


    hostUndo() {
      const stack = this.open()
      const e     = stack.undo.pop()
      if (!e) return

      this.apply(e.inverse, e.desc)
      stack.redo.push(e)
      this.dirty = true
      this.selected = new Set()
    },


    hostRedo() {
      const stack = this.open()
      const e     = stack.redo.pop()
      if (!e) return

      this.apply(e.patch, e.desc)
      stack.undo.push(e)
      this.dirty = true
      this.selected = new Set()
    },


    // What a step would do, for the button that takes it
    stepTitle(what, stack) {
      const desc = stack?.[stack.length - 1]?.desc
      return desc ? `${what} ${desc}` : what
    },


    // Ctrl-Z here steps the PATTERN's stack, not the project's, while the
    // editor has the keyboard -- the same claim the frame editor makes on its
    // own box (see FrameEditor.onKeys).  A text field keeps its native undo.
    onKeys(e) {
      if (!ctrlKey(e)) return
      const k = e.key.toLowerCase()
      if (k != 'z' && k != 'y') return
      if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return

      e.preventDefault()
      e.stopPropagation()
      if (k == 'y' || extend(e)) this.hostRedo()
      else this.hostUndo()
    },


    // A press anywhere in the editor claims the keyboard for it -- unless the
    // roll itself already took it, or a field is being typed in, which focusing
    // the root would blur mid-edit
    takeFocus(e) {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return
      if (!this.$el.contains(document.activeElement) ||
          document.activeElement == document.body)
        this.$el.focus()
    },


    // The selection, as indices that are still notes.  The watcher on
    // `noteCount` prunes it, but an edit reaches the graph by the WORKER ECHO
    // and a read can land in between -- so every path that dereferences the
    // selection goes through this rather than iterating the Set.
    selIdx() {
      const n = this.pattern.notes.length
      return [...this.selected].filter(i => i < n)
    },


    hitTest(x, y) {
      const n     = this.yToNote(y)
      const notes = this.pattern.notes

      for (let i = notes.length - 1; 0 <= i; i--) {
        const note = notes[i]
        if (note.note != n) continue
        const x0 = this.beatToX(note.t)
        const x1 = this.beatToX(note.t + note.dur)
        if (x < x0 || x1 < x) continue
        return {i, edge: x1 - EDGE <= x}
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

      const hit = this.hitTest(x, y)

      if (hit) {
        // Ctrl toggles one, Shift adds -- and Ctrl-DRAG is still the copy,
        // which never collides because a copy needs travel (see
        // docs/Mouse_Input.md)
        if (ctrlKey(e) && this.selected.has(hit.i)) this.selected.delete(hit.i)
        else {
          if (!extend(e) && !ctrlKey(e)) this.selected.clear()
          this.selected.add(hit.i)
        }

        this.drag = hit.edge ? {mode: 'resize', dDur: 0}
          : {mode: 'move', dBeat: 0, dNote: 0, copy: ctrlKey(e)}

      } else if (extend(e))
        this.drag = {mode: 'marquee', x0: x, y0: y, x1: x, y1: y}

      else {
        this.selected.clear()
        const t = Math.max(0, this.snapTo(this.xToBeat(x), e, Math.floor))
        this.drag = {mode: 'create',
          note: {t, note: clamp(this.snapPitch(this.yToNote(y)), 0, 127),
            dur: this.snap, vel: 0.8}}
        this.sendPreview(this.drag.note.note)   // audition while drawing
      }

      this.$refs.room.style.cursor = this.cursor(this.drag.mode)
      this.draw()
    },


    cursor(mode) {
      if (mode == 'move')   return 'move'
      if (mode == 'resize') return 'ew-resize'
      return 'crosshair'
    },


    onPointerMove(e) {
      const x = this.px(e)
      const y = this.py(e)
      const d = this.drag

      if (!d) return this.hover(x, y)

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
        const L = this.pattern.len || 1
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

      if (d.mode == 'move') {
        // Shift locks the drag to the axis it has moved furthest along, as
        // FL's does -- transposing a chord without nudging its timing, or the
        // other way round, is otherwise a very steady hand
        const lock = lockAxis(e) && (Math.abs(x - this.startX) <
          Math.abs(y - this.startY) ? 'y' : 'x')

        d.dBeat = lock == 'y' ? 0
          : this.snapTo(this.xToBeat(x) - this.xToBeat(this.startX), e,
            Math.round)
        d.dNote = lock == 'x' ? 0
          : this.yToNote(y) - this.yToNote(this.startY)

      } else if (d.mode == 'resize') {
        d.dDur = this.xToBeat(x) - this.xToBeat(this.startX)   // raw delta
        d.free = freeform(e)
        this.previewResize()                                   // live audio
      }

      else if (d.mode == 'create')
        d.note.dur = Math.max(this.snap,
          this.snapTo(this.xToBeat(x), e, Math.ceil) - d.note.t)

      else if (d.mode == 'marquee') {
        d.x1 = x
        d.y1 = y
      }

      this.draw()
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
        const cur = d.port == 'start' ? this.start : this.end
        this.setSib(d.port, d.frac, cur)
        return this.draw()
      }

      if (d.mode == 'lane') return this.commitLane(d)

      const path  = this.notesPath
      const notes = this.pattern.notes

      if (d.mode == 'create') {
        this.sendPreview(d.note.note, false)   // stop audition, then commit
        const i = notes.length
        this.edit([['ins', [...path, i], d.note]], [['del', [...path, i]]],
          'add note')
        this.selected = new Set([i])

      } else if (d.mode == 'move' && d.copy && (d.dBeat || d.dNote)) {
        const patch = []
        const inv   = []
        const sel   = new Set()
        let i = notes.length
        for (const idx of this.selIdx()) {
          const n = notes[idx]
          patch.push(['ins', [...path, i], {...n,
            t:    Math.max(0, n.t + d.dBeat),
            note: this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote),
          }])
          sel.add(i)
          i++
        }
        for (let k = i - 1; notes.length <= k; k--)
          inv.push(['del', [...path, k]])
        this.edit(patch, inv, 'copy notes')
        this.selected = sel

      } else if (d.mode == 'move' && (d.dBeat || d.dNote)) {
        const patch = []
        const inv   = []
        for (const i of this.selIdx()) {
          const n    = notes[i]
          const t    = Math.max(0, n.t + d.dBeat)
          const note = this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote)
          patch.push(['set', [...path, i, 't'], t])
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 't'], n.t])
          inv.push(['set', [...path, i, 'note'], n.note])
        }
        this.edit(patch, inv, 'move notes')

      } else if (d.mode == 'resize') {
        const patch = []
        const inv   = []
        for (const i of this.selIdx()) {
          const n   = notes[i]
          const dur = this.resizeDur(n, d)
          if (dur == n.dur) continue
          patch.push(['set', [...path, i, 'dur'], dur])
          inv.push(['set', [...path, i, 'dur'], n.dur])
        }
        if (patch.length) this.edit(patch, inv, 'resize notes')

      } else if (d.mode == 'marquee') this.selectInRect(d)

      this.draw()
    },


    // Shift-drag, so it EXTENDS: what was selected stays (see
    // docs/Mouse_Input.md).  It used to replace, which made a marquee useless
    // for adding the one note a first sweep missed.
    selectInRect(d) {
      const b0  = this.xToBeat(Math.min(d.x0, d.x1))
      const b1  = this.xToBeat(Math.max(d.x0, d.x1))
      const n0  = this.yToNote(Math.max(d.y0, d.y1))
      const n1  = this.yToNote(Math.min(d.y0, d.y1))
      const sel = new Set(this.selected)

      this.pattern.notes.forEach((note, i) => {
        if (n0 <= note.note && note.note <= n1 &&
            b0 < note.t + note.dur && note.t < b1) sel.add(i)
      })

      this.selected = sel
    },


    onContextMenu(e) {
      e.preventDefault()
      e.stopPropagation()                    // don't open the component menu
      const hit = this.hitTest(this.px(e), this.py(e))
      if (!hit) return
      if (!this.selected.has(hit.i)) this.selected = new Set([hit.i])
      this.deleteSelected()
    },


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
        if (!this.selected.size) return      // nothing of ours; let it bubble
        e.preventDefault()
        e.stopPropagation()
        this.selected = new Set()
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
          this.selected = new Set(this.pattern.notes.map((_, i) => i))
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
      const notes = this.pattern.notes
      const patch = []
      const inv   = []

      for (const i of this.selIdx()) {
        const n = notes[i]
        if (dBeat) {
          patch.push(['set', [...path, i, 't'], Math.max(0, n.t + dBeat)])
          inv.push(['set', [...path, i, 't'], n.t])
        }
        if (dNote) {
          const note = this.snapPitch(clamp(n.note + dNote, 0, 127), dNote)
          patch.push(['set', [...path, i, 'note'], note])
          inv.push(['set', [...path, i, 'note'], n.note])
        }
      }

      if (patch.length) this.edit(patch, inv, 'nudge notes')
    },


    // New duration for note n under the current resize drag: snap its end to
    // the grid (Alt = free/unsnapped), floored at MINDUR
    resizeDur(n, d) {
      if (!d.dDur) return n.dur                    // not dragged yet
      let end = n.t + n.dur + d.dDur
      if (!d.free) end = Math.round(end / this.snap) * this.snap
      return Math.max(MINDUR, end - n.t)
    },


    // Live audio while resizing: push new durations to the worker only, not
    // the undo history (committed on release)
    previewResize() {
      const d     = this.drag
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = []
      for (const i of this.selIdx())
        patch.push(['set', [...path, i, 'dur'], this.resizeDur(notes[i], d)])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Restore the worker to the committed durations (cancelled resize)
    revertResize() {
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = []
      for (const i of this.selIdx())
        patch.push(['set', [...path, i, 'dur'], notes[i].dur])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Copy selected notes (times normalized so the earliest sits at 0)
    copySelection() {
      if (!this.selected.size) return
      const notes = this.pattern.notes
      const sel   = this.selIdx().sort((a, b) => a - b)
      let minT = Infinity
      for (const i of sel) minT = Math.min(minT, notes[i].t)
      clipboard = sel.map(i => ({...notes[i], t: notes[i].t - minT}))
    },


    // Paste the clipboard where the pointer is (snapped), else at the playhead
    // -- which is invisible, and 0, while the transport is stopped.  Selects
    // the new notes.
    paste() {
      if (!clipboard?.length) return
      const path  = this.notesPath
      const notes = this.pattern.notes
      const where = this.hoverBeat ?? this.playhead * this.pattern.len
      const at    = Math.max(0, this.snapTo(where, null, Math.round))
      const patch = []
      const inv   = []
      const sel   = new Set()
      let i = notes.length
      for (const n of clipboard) {
        patch.push(['ins', [...path, i],
          {...n, t: at + n.t, note: this.snapPitch(n.note)}])
        sel.add(i)
        i++
      }
      for (let k = i - 1; notes.length <= k; k--) inv.push(['del', [...path, k]])
      this.edit(patch, inv, 'paste notes')
      this.selected = sel
      this.draw()
    },


    // App closes the view on Escape; this only has to get in the way of that
    // while a note is being drawn, which Escape abandons instead.
    onEscKey(e) {
      if (e.key != 'Escape' || !this.drag) return
      e.preventDefault()
      this.cancelDrag()
    },


    // Abort an in-progress drag without committing (Esc, or lost capture)
    cancelDrag() {
      if (!this.drag) return
      if (this.drag.mode == 'key')    this.sendPreview(this.drag.note, false)
      if (this.drag.mode == 'create') this.sendPreview(this.drag.note.note, false)
      if (this.drag.mode == 'resize') this.revertResize()
      if (this.drag.mode == 'lane')   this.revertLane()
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
      const n = this.pattern.notes[i]
      return n ? this.noteField(n) : 0
    },


    laneHit(x) {
      const notes = this.pattern.notes
      for (let i = notes.length - 1; 0 <= i; i--)
        if (this.beatToX(notes[i].t) <= x &&
            x <= this.beatToX(notes[i].t + notes[i].dur)) return i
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
      const notes = this.pattern.notes
      const key   = this.lane
      const patch = []
      const inv   = []
      for (const i of d.targets) {
        patch.push(['set', [...path, i, key], d.val])
        inv.push(['set', [...path, i, key], this.noteField(notes[i])])
      }
      if (patch.length) this.edit(patch, inv, 'set ' + key)
      this.draw()
    },


    // Live audio while dragging a lane value (worker only, no undo entry)
    previewLane() {
      const d     = this.drag
      const path  = this.notesPath
      const patch = d.targets.map(i => ['set', [...path, i, this.lane], d.val])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
    },


    // Restore the worker to committed lane values (cancelled lane drag)
    revertLane() {
      const d     = this.drag
      const path  = this.notesPath
      const notes = this.pattern.notes
      const patch = d.targets.map(
        i => ['set', [...path, i, this.lane], this.noteField(notes[i])])
      if (patch.length) this.$root.engine.previewEdit(this.compID, patch, this.port)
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

      if (!this.lane || y < this.laneTop()) return
      const targets = this.laneTargets(x)
      if (targets) this.commitLane({targets, val: this.laneDefault()})
    },


    // Every note of one pitch, as clicking a piano key does in Bitwig and
    // (with shift) in Live -- the fastest way to retune or thin one drum
    selectPitch(n) {
      const sel = new Set()
      this.pattern.notes.forEach((note, i) => {if (note.note == n) sel.add(i)})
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

      const notes  = this.pattern.notes
      const base   = h - 2
      const ppb    = this.v().pxPerBeat
      const hasSel = 0 < this.selected.size

      for (let i = 0; i < notes.length; i++) {
        const n  = notes[i]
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
      const n    = this.pattern.notes[d.targets[0]]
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


    // --- MIDI channel / record ------------------------------------------------
    // Which channel recording listens to and an export is tagged with: a
    // filter, not a note (see setPref)
    setChannel(c) {this.setPref('channel', clamp(c, 0, 16))},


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
      const i    = this.pattern.notes.length

      this.edit([['ins', [...path, i],
        {t: this.cue, dur: this.snap, note, vel: vel ?? 0.8}]],
        [['del', [...path, i]]], 'step note')
    },


    // Move the cue, wrapping inside the pattern.  A rest is just a step with
    // nothing written at it.
    stepBy(n) {
      const len = this.pattern.len || 1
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
      const beat = this.qBeat(this.playhead * this.pattern.len)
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
      let dur = this.qBeat(this.playhead * this.pattern.len) - p.beat
      if (dur <= 0) dur = this.snap            // note-off after a loop wrap
      const i = this.pattern.notes.length
      this.edit([['ins', [...this.notesPath, i],
        {t: p.beat, dur, note: n, vel: p.vel}]],
        [['del', [...this.notesPath, i]]], 'record note')
    },


    // --- Commands -------------------------------------------------------------
    // Which notes a command acts on: the selection, else all of them (Live's
    // rule -- see ui/rollTools.js).  Sorted, so an op that rewrites in place
    // and one that appends both see the pattern in time order.
    targets() {
      const notes = this.pattern.notes
      const idx   = this.selected.size ? this.selIdx()
        : notes.map((_, i) => i)
      return idx.sort((a, b) => notes[a].t - notes[b].t || a - b)
    },


    // A command that rewrites fields of existing notes: it says what one note
    // becomes and this makes the patch, dropping the notes it does not change
    rewrite(desc, each) {
      const path  = this.notesPath
      const notes = this.pattern.notes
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
        }
      })

      if (patch.length) this.edit(patch, inv, desc)
    },


    // ...and one that replaces the note list outright, for the commands that
    // add or remove notes.  Whole-array, since indices move under them.
    replace(desc, list) {
      const path = this.notesPath
      const was  = this.pattern.notes.map(n => ({...n}))
      this.edit([['set', path, list]], [['set', path, was]], desc)
      this.selected = new Set()
    },


    runTool(t) {this[t.fn]()},


    quantize() {
      this.rewrite('quantize', n => ({t: Math.max(0, this.qBeat(n.t))}))
    },


    // Each note runs to the start of the next ON ITS OWN PITCH-INDEPENDENT
    // TIMELINE: the next note in time, whatever its pitch, which is what makes
    // a monophonic line legato.  The last one keeps its length.
    legato() {
      const notes = this.pattern.notes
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
      const notes = this.pattern.notes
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
      let at = notes.length

      for (const i of idx) {
        patch.push(['ins', [...path, at], {...notes[i], t: notes[i].t + by}])
        sel.add(at)
        at++
      }
      for (let k = at - 1; notes.length <= k; k--)
        inv.push(['del', [...path, k]])

      this.edit(patch, inv, 'duplicate notes')
      this.selected = sel
    },


    // Notes of one pitch that touch or overlap become one, keeping the first
    // note's expression -- the inverse of chop
    join() {
      const notes = this.pattern.notes
      const idx   = new Set(this.targets())
      const keep  = []
      const open  = new Map()                // pitch -> index into `keep`

      this.pattern.notes.forEach((n, i) => {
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

      this.pattern.notes.forEach((n, i) => {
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
      const notes = this.pattern.notes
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
      const notes = this.pattern.notes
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
    humanize() {
      const by = this.snap * 0.15

      this.rewrite('humanize notes', n => ({
        t:   Math.max(0, +(n.t + (Math.random() * 2 - 1) * by).toFixed(6)),
        vel: clamp(Math.round(((n.vel ?? 0.8) +
          (Math.random() * 2 - 1) * 0.12) * 100) / 100, 0.05, 1),
      }))
    },


    clearGridSelection() {this.$root.$refs.grid?.clearSelection?.()},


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
        [['ins', ['data', 'patterns', i], {len: this.pattern.len, notes: []}],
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
      const cur = this.pattern.len
      if (len == cur) return
      const path = ['data', 'patterns', this.data.pattern, 'len']
      this.edit([['set', path, len]], [['set', path, cur]], 'set length')
    },


    // Twice as long, the current pattern copied into the new half
    double() {
      const base  = ['data', 'patterns', this.data.pattern]
      const len   = this.pattern.len
      const notes = this.pattern.notes.map(n => ({...n}))

      this.edit(
        [['set', [...base, 'len'], len * 2],
          ['set', [...base, 'notes'],
            [...notes, ...notes.map(n => ({...n, t: n.t + len}))]]],
        [['set', [...base, 'len'], len],
          ['set', [...base, 'notes'], notes]], 'double pattern')
    },


    clearPattern() {
      const notes = this.pattern.notes
      if (!notes.length) return
      const path = this.notesPath
      this.edit([['set', path, []]],
        [['set', path, notes.map(n => ({...n}))]], 'clear pattern')
      this.selected = new Set()
    },


    // --- Library --------------------------------------------------------------
    // Load and save both go through the library, which is also where getting a
    // file on or off the disk lives (see MediaGallery's Import/Export)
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
      const L = this.pattern.len || 1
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

      this.$refs.room.style.cursor = mark ? 'ew-resize'
        : ruler ? 'zoom-in' : keys ? 'pointer'
          : hit ? (hit.edge ? 'ew-resize' : 'move') : 'crosshair'
    },


    noteTip(i) {
      const n  = this.pattern.notes[i]
      const bb = this.barBeats
      const at = `${Math.floor(n.t / bb) + 1}:` +
        `${(n.t % bb + 1).toFixed(2).replace(/\.00$/, '')}`
      return `${this.noteName(n.note)} @ ${at} · ${+n.dur.toFixed(3)} beats · ` +
        `vel ${Math.round((n.vel ?? 0.8) * 100)}%`
    },


    deleteSelected() {
      if (!this.selected.size) return
      const path  = this.notesPath
      const notes = this.pattern.notes
      const idx   = this.selIdx().sort((a, b) => b - a)        // descending
      const patch = idx.map(i => ['del', [...path, i]])
      const inv   = [...idx].reverse().map(i => ['ins', [...path, i], notes[i]])

      this.edit(patch, inv, 'delete notes')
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

      if (act == 'zoomY') {                  // rows only
        this.rowH    = clamp(this.rowH * Math.exp(-e.deltaY * 0.002), 6, 32)
        this.topNote = this.clampTop(this.topNote)

      } else if (act == 'zoom') {            // time only, about the pointer
        const at  = this.xToBeat(this.px(e))
        const ppb = clamp(this.pxPerBeat * Math.exp(-e.deltaY * 0.002), 8, 200)
        this.pxPerBeat = ppb
        this.scrollX   = Math.max(0, at - (this.px(e) - KEYW) / ppb)

      } else if (act == 'scrollX')
        this.scrollX = Math.max(0, this.scrollX + e.deltaY / this.pxPerBeat)

      else if (this.foldRows)
        this.foldTop = this.clampFold(this.foldTop + Math.sign(e.deltaY) * 2)

      else this.topNote =
        this.clampTop(Math.round(this.topNote - Math.sign(e.deltaY) * 2))
    },


    // Velocity by the wheel: the selection if the note under the pointer is in
    // it, else that note alone -- the same rule the lane follows
    wheelVel(e) {
      const hit = this.hitTest(this.px(e), this.py(e))
      if (!hit) return
      const targets = this.selected.has(hit.i) ? this.selIdx() : [hit.i]
      const by      = -Math.sign(e.deltaY) * (fine(e) ? 0.01 : 0.05)
      const path    = this.notesPath
      const notes   = this.pattern.notes
      const patch   = []
      const inv     = []

      for (const i of targets) {
        const was = notes[i].vel ?? 0.8
        const vel = clamp(Math.round((was + by) * 100) / 100, 0, 1)
        if (vel == was) continue
        patch.push(['set', [...path, i, 'vel'], vel])
        inv.push(['set', [...path, i, 'vel'], notes[i].vel])
      }

      if (patch.length) this.edit(patch, inv, 'set velocity')
    },


    // Display geometry of note i, with any active drag transform applied
    noteRect(i) {
      const n = this.pattern.notes[i]
      const d = this.drag
      const sel = this.selected.has(i)
      let {t, note, dur, vel, chance} = n

      if (d && sel) {
        if (d.mode == 'move' && !d.copy) {   // copy leaves originals in place
          t    = Math.max(0, t + d.dBeat)
          note = this.snapPitch(clamp(note + d.dNote, 0, 127), d.dNote)
        } else if (d.mode == 'resize') dur = this.resizeDur(n, d)
      }

      return {t, note, dur, vel, chance, sel}
    },


    // The drag feedback rollDraw's scene leaves to the editor: the note being
    // drawn, the ghost copies of a ctrl-drag, and the marquee.  Plus the step
    // cue, which is not a drag but belongs on the same layer.
    drawOverlays(ctx, w, rowH, ppb) {
      if (this.stepping) this.drawCue(ctx, w)

      const d = this.drag
      if (!d) return

      if (d.mode == 'create')
        this.drawNote(ctx, w, rowH, ppb, {...d.note, sel: true})

      if (d.mode == 'move' && d.copy)
        for (const i of this.selIdx()) {
          const n = this.pattern.notes[i]
          this.drawNote(ctx, w, rowH, ppb, {
            t:    Math.max(0, n.t + d.dBeat),
            note: this.snapPitch(clamp(n.note + d.dNote, 0, 127), d.dNote),
            dur:  n.dur,
            sel:  true,
          })
        }

      if (d.mode == 'marquee') {
        const rx = Math.min(d.x0, d.x1)
        const ry = Math.min(d.y0, d.y1)
        ctx.fillStyle   = 'rgba(74, 158, 255, 0.15)'
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'
        ctx.fillRect(rx, ry, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0))
        ctx.strokeRect(rx, ry, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0))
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
      for (const n of this.pattern.notes) {
        minB = Math.min(minB, n.t)
        maxB = Math.max(maxB, n.t + n.dur)
      }
      if (maxB <= minB) {                    // empty: the whole pattern
        minB = 0
        maxB = this.pattern.len || 1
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
      const len      = this.pattern.len || 1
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
//- worked in (see onKeys)
.pr-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  //- Two rows: what the pattern IS above, what is done TO it below.  One row
  //- of all of it ran off the end of any panel narrower than the graph.
  .pr-bar
    //- The library pair and the eraser act on the whole pattern -- opening,
    //- saving and emptying it -- so they come before anything inside it
    button(@click="browsing = true", title="Browse the library")
      .fa.fa-folder-open
    button(@click="saveToLibrary", title="Save to the library")
      .fa.fa-floppy-o
    button(@click="clearPattern", title="Clear the pattern")
      .fa.fa-eraser
    .pr-sep

    button(@click="toggleRecord", :class="{'pr-rec': recording}",
      title="Record live MIDI") ●
    button(@click="toggleStep", :class="{on: stepping}",
      title="Step input: play notes to write them a step at a time")
      .fa.fa-step-forward
    select(:value="channel", @change="setChannel(+$event.target.value)",
      title="MIDI channel")
      option(value="0") Omni
      option(v-for="c in 16", :value="c") Ch{{c}}
    .pr-sep

    label.pr-num(title="Pattern length (bars)")
      | bars
      input(type="number", min="1", :value="bars",
        @change="setLen($event.target.value)")
    button(@click="double", title="Double the length, pattern and all") ×2
    select(v-if="leaf.inputs.play", :value="leaf.inputs.play.value",
      title="What a gate edge starts",
      @change="setSib('play', $event.target.value)")
      option(v-for="m in leaf.inputs.play.choices", :value="m") {{m}}
    .pr-sep

    select(:value="scaleRoot", @change="setRoot(+$event.target.value)",
      title="Scale root")
      option(v-for="(nm, i) in noteNames", :value="i") {{nm}}
    select(:value="scaleName", @change="setScale($event.target.value)",
      title="Scale")
      option(v-for="nm in scaleNames", :value="nm") {{nm}}
    button(@click="toggleLock", :class="{on: scaleLock}",
      title="Snap notes to scale")
      .fa.fa-lock
    .pr-sep

    select(:value="lane", @change="setPref('lane', $event.target.value)",
      title="Edit lane")
      option(value="") Lane
      option(value="vel") Vel
      option(value="pres") Press
      option(value="glide") Glide
      option(value="chance") Chance
      option(value="range") Vel range
    select(:value="snap", @change="setPref('snap', +$event.target.value)",
      title="Snap step (hold Alt to ignore it)")
      option(:value="1") 1/4
      option(:value="0.6667") 1/4T
      option(:value="0.5") 1/8
      option(:value="0.375") 1/8·
      option(:value="0.3333") 1/8T
      option(:value="0.25") 1/16
      option(:value="0.1875") 1/16·
      option(:value="0.1667") 1/16T
      option(:value="0.125") 1/32
      option(:value="0.0625") 1/64

    //- What the gestures are, at the far end of the row that holds the
    //- settings they modify
    .pr-hint(title="Ctrl-drag copies · Shift locks the axis · Alt ignores the snap · Alt-wheel sets velocity · right-click deletes")
      | ctrl = copy, shift = lock

  .pr-bar
    //- What steps the work comes first, as it does on the frame editor's bar.
    //- These are the ROLL's own stack -- the whole session is one step on the
    //- project's (see beforeUnmount).
    button(:disabled="!hostUndoable", :title="undoTitle", @click="hostUndo")
      .fa.fa-undo
    button(:disabled="!hostRedoable", :title="redoTitle", @click="hostRedo")
      .fa.fa-repeat
    .pr-sep

    //- The commands, all of which act on the selection else the whole pattern
    template(v-for="(t, i) in tools", :key="i")
      .pr-sep(v-if="t.sep")
      button(v-else, @click="runTool(t)",
        :title="`${t.name} — ${t.hint} (${t.key ? 'Ctrl-' + t.key.toUpperCase() + ', ' : ''}${scope})`")
        | {{t.label}}
    .pr-sep

    button(@click="toggleFold", :class="{on: folded}",
      title="Show only the pitches that have notes")
      .fa.fa-compress
    //- The same icon the graph's own zoom-to-fit wears (see MenuBar.snap)
    button(@click="fitToNotes", title="Fit the view to the notes")
      .fa.fa-plus-square-o
    button(@click="zoom(1 / 1.25)", title="Zoom out (Ctrl-wheel)")
      .fa.fa-search-minus
    button(@click="zoom(1.25)", title="Zoom in (Ctrl-wheel)")
      .fa.fa-search-plus
    .pr-sep

    //- The banks last of the left-hand group: which pattern is on show is the
    //- coarsest thing here, and switching one is a step you take between edits
    //- rather than during them
    button(@click="setBank(data.pattern - 1)", title="Previous bank") ‹
    span.pr-bank {{bankLabel}}
    button(@click="setBank(data.pattern + 1)", title="Next bank") ›
    button(@click="addBank", title="Add bank") +
    button(@click="dupBank", title="Duplicate bank") ⧉
    button(@click="delBank", title="Delete bank") ✕

    span.pr-loop(title="The loop, in bars — drag the markers in the ruler")
      | ⟲ {{loopText}}

  .pr-room(ref="room", :title="tip", tabindex="0",
    @pointerdown="onPointerDown",
    @pointermove="onPointerMove",
    @pointerup="onPointerUp",
    @pointercancel="onPointerUp",
    @lostpointercapture="onLostCapture",
    @dblclick="onDblClick",
    @contextmenu="onContextMenu",
    @keydown="onKeyDown")
    canvas(ref="canvas")

  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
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

    .pr-bank
      min-width 34px
      text-align center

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
