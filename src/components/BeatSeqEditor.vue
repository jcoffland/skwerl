<script>
import SeqRow       from '../ui/SeqRow.vue'
import Input        from './Input.vue'
import PanelFile    from '../ui/PanelFile.vue'
import PanelSteps   from '../ui/PanelSteps.vue'
import elemLeaf     from '../ui/elemLeaf.js'
import seqMedia     from '../ui/seqMedia.js'
import {DIVISIONS, beatsFor} from '../engine/MusicalTime.js'
import {barBeats}   from '../engine/transport.js'
import {wheelAct, wheelPx, ctrlKey} from '../ui/pointer.js'
import {typing}     from '../ui/keys.js'
import editorKeys   from '../ui/editorKeys.js'
import docEditor, {docKeyOf} from '../ui/docEditor.js'
import {elData, elDataPath} from './uiElement.js'
import {BLANK_SEQ, SEQ_MODES, bankOf, laneCount, seqOf}
  from '../engine/seqData.js'

const MAXSTEPS = 1024
const clamp    = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

// Lane height, in px.  Kept in config.data like the Automation editor's own
// prefs, so it survives closing and reload.
const LANE_H = 44
const MIN_H  = 18
const MAX_H  = 200
const STEP   = 1.25

const clampH = h => Math.max(MIN_H, Math.min(MAX_H, Math.round(h)))

