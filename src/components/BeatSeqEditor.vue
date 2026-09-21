<script>
import SeqRow       from '../ui/SeqRow.vue'
import Input        from './Input.vue'
import PanelFile    from '../ui/PanelFile.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import elemLeaf     from '../ui/elemLeaf.js'
import seqMedia     from '../ui/seqMedia.js'
import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'
import {barBeats}   from '../engine/transport.js'
import {wheelAct, wheelPx, ctrlKey, extend, isPrimary, isRemove}
  from '../ui/pointer.js'
import {typing}     from '../ui/keys.js'
import editorKeys   from '../ui/editorKeys.js'
import docEditor, {docKeyOf} from '../ui/docEditor.js'
import {elData, elDataPath} from './uiElement.js'
import {kindOf}     from '../engine/clipKinds.js'
import {regionOf, regionTo} from '../engine/clips.js'
import {BLANK_SEQ, SEQ_MODES, bankOf, laneCount, seqOf}
  from '../engine/seqData.js'
import {copyPicks, pickCount, pickBox, pickToggle, pickRun, pickBounds,
  pickTrim} from '../ui/seqPick.js'

const MAXSTEPS = 1024
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// How far a pointer goes before a press is a drag.  Ctrl clicks and Ctrl drags
// are the same press until it has travelled, and so are Shift's range and
// Shift's band (see docs/Mouse_Input.md).
const MOVED = 3

// Lane height, in px.  Kept in config.data like the Automation editor's own
// prefs, so it survives closing and reload.
const LANE_H = 44
const MIN_H  = 18
const MAX_H  = 200
const STEP   = 1.25

const clampH = h => Math.max(MIN_H, Math.min(MAX_H, Math.round(h)))

// A copied block of steps, shared across every Beat Seq: the picked cells kept
// relative to the corner of the selection, with every mode's value at each --
// {lanes, steps, cells: [{dl, dc, vals}]}.  Every mode, so a block carries what
// sounds AND how hard AND for how long.
let clip = null


