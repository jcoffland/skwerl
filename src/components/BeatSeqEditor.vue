<script>
import SeqRow       from '../ui/SeqRow.vue'
import Input        from './Input.vue'
import PanelFile    from '../ui/PanelFile.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import seqMedia     from '../ui/seqMedia.js'
import {DIVISIONS}  from '../engine/MusicalTime.js'
import {barBeats}   from '../engine/transport.js'
import {ctrlKey, extend, isRemove} from '../ui/pointer.js'
import {typing}     from '../ui/keys.js'
import editorKeys   from '../ui/editorKeys.js'
import docEditor    from '../ui/docEditor.js'
import {elData, elDataPath, elValue} from './uiElement.js'
import {BLANK_SEQ, MAX_STEPS, SEQ_MODES, stepBeats}
  from '../engine/seqData.js'

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Every step from `a` to `b`, either way round
const range = (a, b) => Array.from({length: Math.abs(b - a) + 1},
  (_, i) => Math.min(a, b) + i)

// How far a pointer goes before a press is a drag.  Ctrl clicks and Ctrl drags
// are the same press until it has travelled, and so are Shift's range and
// Shift's band (see docs/Mouse_Input.md).
const MOVED = 3

// A copied block of steps, shared across every Beat Seq and seq clip: the
// picked steps kept relative to the first of them, with every mode's value at
// each -- {cells: [{dc, vals}]}.  Every mode, so a block carries what
// sounds AND how hard AND for how long.
let clip = null