// A copied run of steps, shared across every Beat Seq: {len, lanes: {mode: []}}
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
  },


  data() {
    // `region` is the marked-out steps of lane `sel`: {from, to}, half-open.
    // One lane at a time -- what is copied is every MODE over those steps, so
    // a region carries the gate, the velocity and the length together.
    return {sel: this.lane, mode: SEQ_MODES[0].key, zoomH: null, region: null}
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
    docStamp() {return docKeyOf(this.data?.banks)},
    docDesc()  {return 'edit steps'},
    lanes() {return laneCount(this.data)},
    modes() {return SEQ_MODES},
    divs()  {return DIVISIONS},
    bank()  {return this.data?.bank ?? 0},
    banks() {return this.data?.banks ?? []},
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
    lanes(n) {if (n <= this.sel) this.sel = n - 1},
  },


  unmounted() {clearTimeout(this._zoomT)},


  methods: {
    // What one session undoes back TO, and what leaving lays down to say so
    docOpen() {
      const d = this.data
      return JSON.parse(JSON.stringify({banks: d?.banks ?? null,
        bank: d?.bank ?? 0, labels: d?.labels ?? null}))
    },


    docExit(was) {
      const d   = this.data
      const now = JSON.parse(JSON.stringify(
        {banks: d?.banks ?? null, bank: d?.bank ?? 0, labels: d?.labels ?? null}))

      return {
        patch: [['set', ['data', 'banks'], now.banks],
          ['set', ['data', 'bank'], now.bank],
          ['set', ['data', 'labels'], now.labels]],
        inverse: [['set', ['data', 'banks'], was.banks],
          ['set', ['data', 'bank'], was.bank],
          ['set', ['data', 'labels'], was.labels]],
      }
    },


    // A region is a span of steps, and a step just rewrote the lane
    docStep() {this.region = null},


    seq(i)   {return seqOf(this.data, i)},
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
    // region's Ctrl-C/X/V and Delete arrive (cf. SeqRow.onDown, which takes
    // focus for its own Escape)
    onLaneDown(i) {
      this.sel = i
      this.$el.focus()
    },


    // --- Region ---------------------------------------------------------------
    onRegion(i, r) {
      this.sel    = i
      this.region = r.from < r.to ? r : null
    },


    // Every mode's values over the marked steps, so a copied region carries
    // what sounds AND how hard AND for how long
    copyRegion(cut) {
      const r = this.region
      if (!r) return

      const seq = this.seq(this.sel)
      clip = {len: r.to - r.from, lanes: {}}

      for (const m of SEQ_MODES) {
        const vals = seq[m.key] ?? []
        clip.lanes[m.key] = Array.from({length: clip.len},
          (_, k) => vals[r.from + k] ?? m.default)
      }

      if (cut) this.clearRegion()
      else this.$root.message(`Copied ${clip.len} steps`)
    },


    // Back to the defaults, over the region only
    clearRegion() {
      const r = this.region
      if (!r) return

      const seq   = this.seq(this.sel)
      const patch = [], inverse = []
      const undo  = this.layDown(this.sel, patch)

      for (const m of SEQ_MODES) {
        const vals = (seq[m.key] ?? []).slice()
        for (let k = r.from; k < r.to; k++) vals[k] = m.default
        patch.push(['set', this.lanePath(this.sel, m.key), vals])
        inverse.push(['set', this.lanePath(this.sel, m.key), seq[m.key] ?? []])
      }

      this.hostEdit(patch, [...inverse, ...undo], 'clear steps')
    },


    // Pasted at the region's start, into whichever lane is selected -- so the
    // same run of steps is moved between lanes by marking, cutting, selecting
    // another lane and pasting
    pasteRegion() {
      if (!clip) return
      const at    = this.region?.from ?? 0
      const seq   = this.seq(this.sel)
      const steps = this.steps(this.sel)
      const patch = [], inverse = []
      const undo  = this.layDown(this.sel, patch)

      for (const m of SEQ_MODES) {
        const vals = (seq[m.key] ?? []).slice()
        for (let s = 0; s < steps; s++) vals[s] ??= m.default

        clip.lanes[m.key].forEach((v, k) => {
          if (at + k < steps) vals[at + k] = v
        })

        patch.push(['set', this.lanePath(this.sel, m.key), vals])
        inverse.push(['set', this.lanePath(this.sel, m.key), seq[m.key] ?? []])
      }

      this.hostEdit(patch, [...inverse, ...undo], 'paste steps')
      this.region = {from: at, to: Math.min(steps, at + clip.len)}
    },


    // The region's keys, while the editor has the keyboard
    onKey(e) {
      if (typing(e.target)) return

      if (e.key == 'Escape' && this.region) {
        e.preventDefault()
        e.stopPropagation()
        this.region = null
        return
      }

      if ((e.key == 'Delete' || e.key == 'Backspace') && this.region) {
        e.preventDefault()
        e.stopPropagation()
        return this.clearRegion()
      }

      if (!ctrlKey(e)) return
      const k = e.key.toLowerCase()

      if (k == 'c' && this.region) {
        e.preventDefault(); e.stopPropagation()
        return this.copyRegion(false)
      }
      if (k == 'x' && this.region) {
        e.preventDefault(); e.stopPropagation()
        return this.copyRegion(true)
      }
      if (k == 'v' && clip) {
        e.preventDefault(); e.stopPropagation()
        return this.pasteRegion()
      }

      // Whatever the region has no use for -- Ctrl-Z and Ctrl-Y, which step
      // this stack's own session (see ui/editorKeys.js)
      this.onKeys(e)
    },


    onCommit(i, vals) {
      this.sel = i
      this.setVals(i, this.mode, vals,
        'set ' + (SEQ_MODES.find(m => m.key == this.mode)?.label ?? '')
          .toLowerCase())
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


    // Every value of one lane back to its default, over its own steps only
    clear(i) {
      const seq   = this.seq(i)
      const patch = [], inverse = []
      const undo  = this.layDown(i, patch)

      for (const m of SEQ_MODES) {
        const vals = (seq[m.key] ?? []).slice()
        for (let s = 0; s < this.steps(i); s++) vals[s] = m.default
        patch.push(['set', this.lanePath(i, m.key), vals])
        inverse.push(['set', this.lanePath(i, m.key), seq[m.key] ?? []])
      }

      this.hostEdit(patch, [...inverse, ...undo], 'clear lane')
    },


    // Blank and unset are the same lane name, so clearing an empty one is not
    // an edit (see components/AutomationEditor.vue, setLabel)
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
    addLane() {
      this.docCommit()      // structural: the project's, not this session's
      if (this.$root.insStrip(this.compID, this.sel + 1)) this.sel++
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
    // of a tall lane and a doubling of a short one (see AutomationEditor)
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
//- worked in (see ui/editorKeys.js).  `onKey` runs first for the region's own
//- keys and lets everything else through to it.
.beat-editor(tabindex="-1", @keydown="onKey", @pointerdown="takeFocus")
  //- Open and Save, then Undo and Redo, then this editor -- the run every panel
  //- toolbar opens with (see ui/PanelFile.vue).  The pair acts on the SELECTED
  //- lane, which is what its tooltips say.
  .bs-bar.panel-bar(v-help)
    PanelFile(:openTitle="`Open a sequence into lane ${sel + 1}`",
      :saveTitle="`Save lane ${sel + 1} to the library`",
      @open="browsing = true", @save="saveToLibrary")
    PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
      :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
      @undo="hostUndo", @redo="hostRedo")
    .pb-rule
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
    button(v-help="'tool.clear'", @click="clear(sel)",
      :title="`Clear lane ${sel + 1}`") Clear lane
    .bs-sep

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

    button(v-help="'tool.add-lane'", @click="addLane",
      title="Add a lane below the selected one") + lane
    button(v-help="'tool.del-lane'", @click="delLane",
      :title="`Delete lane ${sel + 1} and its wires`")
      | − lane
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
      | sweep

  .bs-grid(v-help="'part.lanes'", ref="grid", @wheel="onWheel")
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
          :region="sel == i - 1 ? region : null",
          @region="onRegion(i - 1, $event)",
          :head="head(i - 1)", :perBeat="perBeat", :perBar="perBar",
          :edit="true", @preview="onPreview(i - 1, $event)",
          @commit="onCommit(i - 1, $event)", @cancel="onCancel(i - 1)")

  MediaGallery(v-if="browsing", :kind="mediaKind", @pick="onPickMedia",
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
</style>
