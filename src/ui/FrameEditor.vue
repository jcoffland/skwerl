<script>
import PanelView    from './PanelView.vue'
import PanelTools   from './PanelTools.vue'
import DropMenu     from '../components/DropMenu.vue'
import PanelDivider from '../components/PanelDivider.vue'
import {makeTools}  from './panelTools.js'
import BAR_TOOLS    from './barTools.js'
import {ctrlKey, extend} from './pointer.js'
import Patch        from '../engine/Patch.js'
import {elPort, elData} from '../components/uiElement.js'
import {docOf, insFrame, delFrame, asKind, posOf, docKey, framePoints,
  MAX_FRAMES, DEF_SRC, KINDS, KIND_LABEL} from '../engine/frameDoc.js'
import {BASES, BASIS_LABEL, basisOf} from '../algo/harmBasis.js'
import {frameLevelOp} from '../engine/MediaResolve.js'

// The panel's own views: the frame being edited, and its bars.  Neither is on
// any face -- a face has room for one picture and shows what the signal is going
// through -- so they are declared here, which is the only place they appear.  A
// panel is not derived from a face, and `PanelView` takes an entry as well as a
// name for exactly this (see panels/Curve.vue).
const FRAME = {spline: 'spline'}
// Which bar editor a harmonic frame gets, by basis: signed bars for the
// cosine-only one, an amplitude and a phase row for the other (see
// algo/harmBasis.js)
const BARS  = {cheb: 'harmbars', four: 'harmbins'}

// The frame/bars split, remembered for the session so every editor opens where
// the last one was left
let PAIR = 0.5


// A frame document, edited.  Everything about N shapes and which of them is
// being worked on, and nothing about what any of them is FOR.
//
// ONE picture at a time, and a switch that says which:
//
//  - **the document**, as a waterfall -- or as whatever the host puts in the
//    `wave` slot, which is how the Distortion shows the document as the SIGNAL
//    is reading it instead (see ui/XferView.vue).
//  - **one frame**, with a subtoolbar of its own, its own plot and its bars
//    beneath.  That is the editor, and it is the only thing here with a
//    subtoolbar: the `bars` / `f(x)` / `draw` choice, the classic curves, the
//    transforms and the expression all belong to the frame being worked on.
//
// Which is why they are not side by side.  A frame editor wants the width for its
// bars and the height for its plot, and a waterfall of 256 frames wants both as
// well; two of them at once left neither legible.
//
// This is the whole editor, and it is one component because there are two places
// that need it and they must not drift: the Distortion's panel, where the
// document is a component's data, and the library's own editor, where there is no
// component at all (see components/WaveDocEditor).  The two things that differ
// are where the document LIVES and where an edit GOES, which is `panelHost` and
// `editHost` and nothing else here.
//
// It is also an edit host ITSELF, which is what gives the in-patch document a
// scope of its own -- see **the document's own stack**, below.
const HIST_MAX = 100


