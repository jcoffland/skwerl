<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import PanelView    from './PanelView.vue'
import PanelTools   from './PanelTools.vue'
import PanelSteps   from './PanelSteps.vue'
import DropMenu     from '../components/DropMenu.vue'
import Select       from '../components/Select.vue'
import PanelDivider from '../components/PanelDivider.vue'
import {makeTools}  from './panelTools.js'
import BAR_TOOLS    from './barTools.js'
import editorKeys   from './editorKeys.js'
import docEditor    from './docEditor.js'
import editHost     from './editHost.js'
import {gestureSnap, gestureInverse, restoreOps} from './gestureSnap.js'
import Patch        from '../engine/Patch.js'
import {compile}    from '../algo/expr.js'
import {compFam}    from './voiceColor.js'
import {elPort, elData} from '../components/uiElement.js'
import {docOf, frameOf, asKind, posOf,
  MAX_FRAMES, DEF_SRC, KINDS, KIND_LABEL} from '../engine/frameDoc.js'
import {BASES, BASIS_LABEL, basisOf} from '../algo/harmBasis.js'
import {frameLevelOp} from '../engine/MediaResolve.js'
import {pubState} from '../engine/CompoundMap.js'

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

// A mode as one key, the bars' basis in it, and the glyph that names it
const keyOf      = m => m.kind == 'harm' ? `harm:${m.basis}` : m.kind
const MODE_ICONS = {'harm:cheb': 'bar-chart', 'harm:four': 'signal',
  equation: 'superscript', spline: 'pencil', raw: 'file-audio-o'}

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
// scope of its own: twenty edits here are twenty steps in it and one from the
// grid (see ui/docEditor.js).