// One sequence of steps: a Beat Seq's pattern on show, or a seq clip's `seq`
// on a Lanes lane -- the same thing, so the same editor (see
// docs/BeatSeq_Clips.md).
//
// The row is a SeqRow, which is the same view the face draws with; nothing here
// knows how a step grid is drawn or dragged.  What is here is where the values
// live and the toolbar.
//
// It also owns the SELECTION, and every gesture that works on it: a row hands
// those up rather than running them (see SeqRow.onDown), since the band, the
// copy in flight and the clipboard are all this editor's.
export default {
  name: 'BeatSeqEditor',
  components: {SeqRow, Input, PanelFile, PanelSteps},
  // `docEditor` LAST: it owns the edit surface `seqMedia`'s media holder also
  // brings in
  mixins:     [seqMedia, editorKeys, docEditor],

  // A view inside writes through this rather than around it (see ui/editHost.js)
  provide() {return {editHost: this}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    el:     {type: Object, default: {}},   // the face element that opened this
    head:   {type: Number, default: -1},   // where it is playing, in steps
    // A sequence this editor is opened ON, rather than its component's pattern:
    // the path into `config.data` where it lives, `data` first.  A Lanes seq
    // clip is one (see ui/panels/Lanes.vue).  Absent, it edits the pattern on
    // show, as its face element addresses it.
    bag:    {type: Array, default: null},
  },

  emits: ['close'],


  data() {
    // `picks` is the selection: a Set of steps.  `anchor` is the step a Shift
    // range extends from and a paste lands at -- wherever the selection was
    // last touched.  `drag` is the gesture in progress, reactive only because
    // the band is drawn from it.
    //
    // `over` and `ghost` are what a drag SHOWS: the values it would write, and
    // the steps a copy would land on.  A drag previews through the worker,
    // which is audible and invisible, so without these a Ctrl-drag moved
    // nothing anyone could see (Joseph, 2026-09-05).
    return {mode: SEQ_MODES[0].key, picks: new Set, anchor: null, drag: null,
      over: null, ghost: null}
  },


  computed: {
    // The element mediaHolder browses and saves, and what everything here reads
    // and writes: the face element's, or one naming the clip's sequence
    ui()      {return this.bag ? {data: this.bag.slice(1)} : this.el},
    data()    {return elData(this.comp, this.ui)},
    seqPath() {return elDataPath(this.comp, this.ui)},
    seq()     {return elValue(this.comp, this.ui) ?? BLANK_SEQ()},
    steps()   {return clamp(Math.round(this.seq.steps || 1), 1, MAX_STEPS)},


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // Its own component, or the clip's sequence where it is opened on one
    docPath() {return this.bag},
    docDesc() {return 'edit steps'},

    modes() {return SEQ_MODES},
    divs()  {return DIVISIONS},

    // What a drag -- and the dice -- edits, as it is written in an undo entry
    modeLabel() {
      const m = SEQ_MODES.find(m => m.key == this.mode)
      return (m?.label ?? '').toLowerCase()
    },


    // ...and what a value written over the selection puts back
    modeDef() {
      return SEQ_MODES.find(m => m.key == this.mode)?.default ?? 0
    },


    nPicked() {return this.picks.size},


    // What the row draws as picked: the selection, and where a copy in
    // progress would land as well.  Both, as the roll draws both -- the block
    // you are taking and the block you are laying.
    picked() {
      return this.ghost ? new Set([...this.picks, ...this.ghost]) : this.picks
    },


    // ...and what the two tools would act on, which is what they say (see
    // target)
    onWhat() {
      const n = this.nPicked
      return n ? `${n} selected step${n == 1 ? '' : 's'}` : 'every step'
    },


    // The band, in client coords: it is drawn over the window, being a mark the
    // pointer makes and not a thing in the document
    band() {
      const d = this.drag
      if (d?.mode != 'band' || !d.moved) return null

      return {
        left:   `${Math.min(d.x0, d.x1)}px`,
        top:    `${Math.min(d.y0, d.y1)}px`,
        width:  `${Math.abs(d.x1 - d.x0)}px`,
        height: `${Math.abs(d.y1 - d.y0)}px`,
      }
    },


    // Whether this editor owns a list of patterns.  It does when it is editing
    // its own component; it does not when a host opened it on one bag -- a
    // Lanes seq clip IS a sequence, with no bank to switch to and no list to
    // read (see `bag`, and the roll's `banked`, which is the same statement).
    banked()   {return !this.bag},
    pattern()  {return this.data?.pattern ?? 0},
    patterns() {return this.data?.patterns ?? []},
    bankLabel() {
      return `${this.pattern + 1}/${Math.max(1, this.patterns.length)}`
    },

    perBeat() {return 1 / stepBeats(this.seq)},
    perBar()  {return this.perBeat * barBeats(this.$root.timeSig)},

    sweep() {return !!this.data?.sweep},
  },


  watch: {
    // What a drag was showing stays up until the edit it committed comes back
    // from the worker.  Dropped on release instead, the row would redraw from
    // data that has not caught up and the block would blink out and back --
    // which is why a row leaves its own last painted scene up too (see
    // ui/SeqRow.onUp).  An edit that changed nothing never fires this, and
    // never needs to: what it is showing is what is there.
    seq: {deep: true, handler() {
      if (!this.drag) this.over = this.ghost = null
    }},

    // A selection outlives the steps it named -- a pattern shortened under it
    steps(n) {
      if ([...this.picks].some(c => n <= c))
        this.picks = new Set([...this.picks].filter(c => c < n))
    },
  },


  unmounted() {this.release()},


  methods: {
    // A selection names steps of a shape an undo just replaced
    docStep() {this.picks = new Set},


    // --- The arrays -----------------------------------------------------------
    // Every mode's values, detached and filled to the steps.  Filled because a
    // range starting past the end of a short array would otherwise leave holes
    // behind it, and a hole serializes as a null; whatever lies past `steps` is
    // kept, so shrinking a pattern is not destructive.
    bagOf() {
      const bag = {}

      for (const m of SEQ_MODES) {
        const vals = (this.seq[m.key] ?? []).slice()
        for (let s = 0; s < this.steps; s++) vals[s] ??= m.default
        bag[m.key] = vals
      }

      return bag
    },


    // ...and the ops that write one back: every mode, whole.  Whole because
    // the drag that made it auditioned it, and the worker holds that and not
    // what was committed -- so a commit sets what it lands on outright.
    seqOps(bag) {
      return SEQ_MODES.map(m => ['set', [...this.seqPath, m.key], bag[m.key]])
    },


    // What is committed, exactly as it is stored -- not filled: the start a
    // commit undoes to and the state a cancel puts the worker back to.  Filled,
    // an undo left sixteen zeros where there had been nothing.
    startOps(key) {
      return SEQ_MODES.filter(m => !key || m.key == key).map(m => {
        const at = [...this.seqPath, m.key], v = this.seq[m.key]
        return v === undefined ? ['del', at] : ['set', at, v.slice()]
      })
    },


    // The start is what is committed: an audition goes to the worker alone, so
    // until the commit lands the sequence here is the one the gesture began on
    commit(bag, desc) {
      this.hostEdit(this.seqOps(bag), this.startOps(), desc)
    },


    // Whatever a drag auditioned, put back
    restore() {this.hostPreview(this.startOps())},


    // --- The selection --------------------------------------------------------
    // What a tool acts on: the picked steps, or every step where nothing is
    // picked.  A selection is what everything else here works over -- Delete,
    // the copy pair -- so the toolbar reads the same way (Joseph, 2026-09-05).
    target() {return this.nPicked ? this.picks : range(0, this.steps - 1)},


    // Every mode's value at every picked step, kept relative to the first of
    // them -- so a block cut at step 12 pastes wherever it lands
    copySel(cut) {
      if (!this.nPicked) return
      const lo = Math.min(...this.picks)

      clip = {cells: []}

      for (const c of this.picks) {
        const vals = {}
        for (const m of SEQ_MODES)
          vals[m.key] = (this.seq[m.key] ?? [])[c] ?? m.default

        clip.cells.push({dc: c - lo, vals})
      }

      if (cut) this.clear()
      else this.$root.message(`Copied ${clip.cells.length} steps`)
    },


    // Laid at the ANCHOR -- wherever the selection was last touched -- so a
    // block is moved by marking it, cutting, clicking where it should go and
    // pasting.  Cells landing past the end are dropped rather than refused: a
    // paste near the end is asked for far more often than a paste that does
    // nothing.
    pasteSel() {
      if (!clip) return
      const at   = this.anchor ?? 0
      const bag  = this.bagOf()
      const next = new Set

      for (const {dc, vals} of clip.cells) {
        const c = at + dc
        if (this.steps <= c) continue

        for (const m of SEQ_MODES) bag[m.key][c] = vals[m.key]
        next.add(c)
      }

      if (!next.size) return
      this.commit(bag, 'paste steps')
      this.picks = next
    },


    // --- Gestures on the selection --------------------------------------------
    // What the row hands up (see ui/SeqRow.onDown).  The pointer is taken HERE,
    // so the band, the copy and the value drag are all run by what owns them.
    //
    // Shift and Ctrl are each two gestures that are the same press until it
    // travels, so both are settled on release (see onGridUp and
    // docs/Mouse_Input.md).
    onSelect(e, step) {
      if (extend(e)) return this.startBand(e, step)

      this.$el.focus()
      this.grab(e)

      const from = {at: step, base: new Set(this.picks), rect: this.rowRect(),
        moved: false, x0: e.clientX, y0: e.clientY, x1: e.clientX,
        y1: e.clientY, src: this.runOf(step)}

      if (ctrlKey(e)) this.drag = {...from, mode: 'copy', dc: 0}
      else {
        this.drag = {...from, mode: 'value', erase: isRemove(e), val: 0}
        this.valueTo(e)
      }
    },


    // What a gesture on one step CARRIES: the whole selection where that step
    // is in it, else that step alone.  One rule for the copy drag and for a
    // value written over the selection, which is what makes a Ctrl-drag copy
    // exactly what a Delete would clear (cf. curveEdit.runOf).
    runOf(step) {
      return this.picks.has(step) ? new Set(this.picks) : new Set([step])
    },


    startBand(e, at) {
      this.$el.focus()
      this.grab(e)

      this.drag = {mode: 'band', at, base: new Set(this.picks),
        rect: this.rowRect(), moved: false, x0: e.clientX, y0: e.clientY,
        x1: e.clientX, y1: e.clientY}
    },


    grab(e) {
      this.over = this.ghost = null
      this.$refs.grid.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
    },


    // The row's canvas, measured once at the press: it neither moves nor
    // resizes during a drag
    rowRect() {return this.$refs.row.$el.getBoundingClientRect()},


    // Which step a pointer is over
    stepAt(d, e) {
      const r = d.rect
      return clamp(Math.floor((e.clientX - r.left) / (r.width / this.steps)),
        0, this.steps - 1)
    },


    onGridMove(e) {
      const d = this.drag
      if (!d) return

      // A value drag has already written by the time it moves, so there is no
      // click to tell it from and nothing to wait for.  Shift and Ctrl are two
      // gestures each, and travel is what says which.
      if (d.mode == 'value') return this.valueTo(e)

      if (!d.moved) {
        if (Math.abs(e.clientX - d.x0) < MOVED &&
            Math.abs(e.clientY - d.y0) < MOVED) return
        d.moved = true
      }

      d.x1 = e.clientX
      d.y1 = e.clientY

      if (d.mode != 'band') return this.copyTo(e)

      this.picks = new Set([...d.base, ...range(d.at, this.stepAt(d, e))])
    },


    onGridUp() {
      const d = this.drag
      if (!d) return
      this.drag = null
      this.release()

      // Read before it moves: a range is measured from where the selection was
      // last anchored, and the press that measures it is also what re-anchors
      const was   = this.anchor
      this.anchor = d.at

      // No travel: a Shift press is the RANGE from that anchor, which is the
      // one thing a band cannot express, and a Ctrl press is one step in or out
      if (d.mode == 'band') {
        if (!d.moved)
          this.picks = new Set([...d.base, ...range(was ?? d.at, d.at)])
        return
      }

      if (d.mode == 'copy') {
        if (d.moved) return this.commitCopy(d)
        const next = new Set(d.base)
        if (!next.delete(d.at)) next.add(d.at)
        this.picks = next
        return
      }

      this.commit(this.runBag(d.src, d.val), 'set ' + this.modeLabel)
    },


    // Abandoned: the worker still holds whatever the drag auditioned, so put
    // back what is committed (cf. onCancel, which does it for a row's own drag)
    onGridCancel() {
      const d = this.drag
      if (!d) return
      this.drag  = null
      this.over  = null
      this.ghost = null
      this.release()

      if (d.mode == 'band') this.picks = d.base
      else this.restore()
    },


    release() {
      const el = this.$refs.grid
      if (this.dragId != null && el?.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // --- A value over the selection -------------------------------------------
    // Every picked step takes the value the pointer is at.  Sweep does not
    // enter into it: this is a vertical gesture over a block already marked
    // out, so there are no columns to draw across.
    valueTo(e) {
      const d = this.drag
      d.val   = d.erase ? this.modeDef
        : clamp(1 - (e.clientY - d.rect.top) / d.rect.height, 0, 1)

      this.over = this.runBag(d.src, d.val)
      this.hostPreview(this.seqOps(this.over))
    },


    runBag(src, val) {
      const bag = this.bagOf()
      for (const c of src) if (c < this.steps) bag[this.mode][c] = val

      return bag
    },


    // --- The copy drag --------------------------------------------------------
    // The run again, laid where the pointer has taken it: a block moved by some
    // steps and dropped, leaving the original where it is.  The offset is held
    // so the whole block lands; one with no room for all of it goes as far left
    // as it can and loses its tail, which is the rule a paste already follows
    // (see pasteSel).
    copyTo(e) {
      const d  = this.drag
      const c  = [...d.src]
      const lo = -Math.min(...c)
      const hi = this.steps - 1 - Math.max(...c)

      d.dc = Math.max(lo, Math.min(hi, this.stepAt(d, e) - d.at))

      // What it would write and where it would land, which is what the row
      // draws while it is in flight (see the `over` prop in ui/SeqRow.vue)
      const {bag, land} = this.copyBag(d)
      this.over  = bag
      this.ghost = land
      this.hostPreview(this.seqOps(bag))
    },


    // What the copy writes, and where it landed, which is what the selection
    // becomes.  Every MODE together, as the clipboard carries: a block of steps
    // is what sounds AND how hard AND for how long.
    //
    // The sources are read from what is COMMITTED, so a block dropped over
    // itself copies what was there rather than what it has just written.
    copyBag(d) {
      const bag  = this.bagOf()
      const land = new Set

      for (const c of d.src) {
        const at = c + d.dc
        if (at < 0 || this.steps <= at) continue

        for (const m of SEQ_MODES)
          bag[m.key][at] = (this.seq[m.key] ?? [])[c] ?? m.default

        land.add(at)
      }

      return {bag, land}
    },


    commitCopy(d) {
      const {bag, land} = this.copyBag(d)
      this.commit(bag, 'copy steps')

      // The selection follows the copy, as the roll's does: what was just laid
      // down is what is being worked on now
      this.picks  = land
      this.anchor = d.at + d.dc
    },


    // The selection's keys, while the editor has the keyboard
    onKey(e) {
      if (typing(e.target)) return

      if (e.key == 'Escape' && (this.drag || this.nPicked)) {
        e.preventDefault()
        e.stopPropagation()
        if (this.drag) return this.onGridCancel()
        this.picks = new Set
        return
      }

      if ((e.key == 'Delete' || e.key == 'Backspace') && this.nPicked) {
        e.preventDefault()
        e.stopPropagation()
        return this.clear()
      }

      if (!ctrlKey(e)) return
      const k = e.key.toLowerCase()

      if (k == 'c' && this.nPicked) {
        e.preventDefault(); e.stopPropagation()
        return this.copySel(false)
      }
      if (k == 'x' && this.nPicked) {
        e.preventDefault(); e.stopPropagation()
        return this.copySel(true)
      }
      if (k == 'v' && clip) {
        e.preventDefault(); e.stopPropagation()
        return this.pasteSel()
      }

      // Whatever the selection has no use for -- Ctrl-Z and Ctrl-Y, which step
      // this sequence's own session (see ui/editorKeys.js)
      this.onKeys(e)
    },


    // A row's own drag: the one mode it painted, committed whole over the start
    onCommit(vals) {
      const at = [...this.seqPath, this.mode]
      this.hostEdit([['set', at, vals]], this.startOps(this.mode),
        'set ' + this.modeLabel)
    },


    // Live audio while dragging: worker only, no undo entry
    onPreview(vals) {
      this.hostPreview([['set', [...this.seqPath, this.mode], vals]])
    },


    // The worker still holds the abandoned drag; put back what is committed
    onCancel() {this.restore()},


    // One field of the sequence, undoably
    setField(key, val, desc) {
      this.hostEditAt([...this.seqPath, key], val, this.seq[key], desc)
    },


    setSteps(val) {
      const steps = clamp(Math.round(+val || 1), 1, MAX_STEPS)
      if (steps != this.steps) this.setField('steps', steps, 'set steps')
    },


    // Twice as long, the pattern copied into the new half
    double() {
      const steps = this.steps * 2
      if (MAX_STEPS < steps) return
      const bag   = this.bagOf()
      const at    = [...this.seqPath, 'steps']

      for (const m of SEQ_MODES) {
        const vals = bag[m.key].slice(0, this.steps)
        bag[m.key] = [...vals, ...vals]
      }

      this.hostEdit([['set', at, steps], ...this.seqOps(bag)],
        [['set', at, this.seq.steps], ...this.startOps()],
        'double steps')
    },


    // Every value back to its default over whatever is targeted -- the picked
    // steps, or all of them (see target).  Also what Delete and a cut do, which
    // is the same edit with a selection always in force.
    clear() {
      const bag = this.bagOf()
      for (const m of SEQ_MODES)
        for (const c of this.target()) bag[m.key][c] = m.default

      this.commit(bag, this.nPicked ? 'clear steps' : 'clear pattern')
    },


    // ...and the same target rolled again, for whatever a drag would edit --
    // the velocities, or the lengths.  Two decimals: a step is dragged over a
    // row a few dozen pixels tall, so the digits past that are noise in a file.
    randomize() {
      const bag = this.bagOf()
      for (const c of this.target())
        bag[this.mode][c] = Math.round(Math.random() * 100) / 100

      this.commit(bag, 'randomize ' + this.modeLabel)
    },


    // ...as against a PREF: whether a drag sweeps says how the steps are worked
    // on and nothing about what they play, so it persists with no undo entry
    // (see ui/editHost.js and PianoRollEditor.setPref)
    setPref(key, val) {
      this.hostSetAt(['data', key], val, this.data?.[key], 'set ' + key)
    },


    // --- Banks ---------------------------------------------------------------
    // A Beat Seq's patterns, named as the Piano Roll's are
    setBank(i) {
      i = clamp(i, 0, this.patterns.length - 1)
      if (i == this.pattern) return
      this.hostEdit([['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], this.pattern]], 'switch bank')
    },


    // A new one on the same grid as the one on show, blank or a copy of it
    addBank(dup) {
      const i   = this.patterns.length
      const seq = dup ? JSON.parse(JSON.stringify(this.seq))
        : {...BLANK_SEQ(), steps: this.steps, div: this.seq.div}

      this.hostEdit(
        [['ins', ['data', 'patterns', i], seq],
          ['set', ['data', 'pattern'], i]],
        [['set', ['data', 'pattern'], this.pattern],
          ['del', ['data', 'patterns', i]]],
        dup ? 'duplicate bank' : 'add bank')
    },


    delBank() {
      if (this.patterns.length < 2) return
      const i       = this.pattern
      const removed = JSON.parse(JSON.stringify(this.patterns[i]))
      const active  = Math.min(i, this.patterns.length - 2)

      this.hostEdit(
        [['del', ['data', 'patterns', i]], ['set', ['data', 'pattern'], active]],
        [['ins', ['data', 'patterns', i], removed],
          ['set', ['data', 'pattern'], i]],
        'delete bank')
    },


    // Sweep: whether a drag writes across the columns it crosses or stays on
    // the one it began on.  A visible mode rather than the Shift it used to
    // be, which frees Shift to mean selection as it does everywhere else
    // (Joseph, 2026-09-02).  Persisted with the other editor settings.
    toggleSweep() {this.setPref('sweep', !this.sweep)},
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the sequence's own session while the editor is
//- being worked in (see ui/editorKeys.js).  `onKey` runs first for the
//- selection's own keys and lets everything else through to it.
.beat-editor(tabindex="-1", @keydown="onKey", @pointerdown="takeFocus")
  //- Open and Save, then Undo and Redo, then this editor -- the run every panel
  //- toolbar opens with (see ui/PanelFile.vue)
  .bs-bar.panel-bar(v-help)
    //- Back to whatever opened this, where something did.  A seq editor opened
    //- on a Lanes clip has a stack behind it and no other way out of it.
    button(v-if="bag", @click="$emit('close')", title="Back to the lanes")
      .fa.fa-chevron-left

    PanelFile(openTitle="Open a sequence", saveTitle="Save to the library",
      @open="browsing = 'open'", @save="saveToLibrary")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    .pb-rule
    select(v-help="'part.div'", :value="seq.div",
      title="Step size, in note values",
      @change="setField('div', $event.target.value, 'set step size')")
      option(v-for="d in divs", :value="d") {{d}}
    select(v-if="1 < modes.length", v-help="'part.mode'", :value="mode",
      title="What a drag edits", @change="mode = $event.target.value")
      option(v-for="m in modes", :value="m.key") {{m.label}}
    .bs-sep

    //- Only where there IS a list of patterns: opened on one bag the sequence
    //- is the whole of what there is (see `banked`)
    template(v-if="banked")
      span.bs-group(v-help="'part.banks'") Bank:
      button(v-help="'part.banks'", @click="setBank(pattern - 1)",
        title="Previous bank") ‹
      span.bs-bank(v-help="'part.banks'") {{bankLabel}}
      button(v-help="'part.banks'", @click="setBank(pattern + 1)",
        title="Next bank") ›
      button(v-help="'part.banks'", @click="addBank(false)", title="Add bank") +
      button(v-help="'part.banks'", @click="addBank(true)",
        title="Duplicate bank") ⧉
      button(v-help="'part.banks'", @click="delBank", title="Delete bank") ✕
      .bs-sep

    label.bs-num(v-help="'part.steps'", title="How many steps it is")
      | steps
      //- Input, not a bare field: a bound `value` is re-patched over what is
      //- being typed on every re-render, and the row re-renders every frame
      Input(type="number", min="1", :max="1024", :modelValue="steps",
        @change="setSteps")
    button(v-help="'tool.double'", @click="double",
      title="Double the steps, pattern and all") ×2
    .bs-sep

    button(v-help="'tool.clear'", @click="clear", :title="`Clear ${onWhat}`")
      EraserIcon(:size="14")
    button(v-help="'tool.random'", @click="randomize",
      :title="`Random ${modeLabel} for ${onWhat}`")
      DicesIcon(:size="14")
    button(v-help="'tool.sweep'", @click="toggleSweep", :class="{on: sweep}",
      title="Draw across the steps a drag crosses, ramping any it skips")
      BrushCleaningIcon(:size="14")

  //- The pointer for a gesture on the selection is taken HERE, so the moves
  //- keep arriving wherever the drag goes (see onSelect)
  .bs-grid(v-help="'part.grid'", ref="grid", @pointermove="onGridMove",
    @pointerup="onGridUp", @pointercancel="onGridCancel",
    @lostpointercapture="onGridCancel")
    SeqRow(ref="row", :seq="seq", :mode="mode", :sweep="sweep",
      :picked="picked", :over="over", :head="head", :perBeat="perBeat",
      :perBar="perBar", :edit="true", @select="onSelect",
      @preview="onPreview", @commit="onCommit", @cancel="onCancel")

  //- The band, over the window rather than in the grid: it is a mark the
  //- pointer makes, not a thing in the document
  .bs-band(v-if="band", :style="band")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
// A tab of the bottom panel: the toolbar and the steps
.beat-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  outline none                    // focused for the keys, not to be drawn round

  // Its own layout; the buttons on it are the bar's (see `.panel-bar`).  It
  // SCROLLS rather than wraps -- a second row of toolbar would come out of the
  // steps.
  .bs-bar
    gap 4px
    padding 4px 8px
    border-bottom 1px solid #333
    overflow-x auto
    font-size 12px
    color #ccc

    > *
      flex-shrink 0

    select, input
      font-size 12px
      color #ccc
      background #2e2e2e
      border 1px solid #444
      border-radius 3px

    select
      padding 2px 4px

    .bs-num
      display flex
      align-items center
      gap 4px
      color #aaa

      input
        width 4.5em
        padding 2px 4px
        text-align left           // Input.vue's own rule right-aligns it

    .bs-bank
      min-width 34px
      text-align center

    // What the run of buttons after it is about, in the same voice as the
    // `steps` field's own label
    .bs-group
      color #aaa
      margin-left 2px

    .bs-sep
      width 1px
      height 14px
      margin 0 4px
      background #444

  .bs-grid
    flex 1
    min-height 0
    display flex
    background #000

// Fixed, not in the grid: the band is the pointer's own mark.  It takes no
// events -- what it is over is what the gesture is about.
//
// The piano roll's marquee, to the value (see its `drawOverlays`, and SEL_FILL
// in ui/SeqRow.vue for the steps it picks out)
.bs-band
  position fixed
  z-index 20
  pointer-events none
  border 1px solid rgba(255, 255, 255, 0.5)
  background rgba(74, 158, 255, 0.15)
</style>