export default {
  name:       'FrameEditor',
  components: {PanelView, PanelTools, DropMenu, PanelDivider},
  inject:     {editHost: {default: null}, panelHost: {default: null}},

  // The views ask rather than naming `$root.command`, and what answers is either
  // an editor that owns the document outright (the library's) or this, which owns
  // the in-patch one (see ui/editHost.js).
  //
  // And this ONE toolbar is where the views inside put their own tools -- the
  // curve editor's snap and grid, a view's library pair -- so there is one bar
  // whatever is being edited in it (see ui/panelTools.js).
  provide() {return {editHost: this, panelTools: this.bar}},


  props: {
    // Extra ops for the entry pushed on the way out, as `{patch, inverse}`.  A
    // host that had to CHANGE something to make a document editable puts putting
    // it back here, so undoing the session undoes that too -- an oscillator
    // materializes its referenced table, and one undo should give the reference
    // back and not leave the frames inline (see panels/Wavetable.vue).
    exit: {type: Object, default: null},
    // A document that can only ever have ONE frame, which is what a Curve, a Map
    // and an Automation lane are: no waterfall to switch to, nothing to add and
    // nothing to step through, so none of that is offered.
    single: {type: Boolean, default: false},
    // Also keep `data.points` in step with frame 0, for a host whose DSP and face
    // read a polyline and know nothing about descriptions (see panels/Curve.vue).
    // The fit is what the format already writes into a file for the same reason
    // (see frameDoc.docFile).
    derive: {type: Boolean, default: false},
  },


  // `view` is which picture is up, `frac` the frame/bars split, and `sel` a
  // frame selection applied locally while its commit is still in flight (see
  // pick).  Panel state rather than the document's: none of it decides anything
  // about the shapes and none of it belongs on an undo stack.
  data() {return {view: this.single ? 'frame' : 'wave', sel: null, frac: PAIR}},


  // Not reactive: what the frames were when this opened, which is what a session
  // undoes back TO, whether anything has been done since, and the pending stores
  created() {
    this.opened = null
    this.dirty  = false
    this.store  = null
    this._pickT = null
  },


  mounted() {
    // Opened means focused, so Ctrl-Z is the DOCUMENT's from the first
    // keystroke.  Without it the editor only claimed the keyboard once
    // something in it had been clicked -- open the panel, press Ctrl-Z, and
    // the graph undid instead (Joseph, 2026-09-02; the piano roll's editor
    // does the same, for the same reason).
    //
    // Deferred: a panel mounts its view hidden for a tick to measure it (see
    // PanelView.settled), and a `visibility: hidden` element cannot take focus.
    setTimeout(() => this.$el?.focus(), 0)

    const d = this.bag
    if (!d || this.editHost) return

    // A history is only valid for the shapes it was made against.  Anything that
    // moved them while this was closed -- an undo from outside, a preset, a file
    // loaded over them -- leaves entries describing a document that is not there,
    // and the doc's own answer is to throw them away (see Undo, The loose end).
    if (d.history && d.history.key != docKey(d.frames)) d.history = null
  },


  watch: {
    // The committed frame caught up -- or something else moved it, an undo most
    // of all -- so the local override lets go (see pick)
    bagFrame() {if (!this._pickT) this.sel = null},
  },


  // Leaving is what puts ONE entry on the project's stack: a session is
  // fine-grained from inside and a single step from outside, which is the whole
  // of what the second scope buys (see docs/Wavetable_Editor.md, Undo).
  //
  // The patch sets the frames to what they already are, so applying it changes
  // nothing and only the INVERSE matters.  Unmount is the moment: closing the
  // panel, picking another component and switching the panel's tab all reach it,
  // and nothing else has to be defined as "exit".
  beforeUnmount() {
    clearTimeout(this.store)

    // A frame selection still on its way commits now: closing must not lose
    // where the slider was left
    if (this._pickT) {
      clearTimeout(this._pickT)
      this._pickT = null
      if (this.sel != null) this.hostSet([['set', ['data', 'frame'], this.at]])
    }

    if (!this.dirty || this.editHost || !this.opened) return

    try {
      const now = JSON.parse(JSON.stringify(this.frames))

      // Stamped HERE and nowhere else.  An edit is applied through the worker and
      // arrives back as an echo, so the frames are only settled once the editing
      // has stopped -- and the stamp is read on the next mount, which is the only
      // place it is needed.
      if (this.stack) this.stack.key = docKey(now)

      this.$root.command('edit', {id: this.compID, port: this.port,
        desc: 'edit curves',
        patch:   [['set', ['data', 'frames'], now],
          ...(this.exit?.patch ?? [])],
        inverse: [['set', ['data', 'frames'], this.opened],
          ...(this.exit?.inverse ?? [])]})

    } catch (e) {
      console.log(`Frame editor: could not close the session (${e.message})`)
    }
  },


  computed: {
    // The toolbar the views inside put their tools on.  A computed because
    // `provide` reads it and that runs before `created`, and cached because
    // nothing reactive is in it (see ui/CurveEditor.vue, which does the same).
    bar() {return makeTools()},


    comp()   {return this.panelHost?.comp},
    compID() {return this.panelHost?.id ?? ''},   // what an edit addresses


    hostUi() {return this.panelHost?.ui ?? null},


    // Which PUBLISHED element the document lives under, or undefined where it
    // lives in `config.data` -- which is a class component, whatever element
    // was clicked on it.
    //
    // The test is the bag itself and not the presence of a name: a class
    // declares `state` entries too (a Distortion has `curve` and `harm`), and
    // what a class publishes under one is a signal payload delivered through
    // the message ring, never a `data` bag (see engine/VoicePlot).  So this is
    // undefined there and `elData` falls through to the component's own data,
    // which is where the document is.
    //
    // On a COMPOUND's face it is the element's name, and the bag behind it is
    // the leaf's data -- or the face's own store for a linked library component
    // -- which is the whole of what lets this editor open on a library
    // Wavetable Osc (see uiElement.elData and CompoundMap.hoistFace).
    bagState() {
      const name = this.hostUi ? elPort(this.hostUi) : undefined
      return name != undefined && this.comp?.state?.[name]?.data
        ? name : undefined
    },


    // What an edit NAMES to land on that bag.  Undefined on a class component,
    // where both graphs ignore a port and patch the component's own config
    // (see CompGraphHistory._editTarget and AudioGraph.onEdit) -- so the port
    // and the bag are one decision and cannot disagree.
    port() {return this.bagState},


    bag() {
      return this.bagState ? this.comp.state[this.bagState].data
        : this.comp?.data
    },

    bagFrame() {return this.bag?.frame},


    // --- the document's own stack ---------------------------------------------
    // Whoever owns the scope owns the step, which is the rule the whole app
    // follows (see App.undo).  In a patch that is THIS: twenty edits here are
    // twenty entries on the document and one on the project, pushed on the way
    // out.
    //
    // The stack lives in `config.data`, exactly where a compound keeps its own
    // (`cfg.data.history`), so leaving and coming back resumes where it left off.
    // Mutated in place and never patched: it is not the shape, the worker never
    // reads it, and a patch per keystroke carrying the whole history would be
    // most of the project on every edit.
    //
    // Capped low.  A compound's entries are graph commands; these are whole frame
    // descriptions, and a frozen frame is 5.5KB of base64 twice over -- so the
    // ceiling is about what a project can afford to carry rather than about how
    // far back anyone reaches.
    stack() {return this.editHost ? null : this.bag?.history ?? null},

    hostUndoable() {
      return this.editHost ? this.editHost.hostUndoable
        : !!this.stack?.undo?.length
    },

    hostRedoable() {
      return this.editHost ? this.editHost.hostRedoable
        : !!this.stack?.redo?.length
    },


    // Through the document's own gate, so the editor draws what a consumer would
    // read rather than what happens to be stored (see frameDoc.docOf)
    frames() {return docOf(this.bag).frames},
    count()  {return this.frames.length},
    full()   {return MAX_FRAMES <= this.count},


    // Which frame is being edited: the local selection while one is in flight,
    // else what is committed.  Never the `index` port: automating that would
    // drag the selection around under the user's hands.
    //
    // Clamped HERE and carried into the element paths as a NUMBER, which is what
    // makes a stored index past the end harmless: a document swapped for a
    // shorter one under a parked selection used to read `frames[oob]` through
    // '@frame' and draw the identity line.
    at() {
      const i = this.sel ?? Math.round(this.bagFrame ?? 0)
      return Math.min(this.count - 1, Math.max(0, i))
    },


    frame() {return this.frames[this.at]},
    kind()  {return this.frame?.kind ?? 'harm'},
    src()   {return this.frame?.src ?? ''},
    pos()   {return posOf(this.at, this.count)},


    // Which basis the bars are in: the frame's own where it is a bag, else what
    // was last chosen -- remembered on the document, as the expression is, so a
    // frame switched to bars later lands in the basis being worked in
    basis() {
      if (this.frame?.kind == 'harm') return this.frame.basis ?? 'cheb'
      return basisOf(this.bag?.basis) ?? 'cheb'
    },


    // What the convert menu is labelled with: the mode this frame is IN, so the
    // toolbar says it without a row of buttons to say it with
    modeLabel() {
      return this.kind == 'harm'
        ? `${KIND_LABEL.harm} (${BASIS_LABEL[this.basis] ?? this.basis})`
        : KIND_LABEL[this.kind] ?? this.kind
    },


    // What a frame can be authored AS, which is every EDITABLE kind and -- for
    // bars -- every basis of it.  One list, built from the document's own tables,
    // so a kind or a basis added is named and offered once.
    //
    // A menu rather than a row of buttons: switching is a CONVERSION, not a view
    // toggle, and a button that silently reprojects a shape reads like one that
    // just changes what is on screen.
    //
    // `raw` is NOT on it.  Converting to samples costs more space and gives back
    // a frame nothing can edit, which is a trade nobody would choose -- the kind
    // exists because an imported .wav frame already IS samples, and a document
    // that holds one has to be able to say so (see modeLabel).
    modes() {
      return KINDS.filter(kind => kind != 'raw').flatMap(kind => kind == 'harm'
        ? BASES.map(basis => ({kind, basis,
          label: `${KIND_LABEL.harm} (${BASIS_LABEL[basis]})`}))
        : [{kind, basis: 'cheb', label: KIND_LABEL[kind]}])
    },


    // ...marked with the one it is in
    convertMenu() {
      return this.modes.map(m => ({...m,
        icon: this.kind == m.kind && (m.kind != 'harm' || this.basis == m.basis)
          ? 'fa-check' : 'fa-fw'}))
    },


    // ...and the same list is what a frame ADDED is offered, since a new frame
    // has to be something.  A copy of the one before it is the default and the
    // first entry, because that is what adding a frame usually means.
    addMenu() {
      return [{label: 'Copy of this frame', icon: 'fa-files-o'},
        {type: 'separator'},
        ...this.modes.map(m => ({...m, icon: 'fa-fw'}))]
    },


    // Whether putting this expression on every frame is a thing that could be
    // wanted, which is: it is an expression, and there is more than one frame.
    //
    // It used to also require the line to MENTION `m`, on the theory that a line
    // without it says the same thing on every frame anyway.  That was clever and
    // wrong -- the button appeared and vanished as you typed, `i` is just as much
    // a per-frame variable as `m` is, and making every frame the same shape is a
    // perfectly ordinary thing to want.
    sweeps() {return this.kind == 'equation' && 1 < this.count},


    // The entries name the element whose bag the document is in -- and only
    // where there is one, so on a class component they keep the names they have
    // always had: `harm` is what the bar row's help is written under, and an
    // entry renamed to whatever was clicked would draw another element's text
    // (see uiElement.elHelp and src/help/en/Distortion.md).
    //
    // The frame index rides in the path as the clamped NUMBER (see `at`), never
    // as the '@frame' token: that resolves the raw stored value, unclamped, so
    // a document swapped for a shorter one under a parked selection had the
    // views reading past its end -- and a selection applied locally has to
    // reach them before its commit echoes back (see pick).
    over() {
      return {ui: 'framedoc', state: this.bagState, data: ['frames']}
    },

    barsEl() {
      return {state: this.bagState ?? 'harm',
        ui: BARS[this.basis] ?? BARS.cheb, data: ['frames', this.at]}
    },

    // The plot of the frame being edited, which is the one entry here that is
    // not a constant: a DRAWN frame is edited in place, and every other kind is
    // drawn from its description and read-only (see ui/FrameSpline.vue).
    frameEl() {
      return {ui: FRAME[this.kind] ?? 'framecurve', state: this.bagState,
        data: ['frames', this.at]}
    },

    // The bar row's transforms, as a MENU: they are seven things that act on the
    // frame, and seven buttons on a toolbar read as seven modes.  Closed forms in
    // the Chebyshev coefficients, so they are offered in that basis only (see
    // ui/barTools.js).
    toolMenu() {
      return this.kind == 'harm' && this.basis == 'cheb'
        ? BAR_TOOLS.map(t => t.sep ? {type: 'separator'}
          : {label: t.name, glyph: t.label, fn: t.fn})
        : []
    },


    // What the undo and redo buttons SAY, which is what they would do.  A stack
    // of "edit harmonics" entries is otherwise indistinguishable from any other.
    undoTitle() {return this.stepTitle('Undo', this.hostUndoDesc)},
    redoTitle() {return this.stepTitle('Redo', this.hostRedoDesc)},

    hostUndoDesc() {
      return this.editHost ? this.editHost.hostUndoDesc
        : this.stack?.undo?.[this.stack.undo.length - 1]?.desc ?? ''
    },

    hostRedoDesc() {
      return this.editHost ? this.editHost.hostRedoDesc
        : this.stack?.redo?.[this.stack.redo.length - 1]?.desc ?? ''
    },
  },


  methods: {
    // --- where an edit goes ---------------------------------------------------
    // An edit inside the document applies to the graph -- the worker hears it, so
    // it is audible as it is made -- but leaves NO entry on the project's stack.
    // `begin-transient` is what the app already has for that (see
    // CompGraphHistory), and it is also what stops the project being stored, so
    // the autosave is asked for here instead.
    hostEdit(patch, inverse, desc) {
      if (this.editHost) return this.editHost.hostEdit(patch, inverse, desc)

      // What this session undoes back TO, captured before its FIRST edit and not
      // on mount: a host may still be materializing the document when this
      // mounts -- an oscillator's is read from a file, which is a promise -- and
      // taken there `opened` was the one blank frame `docOf` stands in with, so
      // undoing the session put that over the restored table (see
      // panels/Wavetable.take).
      this.opened ??= JSON.parse(JSON.stringify(this.frames))

      const stack = this.open()

      if (this.derive) {
        const at   = ['data', 'points']
        const was  = JSON.parse(JSON.stringify(this.bag?.points ?? null))
        const next = {data: JSON.parse(JSON.stringify(this.bag ?? {}))}

        Patch.apply(next, patch)
        patch   = [...patch, ['set', at, framePoints(docOf(next.data).frames[0])]]
        inverse = [...inverse, ['set', at, was]]
      }

      this.apply(patch, desc)

      stack.undo.push({patch, inverse, desc})
      stack.redo.length = 0
      if (HIST_MAX < stack.undo.length) stack.undo.splice(0, HIST_MAX >> 2)

      this.dirty = true
    },


    // Applied and persisted, with NO undo entry: state about the editor rather
    // than about the document.  Which frame is on show is the only one so far,
    // and it is exactly the case `begin-transient` exists for.
    hostSet(patch) {
      if (this.editHost) return this.editHost.hostSet(patch)

      // Not `dirty`: that is what decides whether leaving pushes a session entry,
      // and clicking through the frames has nothing to undo.  `apply` still asks
      // for the autosave, so where the selection was does survive a reload.
      this.apply(patch, 'select frame')
    },


    // ...and the live one a drag makes on its way, which is the worker alone
    // whichever scope owns the commit.
    //
    // With the edited frame's band-limited levels, which is what makes the drag
    // AUDIBLE where the document is played through a pyramid rather than read as
    // descriptions (see engine/MediaResolve.frameLevelOp).
    //
    // The frame is read back off a COPY the patch has been applied to, because a
    // view writes whatever part of the description its gesture touches -- the
    // whole of one for a drag, since that may change its kind, or a key at a
    // time for an audition -- while the config still holds the shape the gesture
    // started from.
    hostPreview(patch) {
      if (this.editHost) return this.editHost.hostPreview(patch)

      const frames = [...this.frames]
      frames[this.at] = JSON.parse(JSON.stringify(frames[this.at] ?? null))

      // Read back off the applied copy and not off that array: a gesture writes
      // one frame, but an AUDITION writes the whole list -- which lands on the
      // copy's `frames` key and leaves the array untouched, so the levels went
      // out describing the frame that was there before (see mediaHolder)
      const next = {data: {...this.bag, frames}}
      Patch.apply(next, patch)

      const list = next.data.frames ?? frames
      const ops  = [...patch,
        frameLevelOp(list[this.at], this.at, list.length)]

      // The derived polyline goes with it, or a drag is inaudible in a host
      // whose DSP reads that and not the descriptions -- which is every Curve:
      // the commit carried the op and the preview did not, so the shape only
      // arrived on release (see `derive` and hostEdit).
      if (this.derive)
        ops.push(['set', ['data', 'points'], framePoints(frames[0])])

      this.$root.engine?.previewEdit(this.compID, ops, this.port)

      // ...and applied HERE too, so every other view of the document follows
      // the gesture: the waterfall, the signal's own reading of it, the element
      // on the component's face.  A preview used to be the worker alone, so the
      // only live picture was the one the view being dragged drew itself and
      // everything else jumped on release.
      //
      // Outside the command system on purpose -- there is nothing to undo and
      // nothing to store -- and the commit's echo writes the same values over
      // it a moment later (see apply).  The same thing the standalone editor's
      // preview does (see components/WaveDocEditor.hostPreview).
      if (this.bag) Patch.apply({data: this.bag}, patch)
    },


    hostUndo() {
      if (this.editHost) return this.editHost.hostUndo()

      const stack = this.open()
      const e     = stack.undo.pop()
      if (!e) return

      this.apply(e.inverse, e.desc)
      stack.redo.push(e)
      this.dirty = true
    },


    hostRedo() {
      if (this.editHost) return this.editHost.hostRedo()

      const stack = this.open()
      const e     = stack.redo.pop()
      if (!e) return

      this.apply(e.patch, e.desc)
      stack.undo.push(e)
      this.dirty = true
    },


    // The stack, laid down on first use.  Assigned rather than patched, for the
    // reasons in `stack` above.
    open() {
      const d = this.bag
      if (!d.history) d.history = {undo: [], redo: [], key: 0}

      return d.history
    },


    apply(patch, desc) {
      this.$root.command('begin-transient')
      this.$root.command('edit',
        {id: this.compID, port: this.port, patch, inverse: [], desc})
      this.$root.command('end-transient')

      // A transient edit is deliberately not stored (see App.onGraphCommand), so
      // the autosave is asked for here -- debounced, because an edit reaches the
      // graph as a worker ECHO and storing it synchronously would serialize the
      // document as it was a moment ago.  The entry pushed on the way out is not
      // transient, so it stores by itself and is the backstop for this.
      clearTimeout(this.store)
      this.store = setTimeout(() => {
        this.$root.modified = true
        this.$root.storeProject()
      }, 250)
    },


    // Every op here writes a WHOLE description or the whole frame list.  That is
    // what descriptions being small buys: undo carries them outright, so there is
    // no delta op to invent (see docs/Wavetable_Editor.md, Undo).
    setDoc(frames, at, desc, also = [], alsoBack = []) {
      const patch   = [['set', ['data', 'frames'], frames], ...also]
      const inverse = [['set', ['data', 'frames'],
        JSON.parse(JSON.stringify(this.frames))], ...alsoBack]

      if (at != undefined) {
        patch.push(['set', ['data', 'frame'], at])
        inverse.push(['set', ['data', 'frame'], this.at])
      }

      this.hostEdit(patch, inverse, desc)
    },


    // Which frame is on show.  It PERSISTS -- come back to a component and it is
    // where you left it -- but it is not an EDIT: nothing about the document
    // changed, and a stack of "select frame" entries between the edits you
    // actually want to step is worse than useless.
    //
    // Applied locally FIRST, and committed a beat after the slider stops.  A
    // commit is a worker round trip, so committing per input event queued one
    // trip per notch and the view played the whole drag back after the hand had
    // stopped.  `sel` is what the views read meanwhile (see `at`), and the
    // watcher above lets it go once the echo lands.
    pick(i) {
      const at = Math.min(this.count - 1, Math.max(0, i))
      if (at == this.at) return

      this.sel = at
      clearTimeout(this._pickT)
      this._pickT = setTimeout(() => {
        this._pickT = null
        // Clamped again on the way out -- 150ms is long enough for an undo to
        // have shortened the document under a selection past its new end -- and
        // the local override is held at what was committed, so the watcher above
        // lets go of it when the echo lands rather than flashing back first
        this.sel = this.at
        this.hostSet([['set', ['data', 'frame'], this.sel]])
      }, 150)
    },


    // A frame added is a COPY of the one before it unless a kind was asked for,
    // which is what the menu is: under a scanning index a blank frame is a hole
    // the sweep falls into, so a copy is the sensible default and anything else
    // is a choice (see frameDoc.insFrame).
    add(item) {
      if (this.full) return

      const made = item?.kind
        ? asKind(this.frame, item.kind, this.pos,
          this.bag?.eq || DEF_SRC, item.basis, this.at)
        : undefined

      this.setDoc(insFrame(this.frames, this.at + 1, made), this.at + 1,
        item?.kind ? `add ${item.label} frame` : 'add frame')
    },


    del() {
      if (this.count < 2) return
      this.setDoc(delFrame(this.frames, this.at),
        Math.min(this.at, this.count - 2), 'delete frame')
    },


    // CONVERTING a frame, which is what a mode or a basis switch is: the
    // description is replaced, not relabelled.  To bars that is the 32-term
    // projection of whatever was there; away from them there is no expression
    // that stands for a bag of bars; and between the two bases they are different
    // curves on one axis, so the shape is re-analyzed either way.
    //
    // The inverse is the whole old description, so undo puts it back exactly.
    convert(item) {
      const kind  = item?.kind
      const basis = basisOf(item?.basis) ?? 'cheb'
      if (!kind || (kind == this.kind && (kind != 'harm' || basis == this.basis)))
        return

      const eq = this.bag?.eq || DEF_SRC
      const at = ['data', 'frames', this.at]

      // The basis is remembered on the document as well, for the same reason the
      // expression is: a frame converted to bars later lands in the one being
      // worked in.
      this.hostEdit(
        [['set', at, asKind(this.frame, kind, this.pos, eq, basis, this.at)],
          ['set', ['data', 'basis'], basis]],
        [['set', at, JSON.parse(JSON.stringify(this.frame))],
          ['set', ['data', 'basis'], this.bag?.basis]],
        `curve to ${item.label}`)
    },


    // The expression, typed.  Remembered on the document as well, so a frame
    // switched to expression mode later starts from what was last written rather
    // than from the class default.
    setSrc(src) {
      if (src == this.src) return

      const at  = ['data', 'frames', this.at]
      const was = JSON.parse(JSON.stringify(this.frame))

      this.hostEdit(
        [['set', at, {kind: 'equation', src}], ['set', ['data', 'eq'], src]],
        [['set', at, was], ['set', ['data', 'eq'], this.bag?.eq ?? '']],
        'curve equation')
    },


    // The same expression on every frame.  Each reads its own `m` and `i`, so one
    // line of maths becomes the whole sweep -- and it stays one line, editable,
    // where N analyzed bar rows would not.
    //
    // Read off the INPUT and not off the frame.  An edit reaches the graph as a
    // worker echo, so `this.src` is still the previous expression for a frame or
    // more after one is typed -- and this is reached by clicking a button, which
    // is exactly when that has just happened.  Swept from the frame it put the
    // OLD line on every frame, which on a fresh document looks like doing
    // nothing at all.
    //
    // The button also holds focus (`@mousedown.prevent`), so the field never
    // fires its own `change` on the way out and one gesture is one undo step
    // rather than two.
    sweep() {
      const src = this.$refs.eq?.value ?? this.src
      const at  = ['data', 'eq']

      this.setDoc(this.frames.map(() => ({kind: 'equation', src})), undefined,
        'sweep equation', [['set', at, src]], [['set', at, this.bag?.eq]])
    },


    // What a step would do, for the button that takes it
    stepTitle(what, desc) {return desc ? `${what} ${desc}` : what},


    // A press that must not take focus off the expression field, so the field
    // does not commit on its way out and the button reads what is typed rather
    // than what was last committed (see sweep)
    keepFocus(e) {e.preventDefault()},


    // The bar row's own transforms, driven through the view rather than copied
    // here: they act on the FRAME, so they belong beside the frame's other
    // controls, and 18px inside the grid was the wrong place for them (see
    // ui/barTools.js).  Read at click time -- a ref is not reactive, and the view
    // is only mounted with the frame editor up.
    onBarTool(t) {this.$refs.bars?.$refs.view?.[t.fn]?.()},


    setFrac(f) {this.frac = PAIR = f},


    // Ctrl-Z here steps the DOCUMENT's stack, not the project's, while the
    // editor has the keyboard -- the same claim the face editor makes on its
    // own box (see FaceEditor.onKeys).  A text field keeps its native undo.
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


    // A press anywhere in the editor claims the keyboard for it -- unless a
    // child already took it (the curve editor focuses itself for Delete) or a
    // field is being typed in, which focusing the root would blur mid-edit
    takeFocus(e) {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return
      if (!this.$el.contains(document.activeElement) ||
          document.activeElement == document.body)
        this.$el.focus()
    },
  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the document's own stack while the editor is
//- being worked in (see onKeys)
.frame-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  //- ONE toolbar, and it starts with UNDO (Joseph, 2026-09-02): what steps the
  //- work is the first thing on the bar, not the last, and it is the one pair
  //- that is there whatever is being edited.
  //-
  //- Then the host's own tools, then the document's, then whatever the VIEWS
  //- inside put on it -- the curve editor's snap and grid, a view's library pair
  //- (see ui/panelTools.js).  Nothing here knows what those are.
  //-
  //- Menus rather than rows of buttons: converting a frame and transforming a bar
  //- row are ACTIONS, and a toolbar of them reads as a row of modes.
  .fe-tools
    button.fe-step(:disabled="!hostUndoable", :title="undoTitle",
      @click="hostUndo")
      i.fa.fa-undo
    button.fe-step(:disabled="!hostRedoable", :title="redoTitle",
      @click="hostRedo")
      i.fa.fa-repeat

    span.fe-vrule

    slot(name="tools")

    template(v-if="!single")
      button.fe-btn(:class="{on: view == 'wave'}",
        title="The whole document", @click="view = 'wave'") Wave
      button.fe-btn(:class="{on: view == 'frame'}",
        title="Edit one frame", @click="view = 'frame'") Frame

    template(v-if="view == 'frame'")
      template(v-if="!single")
        span.fe-vrule

        DropMenu(icon="fa-plus", title="Add a frame after this one",
          :items="addMenu", @select="add")
        button.fe-step(:disabled="count < 2", title="Delete this frame",
          @click="del")
          i.fa.fa-times

      span.fe-vrule

      //- How this frame is authored, and what changing it costs: every switch is
      //- a conversion, so it is a menu and its entries say what they are
      DropMenu(:label="modeLabel", title="Convert this frame",
        :items="convertMenu", @select="convert")
      DropMenu(v-if="toolMenu.length", label="Curve",
        title="Transform this frame's harmonics", :items="toolMenu",
        @select="onBarTool")

      //- x is the input, -1..1; m is where this frame sits in the document
      template(v-if="kind == 'equation'")
        input.fe-eq(ref="eq", :value="src",
          title="An expression in x, and in m or i for where this frame sits",
          placeholder="tanh(3*x)", @change="setSrc($event.target.value)")
        //- Holds focus, so the field does not commit on its way out and the
        //- sweep is one undo step reading what is actually typed (see sweep)
        button.fe-btn(v-if="sweeps", title="Put this expression on every frame",
          @mousedown="keepFocus", @click="sweep") → all

    span.fe-vrule

    //- ...and whatever the views inside are offering
    PanelTools

  //- The picture.  Keyed, so switching genuinely replaces the view rather than
  //- patching one into the other: each holds a canvas, a measurement and a live
  //- subscription, and none of that survives being repurposed.  The frame plot is
  //- keyed by KIND as well, since a drawn frame is a different view.
  slot(v-if="view == 'wave'", name="wave")
    PanelView.fe-vis(key="wave", :el="over")

  //- ...and the frame's plot beside its bars, not above them.  A panel is wider
  //- than it is tall and both of these want height, so side by side is what fits
  //- in one -- and they are the same frame seen two ways, which is the pairing
  //- worth having on screen at once.  The split starts even and the divider says
  //- where it goes.
  .fe-pair(v-else)
    .fe-half(:style="{flexBasis: frac * 100 + '%'}")
      PanelView.fe-vis(:key="'frame-' + kind", :el="frameEl")
      //- Which frame, UNDER the plot it selects for: it is a position in a run
      //- of up to 256, and the number is on the plot already (see
      //- ui/FrameCurve.vue), so there is nothing to repeat here
      input.fe-slider(v-if="!single && 1 < count", type="range",
        min="0", :max="count - 1", step="1", :value="at",
        title="Which frame is being edited",
        @input="pick(+$event.target.value)")
    PanelDivider(axis="v", :frac="frac", @update:frac="setFrac")
    PanelView.fe-bars(ref="bars", :key="'bars-' + basis", :el="barsEl")
</template>


<style lang="stylus">
// `flex 1 0 auto` and NO `min-height: 0`, which together are the whole of why the
// panel scrolls properly.
//
// A flex item's default `min-height: auto` is what stops it being squeezed below
// its own content; setting it to 0 -- the usual incantation for a scrolling flex
// child -- let this shrink under the toolbar plus the editor's floor, and the
// overflow then painted straight over the controls BELOW it in the panel.  Not
// clipped and not scrolled: those rows are the panel's siblings, and a scrollbar
// on the panel does nothing about a child drawing outside itself.
//
// Held to its content instead, the panel's own content genuinely grows, so the
// panel's `overflow-y` scrolls ALL of it -- the editor and the control rows
// together, which is what a scrollbar there should mean.
.frame-editor
  display flex
  flex 1 0 auto
  flex-direction column
  min-width 0

  // Above everything, as the EQ and the Convolution Reverb put theirs.  One bar
  // and not two: a subtoolbar is 30px of height on a panel that is short far
  // more often than it is narrow.
  .fe-tools
    flex none
    display flex
    align-items center
    gap 6px
    padding 6px 10px
    background #111
    border-bottom 1px solid #333
    flex-wrap wrap

  // Which frame, under the picture.  Full width, because that is what a position
  // in a run of 256 reads as -- and flat, so it does not look like a control that
  // changes the sound.
  .fe-slider
    flex none
    width 100%
    margin 0
    height 14px
    background #141414
    border-top 1px solid #333
    accent-color #00ccff

  .fe-btn, .fe-step
    flex none
    background #2e2e2e
    color #ccc
    border 1px solid #444
    border-radius 3px
    padding 3px 10px
    font-size 13px
    cursor pointer

    &:hover
      background #3a3a3a

    // The mode a frame is in, and the picture that is up
    &.on
      background #10242c
      border-color #00ccff
      color #9ef

    &:disabled
      opacity 0.35
      cursor default
      background #2e2e2e

  .fe-step
    padding 3px 7px

  // The expression, which is the frame's whole description in that mode
  .fe-eq
    flex 1 1 auto
    min-width 120px
    max-width 340px
    background #1a1a1a
    color #9ef
    border 1px solid #444
    border-radius 3px
    padding 3px 7px
    font-family monospace
    font-size 12px

  .fe-vrule
    flex none
    width 1px
    align-self stretch
    min-height 16px
    background #333

  // The frame's plot and its bars, side by side and even to start with: both
  // want height and a panel has more width than height, so stacking them cost
  // twice the vertical for no reason.  The DIVIDER says how the width splits
  // (Joseph, 2026-09-02).
  //
  // No width test any more, and that is worth saying: the row used to wrap, and
  // then to stack, because a bar grid drew a read-only thumbnail until its box
  // cleared 560 x 150 -- so half of a narrow panel silently stopped being an
  // editor.  A widget's mode comes from WHERE it is drawn now, and in a panel it
  // is the editor at any width (see ui/elBox.js).
  //
  // Both panes SHRINK from the split (`1 1` and never `0 0`), so dragging the
  // divider can only make one of them narrow -- never push the other out of the
  // panel with no scrollbar to reach it.
  .fe-pair
    flex 1 0 auto
    display flex
    align-items stretch
    min-height 200px
    min-width 0

    .fe-half
      display flex
      flex-direction column
      flex 0 1 auto
      min-width 0

      > .fe-vis
        flex 1 1 auto
        min-width 0
        min-height 200px

    > .fe-bars
      flex 1 1 0
      min-width 0
      min-height 200px

  .fe-vis
    flex 1 1 200px
    min-height 200px
    min-width 0
</style>