export default {
  name:       'FrameEditor',
  mixins:     [editorKeys, docEditor],
  components: {PanelView, PanelTools, PanelSteps, DropMenu, Select,
    PanelDivider},
  inject:     {editHost: {default: null}, panelHost: {default: null}},
  emits:      ['edited', 'update:editing'],

  // The views ask rather than naming `$root.command`, and what answers is either
  // an editor that owns the document outright (the library's) or this, which owns
  // the in-patch one (see ui/editHost.js).
  //
  // And this ONE toolbar is where the views inside put their own tools -- the
  // curve editor's snap and grid, a view's library pair -- so there is one bar
  // whatever is being edited in it (see ui/panelTools.js).
  //
  // ...and whether the host owns the file, in which case a view brings no Open
  // and Save of its own (see ui/frameMedia.js, the `file` slot); and the bar
  // rows' sweep, one toggle on this bar for both kinds of bars (see
  // ui/BarGrid.vue, ui/HarmonicsEditor.vue)
  provide() {
    return {editHost: this, panelTools: this.bar,
      fileHosted: !!this.$slots.file, barSweep: () => this.sweeping}
  },


  props: {
    // A document that can only ever have ONE frame, which is what a Curve and a
    // Map are: no waterfall to switch to, nothing to add and nothing to step
    // through, so none of that is offered.
    single: {type: Boolean, default: false},

    // Whether its frames are being EDITED -- the frame view and its tools -- or
    // the whole document is on show, which is all it does otherwise.  The
    // pencil says which.  A host that has something to start and end with it
    // (the Wavetable panel, which turns a .wav table into frames first, see
    // panels/Wavetable.vue) holds it here and is asked by `update:editing`;
    // left null the pencil is this editor's own switch, and nothing hangs on
    // it.
    editing: {type: Boolean, default: null},
  },


  // `view` is which picture is up, `frac` the frame/bars split, and `sel` a
  // frame selection applied locally while its commit is still in flight (see
  // pick).  Panel state rather than the document's: none of it decides anything
  // about the shapes and none of it belongs on an undo stack.
  data() {
    return {view: this.single || this.editing ? 'frame' : 'wave', sel: null,
      frac: PAIR, sweeping: false}
  },


  // Not reactive: a frame selection still on its way (see pick), and what the
  // document was before the gesture in progress (see ui/gestureSnap.js).  The
  // visit is `docEditor`'s.
  created() {this._pickT = this._snap = null},


  watch: {
    // The committed frame caught up -- or something else moved it, an undo most
    // of all -- so the local override lets go (see pick)
    bagFrame() {if (!this._pickT) this.sel = null},

    editing(on) {if (on != null) this.view = on ? 'frame' : 'wave'},
  },




  computed: {
    // The toolbar the views inside put their tools on.  A computed because
    // `provide` reads it and that runs before `created`, and cached because
    // nothing reactive is in it (see ui/kinds/curve/CurveCanvas.vue, which does the same).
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
      return name != undefined && pubState(this.comp, name)?.data
        ? name : undefined
    },


    // What an edit NAMES to land on that bag.  Undefined on a class component,
    // where both graphs ignore a port and patch the component's own config
    // (see CompGraphHistory._editTarget and AudioGraph.onEdit) -- so the port
    // and the bag are one decision and cannot disagree.
    port() {return this.bagState},


    root() {
      return this.bagState ? pubState(this.comp, this.bagState).data
        : this.comp?.data
    },


    // ...and the document in it: the bag itself, or where it holds BANKS the
    // bank on show's (see docs/Face_Banks.md) -- which is where an edit goes
    // and where an element finds it
    shown() {
      const n = this.root?.banks?.length ?? 1
      return Math.min(n - 1, Math.max(0, this.root?.bank | 0))
    },

    bag()   {return this.root?.banks ? this.root.banks[this.shown] : this.root},
    elAt()  {return this.root?.banks ? ['banks', this.shown] : []},
    docAt() {return ['data', ...this.elAt]},

    bagFrame() {return this.bag?.frame},


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // Whoever owns the scope owns the step, which is the rule the whole app
    // follows (see App.undo).  In a patch that is THIS.
    docDesc() {return 'edit curves'},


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
    // The component's phosphor, onto every entry this builds: the panel is the
    // same component the face is, so it is drawn in the same family (see
    // ui/voiceColor.js)
    fam() {return compFam(this.comp)},


    over() {
      return {ui: 'framedoc', state: this.bagState,
        data: [...this.elAt, 'frames'], hue: this.fam}
    },

    barsEl() {
      return {state: this.bagState ?? 'harm', hue: this.fam,
        ui: BARS[this.basis] ?? BARS.cheb,
        data: [...this.elAt, 'frames', this.at]}
    },

    // The plot of the frame being edited, which is the one entry here that is
    // not a constant: a DRAWN frame is edited in place, and every other kind is
    // drawn from its description and read-only (see ui/FrameSpline.vue).
    frameEl() {
      return {ui: FRAME[this.kind] ?? 'framecurve', state: this.bagState,
        data: [...this.elAt, 'frames', this.at], hue: this.fam}
    },

    // The bar row's transforms, as a MENU: they are seven things that act on the
    // frame, and seven buttons on a toolbar read as seven modes.  Closed forms in
    // the Chebyshev coefficients, so they are offered in that basis only (see
    // ui/barTools.js).
    // The modes as the tool menu has its tools: a glyph each, named in the list
    // (Joseph, 2026-10-01).  Picking one is a conversion, as it always was.
    modeKey() {return keyOf(this)},

    // The choices, and samples where the frame IS samples: nothing converts to them (see
    // `modes`), but a frame from a .wav is one, and the menu showed nothing at
    // all for it (Joseph, 2026-10-01)
    modeSel() {
      const list = this.kind != 'raw' ? this.modes
        : [...this.modes, {kind: 'raw', label: KIND_LABEL.raw}]
      const by   = f => Object.fromEntries(list.map(m => [keyOf(m), f(m)]))

      return {choices: list.map(keyOf), labels: by(m => m.label),
        icons: by(m => MODE_ICONS[keyOf(m)] ?? 'circle-o')}
    },

    // Only beside what HAS bars to show: a drawn frame and an expression are
    // their curve, and the bars beside them were a Chebyshev reading of it
    hasBars() {return this.kind == 'harm'},

    toolMenu() {
      if (this.kind != 'harm') return []

      return BAR_TOOLS.filter(t => this.basis == 'cheb' || !t.cheb)
        .map(t => t.sep ? {type: 'separator'}
          : {label: t.name, glyph: t.label, fn: t.fn})
    },


  },


  methods: {
    // The pencil: the host's to decide where it holds `editing`, this editor's
    // own view otherwise
    toggleEdit() {
      if (this.editing != null) this.$emit('update:editing', !this.editing)
      else this.view = this.view == 'frame' ? 'wave' : 'frame'
    },


    // --- the visit (see ui/docEditor.js) -------------------------------------
    // A frame selection still on its way commits now: closing must not lose
    // where the slider was left
    docFlush() {
      if (!this._pickT) return
      clearTimeout(this._pickT)
      this._pickT = null
      if (this.sel != null)
        this.hostSet([['set', [...this.docAt, 'frame'], this.at]])
    },


    // Every change to the document, and word of it to the host: the Wavetable
    // panel commits the table it took up with the first one (see
    // panels/Wavetable.vue).  The inverse a view built has the values it read
    // too late put right from before the gesture (see ui/gestureSnap.js); the
    // commit ends the gesture, so the snapshot goes with it.
    hostEdit(patch, inverse, desc) {
      editHost.methods.hostEdit.call(this, patch,
        gestureInverse(inverse, this._snap), desc)
      this._snap = null
      this.$emit('edited')
    },


    // The live shape a drag makes on its way, heard by the worker and drawn by
    // every view of the document.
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
      const next = {data: this.withDoc({...this.bag, frames})}
      Patch.apply(next, patch)

      const list = this.docIn(next.data).frames ?? frames
      const ops  = [...patch,
        frameLevelOp(list[this.at], this.at, list.length)]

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
      //
      // Which is what the commit's inverse has to be rescued from: this moves
      // the document under the view that is about to read it for one (see
      // `hostEdit` and ui/gestureSnap.js).
      if (!this.root) return

      this._snap ??= gestureSnap({data: this.root})
      Patch.apply({data: this.root}, patch)
    },


    // The bag with `doc` as its document, and the document in a bag
    withDoc(doc) {
      const r = this.root
      return r?.banks ? {...r, banks: r.banks.map((b, i) =>
        i == this.shown ? doc : b)} : doc
    },

    docIn(data) {return data?.banks ? data.banks[this.shown] : data},


    // A gesture abandoned (Esc): the previews moved the document itself, so the
    // view's own put-back sends the shape it was dragging.  The document goes
    // back to what it was before the gesture, here and on the worker, through
    // the same path a preview takes -- which is what snapshots, so it is cleared
    // after.
    hostCancel() {
      if (this.editHost) return this.editHost.hostCancel?.()

      const snap = this._snap?.data
      if (!snap || !this.root) return

      this.hostPreview(restoreOps(snap, this.root, ['data']))
      this._snap = null
    },


    // One frame in or out, over the list as `docOf` reads it -- laid down first
    // where the bag holds none yet -- undone by the whole list it was.  Frame
    // `at` goes on show, which is a setting and not part of the step, as
    // picking one is (see pick).
    setDoc(op, at, desc) {
      const was = JSON.parse(JSON.stringify(this.frames))
      const lay = this.bag?.frames?.length ? []
        : [['set', [...this.docAt, 'frames'], was]]

      this.hostEdit([...lay, op], [['set', [...this.docAt, 'frames'], was]],
        desc)
      this.hostSet([['set', [...this.docAt, 'frame'], at]])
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
        this.hostSet([['set', [...this.docAt, 'frame'], this.sel]])
      }, 150)
    },


    // A frame added is a COPY of the one before it unless a kind was asked for,
    // which is what the menu is: under a scanning index a blank frame is a hole
    // the sweep falls into, so a copy is the sensible default and anything else
    // is a choice.
    add(item) {
      if (this.full) return

      const made = item?.kind
        ? asKind(this.frame, item.kind, this.pos,
          this.bag?.eq || DEF_SRC, item.basis, this.at)
        : this.frame
      const at   = this.at + 1

      this.setDoc(['ins', [...this.docAt, 'frames', at], frameOf(made)], at,
        item?.kind ? `add ${item.label} frame` : 'add frame')
    },


    del() {
      if (this.count < 2) return
      this.setDoc(['del', [...this.docAt, 'frames', this.at]],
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
      const at = [...this.docAt, 'frames', this.at]

      // The basis is remembered on the document as well, for the same reason the
      // expression is: a frame converted to bars later lands in the one being
      // worked in.
      this.hostEdit(
        [['set', at, asKind(this.frame, kind, this.pos, eq, basis, this.at)],
          ['set', [...this.docAt, 'basis'], basis]],
        [['set', at, JSON.parse(JSON.stringify(this.frame))],
          ['set', [...this.docAt, 'basis'], this.bag?.basis]],
        `curve to ${item.label}`)
    },


    // Whether an expression can be read at all, and what is wrong with it where
    // it cannot.  The renderer falls back to the identity on a line it could not
    // parse (see engine/frameDoc.compiled), so without this a typo silently
    // flattens the curve and nothing says why.  The parser's own message names
    // what it could not read and where.
    //
    // A CLEARED field is not a mistake and says nothing: emptying it is how the
    // line is thrown away, and the parser's "Unexpected end at 1" is no answer
    // to that (Joseph, 2026-09-14).
    checkSrc(src) {
      if (!String(src ?? '').trim()) return true

      try {
        compile(src)
        return true

      } catch (e) {
        this.$root.message(`Bad expression: ${e.message}`)
        return false
      }
    },


    // The expression, typed.  Remembered on the document as well, so a frame
    // switched to expression mode later starts from what was last written rather
    // than from the class default.  One that does not parse is not committed:
    // the field keeps what was typed, so it can be fixed rather than retyped.
    setSrc(src) {
      if (src == this.src || !this.checkSrc(src)) return

      const at  = [...this.docAt, 'frames', this.at]
      const was = JSON.parse(JSON.stringify(this.frame))

      this.hostEdit(
        [['set', at, {kind: 'equation', src}],
          ['set', [...this.docAt, 'eq'], src]],
        [['set', at, was], ['set', [...this.docAt, 'eq'], this.bag?.eq ?? '']],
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
      const src  = this.$refs.eq?.value ?? this.src
      const at   = [...this.docAt, 'eq']
      const list = [...this.docAt, 'frames']
      if (!this.checkSrc(src)) return

      this.hostEdit(
        [['set', list, this.frames.map(() => ({kind: 'equation', src}))],
          ['set', at, src]],
        [['set', list, JSON.parse(JSON.stringify(this.frames))],
          ['set', at, this.bag?.eq]], 'sweep equation')
    },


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


    convertTo(key) {this.convert(this.modes.find(m => keyOf(m) == key))},


    setFrac(f) {this.frac = PAIR = f},


  },
}
</script>