// Every lane of a Beat Seq in one view, on one grid.  That is the whole point
// of it: lanes are only worth anything against each other, so they share the
// step size, the play mode, the bar lines and the play head -- and a lane
// shorter than the longest simply runs out, leaving the rest of its row empty
// (see ui/SeqRow.vue).
//
// A lane row is a SeqRow, which is the same view the face draws with; nothing
// here knows how a step grid is drawn or dragged.  What is here is where the
// values live -- one bank of one lane of config.data -- and the toolbar, which
// is the only place a lane is added or deleted (see components/stripEdit.js for
// what that moves).
//
// It also owns the SELECTION, and every gesture that spans lanes with it (see
// ui/seqPick.js).  A row hands those up rather than running them, because a row
// that took the pointer would only ever see its own row: the band would be
// clipped where it started and a copy could not leave the lane it was grabbed
// in.  It is the same division the lane view made by putting its lanes on one
// canvas -- what spans the stack belongs to the stack.
export default {
  name: 'BeatSeqEditor',
  components: {SeqRow, Input, PanelFile, PanelSteps},
  // `docEditor` LAST: it owns the edit surface `seqMedia`'s media holder also
  // brings in
  mixins:     [seqMedia, elemLeaf, editorKeys, docEditor],
  // An entry here is a whole lane's steps, so the stack is capped as the frame
  // editor's is rather than as the roll's
  histMax:    100,

  // A view inside writes through this rather than around it (see ui/editHost.js)
  provide() {return {editHost: this}},


  props: {
    compID: {type: String},
    port:   {type: String},   // the element's name on its component
    comp:   {type: Object},
    el:     {type: Object, default: {}},   // the face element that opened this
    lane:   {type: Number, default: 0},    // which one was clicked
    heads:  {default: null},               // where every lane is playing
    // A bag this editor is opened ON, rather than the component's own: the path
    // into `config.data` where the pattern lives.  A Lanes clip is one, which
    // is how the same editor edits a Beat Seq's own lane and a seq CLIP on a
    // lane without knowing the difference (see docs/Lanes.md, ui/clipPaint.js,
    // and components/ClipEditor.vue, which is the worked example of this).
    //
    // Absent, it edits its own component, which is what it has always done.
    bag:    {type: Array, default: null},

    // ...and where the CLIP itself lives, where a clip is what was opened.  A
    // seq clip keeps its pattern under `seq`, so `bag` names the pattern and
    // this names the clip around it -- which is what holds the play region (see
    // ui/panels/Lanes.vue, engine/clips.regionOf).
    clipAt: {type: Array, default: null},
  },

  emits: ['close'],


  data() {
    // `picks` is the selection: Map<lane, Set<step>> (see ui/seqPick.js).
    // `anchor` is the cell a Shift range extends from and a paste lands at --
    // wherever the selection was last touched.  `drag` is the gesture in
    // progress, reactive only because the band is drawn from it.
    //
    // `over` and `ghost` are what a drag SHOWS: the values it would write, per
    // lane, and the cells a copy would land on.  A drag previews through the
    // worker, which is audible and invisible, so without these a Ctrl-drag
    // moved nothing anyone could see (Joseph, 2026-09-05).
    return {sel: this.lane, mode: SEQ_MODES[0].key, zoomH: null,
      picks: new Map, anchor: null, drag: null, over: null, ghost: null}
  },


  computed: {
    // The bag mediaHolder browses and saves: the selected lane's, addressed
    // exactly as its face element addresses it (see uiElement.elPath)
    ui()    {return {...this.el, index: this.sel}},
    data()  {return elData(this.comp, this.el)},


    // --- the stack's own session (see ui/docEditor.js) ------------------------
    // Every bank of every lane, which bank is on show and the names beside the
    // lanes: switching bank mid-session is part of what the session did.
    docBag()   {return this.data},
    docStamp() {
      return docKeyOf(this.bag ? this.seq(0) : this.data?.banks)
    },
    docDesc()  {return 'edit steps'},
    lanes() {return this.bag ? 1 : laneCount(this.data)},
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


    nPicked() {return pickCount(this.picks)},


    // What the rows draw as picked: the selection, and where a copy in progress
    // would land as well.  Both, as the roll draws both -- the block you are
    // taking and the block you are laying.
    shown() {
      if (!this.ghost) return this.picks

      const out = copyPicks(this.picks)

      for (const [li, set] of this.ghost) {
        const got = out.get(li) ?? new Set
        for (const c of set) got.add(c)
        out.set(li, got)
      }

      return out
    },


    // ...and what the two lane tools would act on, which is what they say (see
    // target)
    onWhat() {
      const n = this.nPicked
      return n ? `${n} selected step${n == 1 ? '' : 's'}`
        : `lane ${this.sel + 1}`
    },


    // The band, in client coords: it is drawn over the window rather than
    // inside the scrolling stack, being a mark the pointer makes and not a
    // thing in the document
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

    bank()  {return this.data?.bank ?? 0},
    banks() {return this.data?.banks ?? []},

    // Whether this editor owns a list of BANKS.  It does when it is editing its
    // own component; it does not when a host opened it on one bag -- a Lanes
    // seq clip IS a pattern, with no bank to switch to and no list to read
    // (see `bag`, and the roll's `banked`, which is the same statement).
    banked() {return !this.bag},


    // --- the clip's play region ------------------------------------------------
    // The window of the pattern that PLAYS, in STEPS -- which is what this
    // editor lays out in, so it is what the region is shown and set in.  The
    // conversion to the two fields a clip holds is the same one a curve's
    // markers and a wave editor's selection go through (see clips.regionOf and
    // clipKinds.SeqClip.units, which is the only thing that differs).
    clipNow() {
      if (!this.clipAt) return null

      let v = this.comp
      for (const k of this.clipAt) v = v?.[k]

      return v ?? null
    },

    clipSteps() {return kindOf(this.clipNow ?? {}).units(this.clipNow)},

    loopRange() {
      return this.clipNow ? regionOf(this.clipNow, this.clipSteps) : null
    },

    // 1-based and inclusive, which is how the steps are counted everywhere else
    // on this bar
    loopFrom() {return Math.round((this.loopRange?.from ?? 0) + 1)},
    loopTo()   {return Math.round(this.loopRange?.to ?? this.clipSteps)},
    seqs()  {return bankOf(this.data).seqs},


    // The longest lane: what every row is drawn over, so a step lands in the
    // same place on all of them
    span() {
      return Math.max(1, ...Array.from({length: this.lanes},
        (_, i) => this.steps(i)))
    },


    perBeat() {return 1 / Math.max(1e-6, beatsFor(this.data?.div) ?? 0.25)},
    perBar()  {return this.perBeat * barBeats(this.$root.timeSig)},

    sweep() {return !!this.data?.sweep},
    laneH() {return this.zoomH ?? clampH(this.data?.laneH ?? LANE_H)},
    canShrink() {return MIN_H < this.laneH},
    canGrow()   {return this.laneH < MAX_H},

    bankLabel() {return `${this.bank + 1}/${Math.max(1, this.banks.length)}`},
    playChoices() {return this.leaf.inputs?.play?.choices ?? []},
    play() {return this.leaf.inputs?.play?.value ?? this.playChoices[0]},


    // Bar numbers over the grid, while there is room to read them
    bars() {
      const per = this.perBar
      const out = []

      if (this.span / per < 2 || per < 1) return out
      for (let b = 0; b * per < this.span; b++)
        out.push({n: b + 1, left: `${b * per / this.span * 100}%`})

      return out
    },
  },


  watch: {
    lane(i) {this.sel = i},

    // What a drag was showing stays up until the edit it committed comes back
    // from the worker.  Dropped on release instead, the rows would redraw from
    // data that has not caught up and the block would blink out and back --
    // which is why a row leaves its own last painted scene up too (see
    // ui/SeqRow.onUp).  An edit that changed nothing never fires this, and
    // never needs to: what it is showing is what is there.
    docStamp() {if (!this.drag) this.over = this.ghost = null},

    lanes(n) {
      if (n <= this.sel) this.sel = n - 1
      // A selection outlives the lanes it named -- one deleted under it, or a
      // stack an undo shrank
      this.picks = pickTrim(this.picks, n, i => this.steps(i))

      // The lane an add asked for has arrived; give it the length it was to
      // have (see addLane)
      const add = this.adding
      this.adding = null
      if (add && add.lane < n) this.setSteps(add.lane, add.steps)
    },
  },


  // Not reactive: the lane an add is waiting on, {lane, steps} (see addLane)
  created() {this.adding = null},


  unmounted() {
    clearTimeout(this._zoomT)
    this.release()
  },


  methods: {
    // What one session undoes back TO, and what leaving lays down to say so
    docOpen() {
      const d   = this.data
      const raw = v => JSON.parse(JSON.stringify(v ?? null))

      // Opened on one bag there is no bank list and no names beside lanes:
      // the session is that pattern, and undoing back to it is one `set`.
      if (!this.banked) return {one: raw(this.seq(0))}

      return raw({banks: d?.banks ?? null, bank: d?.bank ?? 0,
        labels: d?.labels ?? null})
    },


    docExit(was) {
      const d   = this.data
      const raw = v => JSON.parse(JSON.stringify(v ?? null))

      if (!this.banked) return {
        patch:   [['set', this.lanePath(0), raw(this.seq(0))]],
        inverse: [['set', this.lanePath(0), was.one]],
      }

      const now = raw({banks: d?.banks ?? null, bank: d?.bank ?? 0,
        labels: d?.labels ?? null})

      return {
        patch: [['set', ['data', 'banks'], now.banks],
          ['set', ['data', 'bank'], now.bank],
          ['set', ['data', 'labels'], now.labels]],
        inverse: [['set', ['data', 'banks'], was.banks],
          ['set', ['data', 'bank'], was.bank],
          ['set', ['data', 'labels'], was.labels]],
      }
    },


    // A selection names cells of a shape an undo just replaced
    docStep() {this.picks = new Map},


    // ONE lane when this is opened on a bag: a clip holds a pattern, not a
    // stack of them, so there is nothing to index
    seq(i) {
      if (!this.bag) return seqOf(this.data, i)

      // Walked from the component, since `at` is a whole path into config.data
      let v = this.comp
      for (const k of this.bag) v = v?.[k]

      return v ?? BLANK_SEQ()
    },
    steps(i) {return clamp(Math.round(this.seq(i).steps || 1), 1, MAXSTEPS)},
    label(i) {return this.data?.labels?.[i] ?? ''},


    // Where lane i is playing, in its own steps.  A method rather than a
    // computed list: the value is what the row is given, so a lane whose head
    // has not moved is handed the same number and is left alone.
    head(i) {
      const at = this.heads?.[i]
      return at == undefined ? -1 : at * this.steps(i)
    },


    // Where one lane's pattern lives: the face element for that lane already
    // says it -- ['banks', '@bank', 'seqs'] and the index -- so this asks it
    // rather than repeating the path (see uiElement.elDataPath)
    lanePath(i, key) {
      if (this.bag) return [...this.bag, ...(key ? [key] : [])]

      return [...elDataPath(this.comp, {...this.el, index: i}),
        ...(key ? [key] : [])]
    },


    // A lane's bag may not be there at all -- a bank holds what has been
    // written to it -- and a patch op cannot create one on the way past (see
    // engine/Patch.js), so laying down whatever is missing comes first.  Every
    // level of the lane's own path, outermost first: a level an index reads
    // from is an array, one a name reads from an object.  Read from the config
    // rather than through bankOf, which answers with a blank for exactly the
    // lane this has to create.
    //
    // Answers the ops that take it away again, innermost first, which the
    // caller appends AFTER its own: a level is given up only once nothing below
    // it is being written any more, since a patch op cannot reach through one
    // that is gone.
    layDown(i, patch) {
      const at   = this.lanePath(i)
      const get  = n => at.slice(0, n).reduce((o, k) => o?.[k], this.comp)
      const undo = []

      for (let n = 1; n <= at.length; n++) {
        if (get(n) != undefined) continue
        patch.push(['set', at.slice(0, n),
          n == at.length ? BLANK_SEQ() : typeof at[n] == 'number' ? [] : {}])
        undo.unshift(['set', at.slice(0, n), undefined])
      }

      return undo
    },


    // A value array is written whole: values past `steps` are preserved (so
    // shrinking a pattern is not destructive) and holes filled
    setVals(i, key, vals, desc) {
      const patch = [], inverse = []
      const undo  = this.layDown(i, patch)
      patch.push(['set', this.lanePath(i, key), vals])
      inverse.push(['set', this.lanePath(i, key), this.seq(i)[key] ?? []])
      this.hostEdit(patch, [...inverse, ...undo], desc)
    },


    // A press anywhere in a lane selects it and claims the keyboard, so the
    // selection's Ctrl-C/X/V and Delete arrive (cf. SeqRow.onDown, which takes
    // focus for its own Escape).  It does NOT drop the selection: every pixel
    // of a lane is a step, so there is no empty space to click on to let one
    // go, and a plain drag that silently cleared it would take the block you
    // spent a gesture marking out.  Escape is what drops it.
    onLaneDown(i) {
      this.sel = i
      this.$el.focus()
    },


    // --- A lane's arrays ------------------------------------------------------
    // One lane's values, detached and filled to its own steps.  Filled because
    // a range starting past the end of a short array would otherwise leave
    // holes behind it, and a hole serializes as a null; whatever lies past
    // `steps` is kept, so shrinking a pattern is not destructive.
    bagOf(i) {
      const bag = {}

      for (const m of SEQ_MODES) {
        const vals = (this.seq(i)[m.key] ?? []).slice()
        for (let s = 0; s < this.steps(i); s++) vals[s] ??= m.default
        bag[m.key] = vals
      }

      return bag
    },


    // ...and the ops that write a map of them back: every mode of every lane in
    // it, with whatever each lane needed laying down first (see layDown).  One
    // shape for everything that writes more than one lane -- clear, randomize,
    // the copy drag, paste -- which is what keeps them agreeing about holes,
    // about undo and about lanes that do not exist yet.
    bagPatch(bags) {
      const patch = [], inverse = [], undos = []

      for (const [i, bag] of bags) {
        undos.push(...this.layDown(i, patch))

        for (const m of SEQ_MODES) {
          patch.push(['set', this.lanePath(i, m.key), bag[m.key]])
          inverse.push(['set', this.lanePath(i, m.key),
            this.seq(i)[m.key] ?? []])
        }
      }

      return {patch, inverse: [...inverse, ...undos]}
    },


    bagEdit(bags, desc) {
      const {patch, inverse} = this.bagPatch(bags)
      this.hostEdit(patch, inverse, desc)
    },


    // --- The selection --------------------------------------------------------
    // What a tool acts on: the picked cells, or every step of the selected lane
    // where nothing is picked.  A selection is what everything else here works
    // over -- Delete, the copy pair -- so the toolbar reads the same way
    // (Joseph, 2026-09-05).
    target() {
      if (this.nPicked) return this.picks

      const i = clamp(this.sel, 0, this.lanes - 1)
      return new Map([[i,
        new Set(Array.from({length: this.steps(i)}, (_, s) => s))]])
    },


    // Every mode's value at every picked cell, kept relative to the corner of
    // the selection -- so a block cut from two lanes at step 12 pastes as two
    // lanes wherever it lands
    copySel(cut) {
      const box = pickBounds(this.picks)
      if (!box) return

      clip = {lanes: box.lanes, steps: box.steps, cells: []}

      for (const [li, set] of this.picks)
        for (const c of set) {
          const vals = {}
          for (const m of SEQ_MODES)
            vals[m.key] = (this.seq(li)[m.key] ?? [])[c] ?? m.default

          clip.cells.push({dl: li - box.lane, dc: c - box.step, vals})
        }

      if (cut) this.clear()
      else this.$root.message(`Copied ${clip.cells.length} steps`)
    },


    // Laid at the ANCHOR -- wherever the selection was last touched -- so a
    // block is moved by marking it, cutting, clicking where it should go and
    // pasting.  Cells landing off the stack or past a lane's own end are
    // dropped rather than refused: a paste near the end is asked for far more
    // often than a paste that does nothing.
    pasteSel() {
      if (!clip) return
      const at   = this.anchor ?? {lane: this.sel, step: 0}
      const bags = new Map
      const next = new Map

      for (const {dl, dc, vals} of clip.cells) {
        const li = at.lane + dl
        const c  = at.step + dc
        if (this.lanes <= li || this.steps(li) <= c) continue

        if (!bags.has(li)) bags.set(li, this.bagOf(li))
        const bag = bags.get(li)
        for (const m of SEQ_MODES) bag[m.key][c] = vals[m.key]

        const set = next.get(li) ?? new Set
        set.add(c)
        next.set(li, set)
      }

      if (!bags.size) return
      this.bagEdit(bags, 'paste steps')
      this.picks = next
    },


    // --- Gestures that span lanes ---------------------------------------------
    // What a row hands up (see ui/SeqRow.onDown).  The pointer is taken HERE,
    // on the stack, so a band or a copy carries on across the rows it is
    // dragged over; a row that captured it would only ever see its own.
    //
    // Shift and Ctrl are each two gestures that are the same press until it
    // travels, so both are settled on release (see onGridUp and
    // docs/Mouse_Input.md).
    onSelect(lane, e, step) {
      if (extend(e)) return this.startBand(e, {lane, step})

      const rows = this.rowRects()
      if (!rows.length) return

      this.sel = lane
      this.$el.focus()
      this.grab(e)

      const at   = {lane, step}
      const base = copyPicks(this.picks)
      const from = {at, base, rows, moved: false, x0: e.clientX, y0: e.clientY,
        x1: e.clientX, y1: e.clientY}

      if (ctrlKey(e))
        this.drag = {...from, mode: 'copy', dl: 0, dc: 0,
          src: pickRun(this.picks, lane, step)}

      else {
        // A press on a picked step writes the whole selection, so it needs the
        // row it landed in: the value is read there and stays there, and a drag
        // that wanders into the row below goes on meaning what it started
        // meaning (cf. the roll's move drag, which keeps its lane).  The
        // CANVAS's box and not the row's, which carries a border the value axis
        // does not.
        this.drag = {...from, mode: 'value', erase: isRemove(e), val: 0,
          rect: e.target.getBoundingClientRect(),
          src: pickRun(this.picks, lane, step)}
        this.valueTo(e)
      }
    },


    // A press anywhere in the pane that is not a step: the label column, the
    // ruler, the black under the last lane.  Shift starts a band there, so a
    // selection can be begun without having to find a step to begin it on, and
    // a plain press lets the selection go -- the click-on-empty-space every
    // other surface has, which a stack of lanes had nowhere to put (Joseph,
    // 2026-09-05).
    //
    // Only what a row did not take: a row stops the press it handles, and hands
    // up the ones it does not (see ui/SeqRow.onDown).  A name field keeps its
    // own press, or renaming a lane would drop the selection on the way in.
    onGridDown(e) {
      if (!isPrimary(e) || typing(e.target)) return
      if (extend(e)) return this.startBand(e)
      if (this.nPicked) this.picks = new Map
    },


    // `at` where the press landed on a step and the row knows exactly which;
    // worked out from the geometry where it did not
    startBand(e, at) {
      const rows = this.rowRects()
      if (!rows.length) return

      this.$el.focus()
      this.grab(e)

      const d = {mode: 'band', rows, base: copyPicks(this.picks), moved: false,
        x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY}

      d.at      = at ?? this.cellAt(d, e)
      this.drag = d
    },


    grab(e) {
      this.over = this.ghost = null
      this.$refs.grid.setPointerCapture(e.pointerId)
      this.dragId = e.pointerId
    },


    // Where every lane row is, measured once at the press: they neither move
    // nor resize during a drag, and reading them per move is a forced layout on
    // every one of them (cf. LanesEditor.onBar)
    rowRects() {
      return [...(this.$refs.grid?.querySelectorAll('.bs-lane') ?? [])]
        .map(el => el.getBoundingClientRect())
    },


    // Which cell a pointer is over.  The column is the SPAN's, not the lane's:
    // a band dragged past the end of a short lane still reaches the steps the
    // long ones have out there, and pickBox drops what does not exist.
    cellAt(d, e) {
      const r = d.rows[0]
      let at  = d.rows.findIndex(b => e.clientY < b.bottom)
      if (at < 0) at = d.rows.length - 1

      return {lane: at, step: clamp(
        Math.floor((e.clientX - r.left) / (r.width / this.span)),
        0, this.span - 1)}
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

      this.picks = pickBox(d.base, d.at, this.cellAt(d, e), i => this.steps(i))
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
      // one thing a band cannot express, and a Ctrl press is one cell in or out
      if (d.mode == 'band') {
        if (!d.moved)
          this.picks = pickBox(d.base, was ?? d.at, d.at, i => this.steps(i))
        return
      }

      if (d.mode == 'copy') {
        if (d.moved) return this.commitCopy(d)
        this.picks = pickToggle(d.base, d.at.lane, d.at.step)
        return
      }

      this.bagEdit(this.runBags(d, d.val), 'set ' + this.modeLabel)
    },


    // Abandoned: the worker still holds whatever the drag previewed, so put
    // back what is committed (cf. onCancel, which does it for a row's own drag)
    onGridCancel() {
      const d = this.drag
      if (!d) return
      this.drag  = null
      this.over  = null
      this.ghost = null
      this.release()

      if (d.mode == 'band') {
        this.picks = d.base
        return
      }

      const bags = new Map
      for (const li of this.touched(d)) bags.set(li, this.bagOf(li))
      this.hostPreview(this.bagPatch(bags).patch)
    },


    // The lanes a drag has been writing to: its own, or the copy's targets
    touched(d) {
      return [...d.src.keys()].map(li => li + (d.mode == 'copy' ? d.dl : 0))
    },


    release() {
      const el = this.$refs.grid
      if (this.dragId != null && el?.hasPointerCapture?.(this.dragId))
        el.releasePointerCapture(this.dragId)
      this.dragId = null
    },


    // --- A value over the selection -------------------------------------------
    // Every picked step in every lane takes the value the pointer is at.  Sweep
    // does not enter into it: this is a vertical gesture over a block already
    // marked out, so there are no columns to draw across.
    valueTo(e) {
      const d = this.drag
      d.val   = d.erase ? this.modeDef
        : clamp(1 - (e.clientY - d.rect.top) / d.rect.height, 0, 1)

      this.over = this.runBags(d, d.val)
      this.hostPreview(this.bagPatch(this.over).patch)
    },


    runBags(d, val) {
      const bags = new Map

      for (const [li, set] of d.src) {
        const bag = this.bagOf(li)
        for (const c of set) if (c < this.steps(li)) bag[this.mode][c] = val
        bags.set(li, bag)
      }

      return bags
    },


    // --- The copy drag --------------------------------------------------------
    // The run again, laid where the pointer has taken it: a block moved by
    // (lanes, steps) and dropped, leaving the original where it is.
    //
    // The lane offset is settled first, since which lane a cell lands in is
    // what decides how many steps there are to land in -- and it is held so
    // that every source lane has a lane to land on.  The step offset is held to
    // what the SHORTEST target can take; a block dragged onto a lane too short
    // for all of it loses the cells that fall off the end, which is the rule a
    // paste already follows (see pasteSel).
    copyTo(e) {
      const d  = this.drag
      const at = this.cellAt(d, e)
      let lo   = -Infinity, hi = Infinity

      for (const li of d.src.keys()) {
        lo = Math.max(lo, -li)
        hi = Math.min(hi, this.lanes - 1 - li)
      }

      d.dl = clamp(at.lane - d.at.lane, lo, hi)
      lo   = -Infinity
      hi   = Infinity

      for (const [li, set] of d.src)
        for (const c of set) {
          lo = Math.max(lo, -c)
          hi = Math.min(hi, this.steps(li + d.dl) - 1 - c)
        }

      // A range whose ends cross is a target with no room for the whole block:
      // the floor wins, so it goes as far left as it can and the tail is what
      // is dropped
      d.dc = clamp(at.step - d.at.step, lo, hi)

      // What it would write and where it would land, which is what the rows
      // draw while it is in flight (see the `over` prop in ui/SeqRow.vue)
      const {bags, land} = this.copyBags(d)
      this.over  = bags
      this.ghost = land
      this.hostPreview(this.bagPatch(bags).patch)
    },


    // What the copy writes: every destination lane's arrays, whole, with the
    // source cells laid at the offset -- and where each of them landed, which
    // is what the selection becomes.  Every MODE together, as the clipboard
    // carries: a block of steps is what sounds AND how hard AND for how long,
    // and one that took only the value being edited would be a different block.
    //
    // The sources are read from what is COMMITTED, so a block dropped over
    // itself copies what was there rather than what it has just written.
    copyBags(d) {
      const bags = new Map
      const land = new Map

      for (const [li, set] of d.src) {
        const to = li + d.dl
        if (!bags.has(to)) bags.set(to, this.bagOf(to))
        const bag = bags.get(to)

        for (const c of set) {
          const at = c + d.dc
          if (at < 0 || this.steps(to) <= at) continue

          for (const m of SEQ_MODES)
            bag[m.key][at] = (this.seq(li)[m.key] ?? [])[c] ?? m.default

          const got = land.get(to) ?? new Set
          got.add(at)
          land.set(to, got)
        }
      }

      return {bags, land}
    },


    commitCopy(d) {
      const {bags, land} = this.copyBags(d)
      this.bagEdit(bags, 'copy steps')

      // The selection follows the copy, as the roll's does: what was just laid
      // down is what is being worked on now
      this.picks  = land
      this.anchor = {lane: d.at.lane + d.dl, step: d.at.step + d.dc}
    },


    // The selection's keys, while the editor has the keyboard
    onKey(e) {
      if (typing(e.target)) return

      if (e.key == 'Escape' && (this.drag || this.nPicked)) {
        e.preventDefault()
        e.stopPropagation()
        if (this.drag) return this.onGridCancel()
        this.picks = new Map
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
      // this stack's own session (see ui/editorKeys.js)
      this.onKeys(e)
    },


    onCommit(i, vals) {
      this.sel = i
      this.setVals(i, this.mode, vals, 'set ' + this.modeLabel)
    },


    // Live audio while dragging: worker only, no undo entry
    onPreview(i, vals) {
      this.hostPreview([['set', this.lanePath(i, this.mode), vals]])
    },


    // The worker still holds the abandoned drag; put back what is committed
    onCancel(i) {
      this.onPreview(i, (this.seq(i)[this.mode] ?? []).slice())
    },


    setSteps(i, val) {
      const steps = clamp(Math.round(+val || 1), 1, MAXSTEPS)
      if (steps == this.steps(i)) return
      const patch = [], inverse = []
      const undo  = this.layDown(i, patch)
      patch.push(['set', this.lanePath(i, 'steps'), steps])
      inverse.push(['set', this.lanePath(i, 'steps'), this.seq(i).steps])
      this.hostEdit(patch, [...inverse, ...undo], 'set steps')
    },


    // Twice as long, the lane copied into the new half
    double(i) {
      const steps = this.steps(i) * 2
      if (MAXSTEPS < steps) return
      const seq   = this.seq(i)
      const patch = [], inverse = []
      const undo  = this.layDown(i, patch)

      patch.push(['set', this.lanePath(i, 'steps'), steps])
      inverse.push(['set', this.lanePath(i, 'steps'), seq.steps])

      for (const m of SEQ_MODES) {
        const vals = (seq[m.key] ?? []).slice(0, this.steps(i))
        for (let s = 0; s < this.steps(i); s++) vals[s] ??= m.default
        patch.push(['set', this.lanePath(i, m.key), [...vals, ...vals]])
        inverse.push(['set', this.lanePath(i, m.key), seq[m.key] ?? []])
      }

      this.hostEdit(patch, [...inverse, ...undo], 'double steps')
    },


    // Every value back to its default over whatever is targeted -- the picked
    // cells, or the selected lane whole (see target).  Also what Delete and a
    // cut do, which is the same edit with a selection always in force.
    clear() {
      const bags = new Map

      for (const [li, set] of this.target()) {
        const bag = this.bagOf(li)
        for (const m of SEQ_MODES)
          for (const c of set) bag[m.key][c] = m.default

        bags.set(li, bag)
      }

      this.bagEdit(bags, this.nPicked ? 'clear steps' : 'clear lane')
    },


    // ...and the same target rolled again, for whatever a drag would edit --
    // the velocities, or the lengths.  Two decimals: a step is dragged over a
    // row a few dozen pixels tall, so the digits past that are noise in a file.
    randomize() {
      const bags = new Map

      for (const [li, set] of this.target()) {
        const bag = this.bagOf(li)
        for (const c of set)
          bag[this.mode][c] = Math.round(Math.random() * 100) / 100

        bags.set(li, bag)
      }

      this.bagEdit(bags, 'randomize ' + this.modeLabel)
    },


    // Blank and unset are the same lane name, so clearing an empty one is not
    // an edit (see components/LanesEditor.vue, setLabel)
    setLabel(i, text) {
      const prev = this.label(i)
      if (prev === (text ?? '')) return
      this.hostEditAt(['data', 'labels', i], text, prev, 'name lane')
    },


    // A SETTING that lives in data rather than on a port (it is not a modulation
    // target).  The COMPONENT's, not one lane's -- the step size is shared by
    // the stack -- so it addresses the root of config.data and not the element's
    // own subtree of it (see elDataPath).  Undoable: the step size decides when
    // a lane fires, and the inspector offers the same one (see BeatSeq.controls).
    // One end of the play region, in 1-based inclusive steps.  The other is held
    // where it is, and `regionTo` is what turns the pair into the two fields the
    // clip actually holds -- so the shortest-region rule is not restated here
    // (see engine/clips.js).
    setLoop(edge, val) {
      const c = this.clipNow
      if (!c) return

      const u = this.clipSteps
      const r = regionOf(c, u)
      const v = Math.max(0, Math.min(u, Math.round(+val || 0)))

      const next = edge == 'from'
        ? {from: Math.min(v - 1, r.to - 1), to: r.to}
        : {from: r.from, to: Math.max(v, r.from + 1)}

      const ops = regionTo(c, next, u)

      this.hostEdit(
        Object.entries(ops).map(([k, x]) => ['set', [...this.clipAt, k], x]),
        Object.keys(ops).map(k => ['set', [...this.clipAt, k], c[k] ?? null]),
        'loop region')
    },


    setData(key, val) {
      this.hostEditAt(['data', key], val, this.data?.[key], 'set ' + key)
    },


    // ...as against a PREF: how tall the lanes are and whether a drag sweeps say
    // how the stack is worked on and nothing about what it plays, so they
    // persist with no undo entry (see ui/editHost.js and PianoRollEditor.setPref)
    setPref(key, val) {
      this.hostSetAt(['data', key], val, this.data?.[key], 'set ' + key)
    },


    // Ports, as opposed to setData's config.data settings (see elemLeaf)
    setValue(port, end) {this.setSib(port, end)},


    // --- Lanes ---------------------------------------------------------------
    // The ports and the face come with the count, so this is the grid's to do:
    // it owns the footprint and what has to move for it (see stripEdit.js)
    //
    // A lane added has no pattern of its own, and a lane with no pattern reads
    // as the blank one -- sixteen steps, whatever the lane it was added below
    // is.  So it is told: a stack is lanes against each other, and a new one at
    // someone else's length lines up with nothing.  Not here, though -- the
    // count arrives as a worker echo, so the lane does not exist yet (see the
    // `lanes` watcher).
    addLane() {
      this.docCommit()      // structural: the project's, not this session's
      const steps = this.steps(this.sel)
      if (!this.$root.insStrip(this.compID, this.sel + 1)) return

      this.adding = {lane: ++this.sel, steps}
    },


    delLane() {
      if (this.lanes < 2) return this.$root.message('The last lane stays')
      this.docCommit()      // structural: the project's, not this session's
      this.$root.delStrip(this.compID, this.sel)
    },


    // --- Banks ---------------------------------------------------------------
    // A bank is the whole stack, so switching one changes every lane together
    setBank(i) {
      i = clamp(i, 0, this.banks.length - 1)
      if (i == this.bank) return
      this.hostEdit([['set', ['data', 'bank'], i]],
        [['set', ['data', 'bank'], this.bank]], 'switch bank')
    },


    addBank(dup) {
      const i    = this.banks.length
      const seqs = dup ? JSON.parse(JSON.stringify(this.seqs))
        : Array.from({length: this.lanes},
          (_, n) => ({...BLANK_SEQ(), steps: this.steps(n)}))

      this.hostEdit(
        [['ins', ['data', 'banks', i], {seqs}], ['set', ['data', 'bank'], i]],
        [['set', ['data', 'bank'], this.bank], ['del', ['data', 'banks', i]]],
        dup ? 'duplicate bank' : 'add bank')
    },


    delBank() {
      if (this.banks.length < 2) return
      const i       = this.bank
      const removed = this.banks[i]
      const active  = Math.min(i, this.banks.length - 2)

      this.hostEdit(
        [['del', ['data', 'banks', i]], ['set', ['data', 'bank'], active]],
        [['ins', ['data', 'banks', i], removed], ['set', ['data', 'bank'], i]],
        'delete bank')
    },


    // --- Lane height ---------------------------------------------------------
    // A notch is a PROPORTION, not a number of px: a fixed step is a fraction
    // of a tall lane and a doubling of a short one (see LanesEditor)
    zoom(by) {
      const h = clampH(this.laneH * by)
      if (h == this.laneH) return
      this.zoomH = h

      // Committed once the wheel stops, so a flick is one undo step
      clearTimeout(this._zoomT)
      this._zoomT = setTimeout(() => {
        this.zoomH = null
        this.setPref('laneH', h)
      }, 400)
    },


    // Ctrl-Shift is the CROSS axis everywhere, which here is the lane height.
    // Everything else falls through to the stack's own scrolling.
    onWheel(e) {
      if (wheelAct(e) != 'zoomY') return
      e.preventDefault()
      this.zoom(wheelPx(e) < 0 ? STEP : 1 / STEP)
    },


    // Sweep: whether a drag writes across the columns it crosses or stays on
    // the one it began on.  A visible mode rather than the Shift it used to
    // be, which frees Shift to mean selection as it does everywhere else
    // (Joseph, 2026-09-02).  Persisted with the other editor settings.
    toggleSweep() {this.setPref('sweep', !this.sweep)},


    fit() {
      const box = this.$refs.grid
      if (!box) return
      this.setPref('laneH', clampH(box.clientHeight / this.lanes - 1))
    },
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the STACK's own session while the editor is being
//- worked in (see ui/editorKeys.js).  `onKey` runs first for the selection's
//- own keys and lets everything else through to it.
.beat-editor(tabindex="-1", @keydown="onKey", @pointerdown="takeFocus")
  //- Open and Save, then Undo and Redo, then this editor -- the run every panel
  //- toolbar opens with (see ui/PanelFile.vue).  The pair acts on the SELECTED
  //- lane, which is what its tooltips say.
  .bs-bar.panel-bar(v-help)
    //- Back to whatever opened this, where something did.  A seq editor opened
    //- on a Lanes clip has a stack behind it and no other way out of it.
    button(v-if="bag", @click="$emit('close')", title="Back to the lanes")
      .fa.fa-chevron-left

    PanelFile(:openTitle="`Open a sequence into lane ${sel + 1}`",
      :saveTitle="`Save lane ${sel + 1} to the library`",
      @open="browsing = 'open'", @save="saveToLibrary")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    .pb-rule
    select(v-help="'part.div'", :value="data.div",
      title="Step size, in note values",
      @change="setData('div', $event.target.value)")
      option(v-for="d in divs", :value="d") {{d}}
    select(v-if="leaf.inputs.play", v-help="'BeatSeq:input.play'",
      :value="play", title="What a gate edge starts",
      @change="setValue('play', $event.target.value)")
      option(v-for="m in playChoices", :value="m") {{m}}
    select(v-if="1 < modes.length", v-help="'part.mode'", :value="mode",
      title="What a drag edits", @change="mode = $event.target.value")
      option(v-for="m in modes", :value="m.key") {{m.label}}
    .bs-sep

    //- Only where there IS a list of banks: opened on one bag the pattern is
    //- the whole of what there is (see `banked`)
    template(v-if="banked")
      span.bs-group(v-help="'part.banks'") Bank:
      button(v-help="'part.banks'", @click="setBank(bank - 1)",
        title="Previous bank") ‹
      span.bs-bank(v-help="'part.banks'") {{bankLabel}}
      button(v-help="'part.banks'", @click="setBank(bank + 1)",
        title="Next bank") ›
      button(v-help="'part.banks'", @click="addBank(false)", title="Add bank") +
      button(v-help="'part.banks'", @click="addBank(true)",
        title="Duplicate bank") ⧉
      button(v-help="'part.banks'", @click="delBank", title="Delete bank") ✕
      .bs-sep

    label.bs-num(v-help="'part.steps'",
      :title="`How many steps lane ${sel + 1} is`")
      | steps
      //- Input, not a bare field: a bound `value` is re-patched over what is
      //- being typed on every re-render, and the lanes re-render every frame
      Input(type="number", min="1", :max="1024", :modelValue="steps(sel)",
        @change="setSteps(sel, $event)")
    button(v-help="'tool.double'", @click="double(sel)",
      title="Double the steps, pattern and all") ×2

    //- Which steps PLAY, where this is a clip on a lane: the window it loops,
    //- in the steps this editor counts in.  The same region a curve clip's two
    //- markers move (see engine/clips.regionOf).
    template(v-if="clipAt")
      .bs-sep
      label.bs-num(v-help="'part.loop'",
        title="The first step this clip plays")
        | loop
        Input(type="number", min="1", :max="clipSteps", :modelValue="loopFrom",
          @change="setLoop('from', $event)")
      label.bs-num(v-help="'part.loop'",
        title="...and the last one, after which it starts over")
        | –
        Input(type="number", min="1", :max="clipSteps", :modelValue="loopTo",
          @change="setLoop('to', $event)")

    .bs-sep

    //- The lane the bar acts on: add one, take this one away, empty it, or roll
    //- it again.  The bar answers for the word, the buttons for themselves.
    span.bs-group(v-help="null") Lane:
    button(v-help="'tool.add-lane'", @click="addLane",
      title="Add a lane below the selected one")
      PlusIcon(:size="14")
    button(v-help="'tool.del-lane'", @click="delLane",
      :title="`Delete lane ${sel + 1} and its wires`")
      Trash2Icon(:size="14")
    button(v-help="'tool.clear'", @click="clear",
      :title="`Clear ${onWhat}`")
      EraserIcon(:size="14")
    button(v-help="'tool.random'", @click="randomize",
      :title="`Random ${modeLabel} for ${onWhat}`")
      DicesIcon(:size="14")
    button.zoom(v-help="'tool.fit'", @click="fit",
      title="Fit the lanes to the window")
      .fa.fa-plus-square-o
    button.zoom(v-help="'tool.zoom'", @click="zoom(1 / 1.25)",
      :disabled="!canShrink", title="Shorter lanes (Ctrl-Shift-wheel)")
      .fa.fa-search-minus
    button.zoom(v-help="'tool.zoom'", @click="zoom(1.25)",
      :disabled="!canGrow", title="Taller lanes (Ctrl-Shift-wheel)")
      .fa.fa-search-plus

    button(v-help="'tool.sweep'", @click="toggleSweep", :class="{on: sweep}",
      title="Draw across the steps a drag crosses, ramping any it skips")
      BrushCleaningIcon(:size="14")

  //- The pointer for anything spanning lanes is taken HERE, so the moves keep
  //- arriving as the drag crosses the rows (see onSelect)
  .bs-grid(v-help="'part.lanes'", ref="grid", @wheel="onWheel",
    @pointerdown="onGridDown",
    @pointermove="onGridMove", @pointerup="onGridUp",
    @pointercancel="onGridCancel", @lostpointercapture="onGridCancel")
    .bs-corner
    .bs-ruler
      span.bs-mark(v-for="b in bars", :style="{left: b.left}") {{b.n}}

    template(v-for="i in lanes", :key="i")
      .bs-label(:class="{on: sel == i - 1}", @pointerdown="sel = i - 1",
        :style="{height: laneH + 'px'}")
        Input(:modelValue="label(i - 1)", :placeholder="`${i}`",
          @change="setLabel(i - 1, $event)")
      //- Capture, not bubble: the row stops the press to run its own drag, so
      //- selecting the lane has to happen on the way down
      .bs-lane(:style="{height: laneH + 'px'}",
        @pointerdown.capture="onLaneDown(i - 1)")
        SeqRow(:seq="seq(i - 1)", :span="span", :mode="mode", :sweep="sweep",
          :picked="shown.get(i - 1)", :over="over?.get(i - 1)",
          @select="(e, c) => onSelect(i - 1, e, c)",
          :head="head(i - 1)", :perBeat="perBeat", :perBar="perBar",
          :edit="true", @preview="onPreview(i - 1, $event)",
          @commit="onCommit(i - 1, $event)", @cancel="onCancel(i - 1)")

  //- The band, over the window rather than in the stack: it is a mark the
  //- pointer makes, not a thing in the document, and the stack scrolls
  .bs-band(v-if="band", :style="band")

  MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
    :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
    @audition="onAuditionMedia", @close="onCloseBrowser")
</template>


<style lang="stylus">
// A tab of the bottom panel: the toolbar and the lane stack
.beat-editor
  flex 1
  display flex
  flex-direction column
  min-height 0
  min-width 0
  outline none                    // focused for the keys, not to be drawn round

  // Its own layout; the buttons on it are the bar's (see `.panel-bar`).  It
  // SCROLLS rather than wraps -- a lane stack is short and a second row of
  // toolbar would come out of the lanes.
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

  // One column of labels and one of lanes, so every lane and the ruler above
  // them land on exactly the same x
  .bs-grid
    flex 1
    min-height 0
    display grid
    grid-template-columns 7em 1fr
    grid-template-rows 18px
    align-content start
    overflow-y auto
    background #000

  .bs-corner, .bs-ruler
    height 18px
    position sticky
    top 0
    z-index 2
    background #141414

  .bs-ruler
    overflow hidden
    border-bottom 1px solid #333

    .bs-mark
      position absolute
      top 2px
      padding-left 3px
      color #888
      font-size 9px
      border-left 1px solid #333

  .bs-corner
    border-right 1px solid #333

  .bs-label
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
    // bare selector here loses the specificity contest to them
    input.input
      width 100%
      padding 2px 0
      background transparent
      border 0
      color #ccc
      text-align left
      font-size 11px
      outline none

  .bs-lane
    border-top 1px solid #222
    min-height 0

// Fixed, not in the grid: the stack scrolls under it and the band is the
// pointer's own mark.  It takes no events -- what it is over is what the
// gesture is about.
//
// The piano roll's marquee, to the value (see its `drawOverlays`, and SEL_FILL
// in ui/SeqRow.vue for the cells it picks out)
.bs-band
  position fixed
  z-index 20
  pointer-events none
  border 1px solid rgba(255, 255, 255, 0.5)
  background rgba(74, 158, 255, 0.15)
</style>