<template lang="pug">
//- Focusable, so Ctrl-Z steps the document's own changes while the editor is
//- being worked in (see ui/editorKeys.js)
.frame-editor(tabindex="-1", @keydown="onKeys", @pointerdown="takeFocus")
  //- ONE toolbar, and it opens with the run every panel toolbar opens with:
  //- Open and Save, then Undo and Redo (Joseph, 2026-09-03).  The file pair here
  //- is whatever the VIEW inside brought -- a curve's library, a spline frame's
  //- -- since only the view knows what its shapes are (see ui/panelTools.js,
  //- which reserves the leading slot for exactly this).
  //-
  //- Then the host's own tools, then the document's, then the rest of what the
  //- views put on it: the curve editor's snap and grid, its zoom.
  //-
  //- Menus rather than rows of buttons: converting a frame and transforming a bar
  //- row are ACTIONS, and a toolbar of them reads as a row of modes.
  .fe-tools.panel-bar(v-help)
    //- Open and Save, and nothing else may go here: the host's, where the host
    //- owns the file (an oscillator's table, a library document), and otherwise
    //- whatever the VIEW inside brought -- only the view knows what its shapes
    //- are (see ui/panelTools.js, which reserves the same slot for it).
    slot(name="file")
    PanelTools(lead)
    //- Not while the host holds editing OFF: nothing here edits then, so there
    //- is nothing to step (see panels/Wavetable.vue)
    template(v-if="editing !== false")
      PanelSteps(:undoable="hostUndoable", :redoable="hostRedoable",
        :undoDesc="hostUndoDesc", :redoDesc="hostRedoDesc",
        @undo="hostUndo", @redo="hostRedo")

      span.pb-rule

    slot(name="tools")

    //- Not where the host holds editing ON: that editor IS the edit, with its own
    //- way out (see components/WaveDocEditor.vue)
    button(v-if="!single && editing !== true", v-help="'tool.edit'",
      :class="{on: view == 'frame'}",
      :title="view == 'frame' ? 'Cancel editing' : 'Edit the frames'",
      @click="toggleEdit")
      i.fa.fa-pencil

    template(v-if="view == 'frame'")
      //- One rule after Undo and Redo, and a second only where the frame's own
      //- run comes first -- with one frame there is none, and two rules met
      //- (Joseph, 2026-10-01)
      template(v-if="!single")
        DropMenu(v-help="'tool.add'", icon="fa-plus",
          title="Add a frame after this one",
          :items="addMenu", @select="add")
        button(v-help="'tool.del'", :disabled="count < 2",
          title="Delete this frame", @click="del")
          i.fa.fa-trash

        span.pb-rule

      //- How this frame is authored, as the tool menu picks a tool.  Every
      //- switch is a CONVERSION, and its entries say what they become.
      Select.fe-mode(v-help="'tool.convert'", :modelValue="modeKey",
        :choices="modeSel.choices", :labels="modeSel.labels",
        :icons="modeSel.icons", iconOnly,
        :title="`${modeLabel} -- convert this frame`",
        @update:modelValue="convertTo")

      //- A drag across the bars sets every one it crosses; off, it holds to
      //- the one it started on
      button(v-if="hasBars", v-help="'tool.sweep-bars'",
        :class="{on: sweeping}", @click="sweeping = !sweeping",
        title="Sweep: a drag sets every bar it crosses")
        BrushCleaningIcon(:size="14")

      //- The harmonics' own transforms, a button each and not a menu: there
      //- are seven, and each is one press (Joseph, 2026-10-01)
      template(v-if="toolMenu.length")
        span.pb-rule
        template(v-for="(t, i) in toolMenu", :key="i")
          span.pb-rule(v-if="t.type == 'separator'")
          button.fe-op(v-else, v-help="'tool.curve'", :title="t.label",
            @click="onBarTool(t)") {{t.glyph}}

      //- x is the input, -1..1; m is where this frame sits in the document
      template(v-if="kind == 'equation'")
        input.fe-eq(v-help="'part.equation'", ref="eq", :value="src",
          title="An expression in x, and in m or i for where this frame sits",
          placeholder="tanh(3*x)", @change="setSrc($event.target.value)")
        //- Holds focus, so the field does not commit on its way out and the
        //- sweep is one undo step reading what is actually typed (see sweep)
        button.fe-btn(v-if="sweeps", v-help="'tool.sweep'",
          title="Put this expression on every frame",
          @mousedown="keepFocus", @click="sweep") → all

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
    .fe-half(:style="{flexBasis: hasBars ? frac * 100 + '%' : '100%'}")
      PanelView.fe-vis(:key="'frame-' + kind", :el="frameEl")
      //- Which frame, UNDER the plot it selects for: it is a position in a run
      //- of up to 256, and the number is on the plot already (see
      //- ui/FrameCurve.vue), so there is nothing to repeat here
      input.fe-slider(v-if="!single && 1 < count", v-help="'part.pick'",
        type="range", min="0", :max="count - 1", step="1", :value="at",
        title="Which frame is being edited",
        @input="pick(+$event.target.value)")
    template(v-if="hasBars")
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
  outline none                    // focused for Ctrl-Z, not to be drawn round

  // Above everything, as the EQ and the Convolution Reverb put theirs.  One bar
  // and not two: a subtoolbar is 30px of height on a panel that is short far
  // more often than it is narrow.
  // Its own layout; the buttons on it are the bar's (see `.panel-bar`)
  .fe-tools
    gap 6px
    padding 6px 10px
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

  // The look is the bar's -- one for every panel toolbar in the app (see
  // `.panel-bar` in src/base.styl).  `fe-btn` is a WORD rather than a glyph, so
  // it takes the room a word needs; `.on` is the mode a frame is in and the
  // picture that is up, and the bar draws that.
  .fe-btn
    padding-left 10px
    padding-right 10px

  // The expression, which is the frame's whole description in that mode
  .fe-eq
    flex 1 1 auto
    min-width 200px
    max-width 340px
    background #1a1a1a
    color #9ef
    border 1px solid #444
    border-radius 3px
    padding 3px 7px
    font-family monospace
    font-size 12px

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
  // 80px is the floor for a picture in here, and the same for all of them: a
  // document, a frame and its bars are the same kind of thing to look at.  The
  // same 80 every other panel picture takes (see PanelStack, panels/EQ.vue).
  .fe-pair
    flex 1 0 auto
    display flex
    align-items stretch
    min-height 80px
    min-width 0

    .fe-half
      display flex
      flex-direction column
      flex 0 1 auto
      min-width 0

      > .fe-vis
        flex 1 1 auto
        min-width 0
        min-height 80px

    > .fe-bars
      flex 1 1 0
      min-width 0
      min-height 80px

  // The WHOLE document, on its own: no floor at all, so the panel is whatever
  // height it is dragged to and the picture goes with it.  A floor here is
  // what forced a scrollbar -- 120px of picture under 47px of toolbar meant a
  // wavetable panel could not be shorter than 167px, whatever the divider said
  // (Joseph, 2026-09-10).
  //
  // The PAIR above keeps its floor: two plots and a divider between them stop
  // being usable long before one picture does.
  .fe-vis
    flex 1 1 80px
    min-height 80px
    min-width 0
</style>
