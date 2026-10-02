# Wavetable Editor

> **Superseded for the Wavetable (2026-09-27):** an oscillator holds a reference to its table and edits it in a session on the file -- see docs/Wavetable_Refs.md.  What follows about taking a table up into the patch now describes Harmonic Distortion only.


A plan, **and all of it is built** -- the document, the shared editor, both
harmonic bases, the oscillator holding a document, Bezier handles, Curve as a
consumer, and the per-frame pyramid that makes a drag on an oscillator's frame
audible as it is made.  See **What exists today** and **Build order**, at the
end.

The subject is one document format and one editor for every shape in the app: a
distortion's transfer curve, a wavetable oscillator's frames, a Curve, a Map, an
Automation lane.  They are the same object seen through different
interpretations, and the reason they can share a format is arithmetic rather
than convenience (see **Why they are the same thing**).


## The document

N frames, 1 to 256 -- 256 because that is the most any wavetable in
`media/wavetables` holds, which is Serum's standard.  Each frame carries
**exactly one authoring description**:

```js
{
  frames: [
    {kind: 'harm',  basis: 'cheb', amps: [...], phases: [...]},
    {kind: 'equation', src: 'tanh(3*x)'},
    {kind: 'raw',   data: '<base64 int16>'},
    {kind: 'spline', points: [{t, v, c}]},
  ],
  points: [...],        // derived, for readers that only know curves
}
```

Switching a frame's mode REPLACES its description; it does not layer on top of
it.  That is model **(A)**, and it was chosen over the alternative:

 - **(A) modes are alternative sources.**  One description per frame.  Undo
   carries whole descriptions, which are small.  The cost: tweaking a captured
   or drawn shape's harmonics means converting it to harmonics first, which is
   the lossy 32-term projection -- so the corners that made the capture worth
   having are lost.
 - **(B) modes are layers** -- a base plus an ordered list of RELATIVE ops
   (`f += delta * T_k(x)`), which makes capture-then-tweak exact.  The price is
   order dependence, and every op having to compose with whatever came before
   it.  Deferred, not rejected; (A) does not preclude it.

`basis` on a harmonic frame is provenance: it is what lets those bars be
re-opened and re-edited.  It is not what the editor DISPLAYS -- a view can show
either basis of any frame by analyzing it (see **The two layers**).


### Raw frames are inline

No references into other wavetable files.  A missing *library* at least
announces itself -- `expandRefs` marks it `_missing` and the component draws as
*Missing lib / name* -- but a **frame index** into another file has no such
failure: edit that file to hold a different number of frames and every reference
silently points at a different waveform.  Not missing, wrong, with nothing on
screen to say so.

And a frame captured from a running graph has no file to point at, so the format
has to carry samples inline regardless.  Once it can, referencing is
complication with no upside.

Encoded base64 int16 -- about 5.5KB a frame, against 10.9KB for float32.  -96dB
on a *shape* is inaudible, it halves what a project carries, and it is the same
reasoning the page store already uses (see Long_Clips.md).


### The file says what the shape IS, never how it is used

No `blend`, no `scan`, no morph position, no index, no length.  The same rule
the curve kind already follows (`engine/mediaSave.js`): *"A Curve component's
shape is one cycle of whatever its time base says, so the length is the patch's
business and not the file's."*

Which is also what makes one file neutral between consumers: the oscillator
reads the frames as wavetable positions, the distortion reads them as lanes, and
neither reading is written down anywhere.

The store is **`.skwerl-wt`** -- `{wt: 1, frames: [...]}` and nothing else, so a
file is read back through the same `docOf` gate that `config.data` goes through.
A preview waterfalls the frames and says how many there are and what they were
authored as, which is what a table's sample count cannot
(`mediaPreview.wtPreview`).

It is **not a media kind of its own**: it lives under `wavetable` beside the .wav
tables, because they are the same thing to go looking for.  One bucket, two
extensions, and a READER tells them apart -- `MediaRegistry.isWaveDoc`, on the
path and never on the kind.  That is what makes the library show them together,
and what makes every path that already handled a wavetable handle a document with
one branch instead of a second kind's worth of plumbing.

`.wav` is **import and export only** -- Serum interop (`engine/wtWave.js`).
Never the store: a .wav can only hold samples, so saving into one throws away
every description and the `3` in `tanh(3*x)` can never be edited again.  That is
the whole reason `wt` is a kind of its own beside `wavetable`.  An imported .wav
becomes one `raw` frame per frame in the table -- which is what that mode is FOR,
since a wavetable's harmonics run well past the 32 a bar row holds.

And those are the only two.  There is no `.skwerl-dist`: a setting names ports,
so a file of one would be portable nowhere, and the shapes are the part worth
moving between patches.  The built-in presets stay, as a module
(`engine/distPresets.js` over `engine/distSetting.js`).

### What makes an oscillator accept one

`MediaResolve.decode`, and nothing else.  A wavetable travels as its URI and the
resolver is what turns one into a table, so a document `src` is one branch there:
`new WaveTable(docSamples(json), RAW_SIZE)` where a .wav is `fromWav`.  Drop,
browse and load all went through that already, so all three worked at once.

### ...and what makes it HOLD one

A second branch in the same place, and the difference between the two is the
whole point:

 - **referenced** -- `data.src`, a library path.  The samples are fetched and
   never enter the project, which is what keeps a 1.4MB table out of the undo
   history and out of localStorage.  Not editable: there is nothing in the patch
   to edit.
 - **held** -- `data.frames`, the descriptions themselves.  Editable, undoable,
   saveable, and the patch carries them.  `frames` wins over `src`, since a
   component asked to edit its frames is no longer playing the file they came
   from.

**There is no edit MODE**, though, and that was worth getting to: an edit pencil
on the table meant a state to enter, a state to cancel, and a decision to make
before anything could be dragged.  So the oscillator's panel IS the editor, and
opening it takes up whatever is playing -- a library file, an embedded copy, or
the built-in default, which is four frames.

Taking up is TRANSIENT (`begin-transient`, as an inner edit is), so entering
leaves no undo step and no trace: close the panel untouched and the reference goes
back.  The first real edit is what commits, as one entry, on the way out -- and
that entry carries the reference's own restoration in `FrameEditor`'s `exit` ops,
so one undo gives the file back rather than leaving the frames inline.

What it costs, stated: a 256-frame table taken up is a megabyte of base64 held
while the panel is open, and committed if anything is edited.  A document authored
from bars, an expression or a drawn shape is a few kilobytes, and that is the case
this is FOR.

Two things had to be answered to make it work:

 - **How the resolver notices.**  `wanted` compares a content key, and a
   256-frame document is over a megabyte of JSON per command -- so the key is
   `frameDoc.docKey`, a fingerprint that walks the descriptions and memoizes long
   payloads by the string itself (a JS engine caches a string's hash code, so the
   Map lookup never re-reads the bytes).  The same fingerprint the editor's
   history is stamped with.
 - **What a live edit costs.**  A whole pyramid is an FFT per level per frame:
   for a 256-frame document, 47ms of transforms behind 112ms of rendering the
   descriptions.  So a whole one rides the COMMIT, and a preview sends the ONE
   frame it changed -- 0.74ms, measured -- which the audio side splices into the
   pyramid it is already playing.  That is what makes a drag audible instead of
   landing on release (see **The per-frame pyramid**).

`points` is written alongside as a derived polyline -- frame 0, fitted to the
fewest handles that describe it -- so a reader that only understands curves still
gets a usable shape out of the file.  Written and never trusted: `docOf` ignores
it and the frames stay the truth, so a hand-edited one cannot make a document read
as a shape it is not.

Nothing in this build reads it yet.  It is a FILE guarantee rather than a feature:
files outlive the build that wrote them, and the reader side belongs with stage 4,
where Curve, Map and Automation become one-frame consumers.


## The two layers

| | the editor's subject | what a consumer builds |
|---|---|---|
| **document** | N frames, one description each | -- |
| **distortion** | -- | a Chebyshev LUT over `x` in -1..1, read by signal amplitude, oversampled |
| **oscillator** | -- | a band-limited pyramid over phase, read by the phase increment |

Same samples, two interpretations, and neither belongs in the file.  A simple
curve is a one-frame wavetable, so Curve, Map and Automation become one-frame
consumers.  Automation's `bars` length stays in the patch, by the rule above.


## Why they are the same thing

`T_k(cos t) = cos kt`.  Substitute `x = cos t` and a transfer curve becomes a
single-cycle waveform in `t` whose Fourier coefficients are exactly the
Chebyshev bars.  So the bar editor IS a single-cycle harmonic editor and
morphing frames IS wavetable position.

Three consequences worth keeping:

 - **A function of `x` covers only a HALF cycle of `t`**; the other half is its
   mirror, and mirroring forces evenness, which forces **cosine only**.  That is
   why a transfer curve has no phase row and `Harmonics` does.
 - **The sine half of the basis is hysteresis.**  A `sin(kt)` term makes the two
   half-cycles differ, which in x-terms means a different y on the way up than
   on the way down -- a loop, not a function.  So a memoryless curve is the
   cosine half, and a loop needs the sine half.  Which opens an option we have
   not taken: author the loop as sine bars instead of running Jiles-Atherton.
   Cheaper than RK4 and directly editable; what it loses is that a real
   material's loop changes shape with level and rate.
 - **Uniform in phase is NOT uniform in x.**  The two differ by `1/sqrt(1-x^2)`,
   so uniform-in-phase samples bunch at `x = +/-1` and thin out in the middle --
   backwards for a distortion, which wants resolution at the knee.  Store
   uniform in the axis the shape is drawn on, and let each consumer read it the
   way it means.


### Which axis a Fourier frame is on

**Settled and built** (Joseph, 2026-09-02), because it fixes what a stored number
MEANS.

The axis is the shape's domain and nothing more: `n` samples, uniform, over
-1..1.  A consumer maps it -- the distortion reads position as `x`, the
oscillator reads it as phase -- and the oscillator's map is **linear**
(`docSamples` hands a `WaveTable` the rendered frames as a cycle).  It has to
be: an imported `.wav` frame IS samples uniform in phase, and reading those
through `x = cos t` would mangle every table Serum ever wrote.

Which means `T_k(cos t) = cos kt` is the reason a bar editor is a harmonic
editor, and not a numerical identity between the two readings.  A `cheb` frame
read as a waveform is the polynomial `T_k(2u - 1)`, not `cos k t`.

So a Fourier frame is `sum a_k cos(2 pi k u + p_k)` over the axis -- exactly what
a `.wav` frame already is -- and there the phase row means something.  Which puts
the two bases where they belong: **Chebyshev is the natural mode for a transfer
curve, Fourier for a wavetable frame**, both on one axis, with `basis` saying
which and neither reading written down.

Two things follow.  A `four` frame read by a distortion is a waveform used as a
transfer curve, and a `cheb` frame read by an oscillator is a polynomial used as
a waveform: both well-defined, both odd, and neither is the format's business.
And converting between bases goes through the RENDERED shape, like every other
conversion in model (A) -- so it is lossy in the same way and for the same
reason.

The alternative -- storing a Fourier frame uniform in `t` and a Chebyshev frame
uniform in `x`, so that the identity holds numerically -- makes the axis mean two
different things depending on a field, which every consumer would then have to
read.  That is the thing this format exists not to do.


## No strips

`strips` exists because a component's ports and face elements grow with the
count.  A frame needs neither -- and that removes the per-frame `level` ports,
which were the only thing justifying `blend`'s modulated weights and `series`'s
stage gains.

Series turns out not to need them: **a frame's curve already carries its own
amplitude** (the bars are not normalized, unlike `Harmonics`), so a stage's
drive bakes into its curve and `f2(f1(x))` gets its inter-stage gain from
whatever `f1` outputs.

So the port surface collapses to **one `index`** -- the same name Wavetable
uses, which is the unification made visible:

 - `blend` disappears.  A static mix is one authored frame; a moving mix is what
   `index` does between two.  This is not a simplification for its own sake:
   rendering is LINEAR in the coefficients, so any parallel combination of
   frames is itself a single point in the same space, reachable by editing one
   frame's bars.  Composition is the exception -- chaining two 32-harmonic
   curves gives up to 1024 harmonics, which no single frame can hold.
 - `series` chains the frames with no per-stage ports.  What is lost is
   modulating one stage's drive; put it on the global `drive`, or chain two
   components and pay for two oversamplers.
 - No `grow`, so the face is a fixed size.  Which also fixes the awkward layout
   the current build has, since that awkwardness was entirely the growing axis.


## The editor

Two views, and ONE of them up at a time:

 - **`Wave`**, uneditable: the whole document as a waterfall.
 - **`Frame`**: one frame at whatever mode it is in, with its bars beneath.

Not side by side.  A frame editor wants the width for its bars and the height for
its plot, and a waterfall of 256 frames wants both as well; two at once left
neither legible.  A switch in the toolbar says which.

The frame's own two halves ARE side by side, though -- the plot beside its bars,
not above them -- because both want height and a panel has more width than height.
Evenly, with a `PanelDivider` between them.  That layout used to WRAP, and the
wrap was load-bearing: a bar grid drew a read-only thumbnail until its box
cleared 560 x 150, so half of a narrow panel silently turned the editor into a
picture of one.  A widget's mode comes from where it is drawn now -- in a panel
it is the editor at any width -- so the split is free to be a split (see
`ui/elBox.js`).

**One toolbar, everything left-aligned.**  Not two bars: a subtoolbar is 30px of
height on a panel that is short far more often than it is narrow.  Undo and redo
come FIRST -- they are the one pair that is there whatever is being edited -- then
what belongs to the whole document, then the frame being worked on, then whatever
the VIEWS inside put there: the curve editor's snap and grid, a view's library
pair.  That last part is a mechanism rather than wiring, because the same view
appears in several places and its tools belong to it (`ui/panelTools.js`): the
host provides a registry and renders it, the view fills it and withdraws its
entries when it goes, and neither end names the other.  Three hosts provide one
-- the frame editor, the generic `PanelStack` (which is what gives a Map's panel
a toolbar at all, having no file of its own) and the curve editor, for when
nothing above it does.

**Opening and saving belong to the VIEW, not to the panel.**  The document lives
on the element, so the folder and the disk are the view's -- published to
whichever toolbar is above it, and drawn in the corner of the view itself on a
FACE, where there is no toolbar (the same corner a wavetable and a sample plot
use).  One gallery either way, which is what makes it AUDITION: the view is the
media holder, so each document is heard in the patch as the selection moves and
the one that was there comes back if nothing is picked (`ui/mediaHolder.js`).
The Distortion's panel keeps only the `.wav` export, which is a format the view
does not hold.  Both places had a folder for a while, which is two folders on
one bar.

And **menus, not rows of buttons**, for anything that is an ACTION: converting a
frame and transforming a bar row are both conversions, and a toolbar of them reads
as a row of modes.  So `Convert` is one menu labelled with the mode the frame is
IN, `+` is a menu of what a new frame could be, and the seven bar transforms are
one `Curve` menu -- a glyph and two words each, since a menu of sentences is a
menu nobody reads and a menu of glyphs alone is a puzzle.

`samples` is NOT a convert target.  It costs more space and gives back a frame
nothing can edit, which is not a trade anyone would pick; the kind exists because
an imported `.wav` frame already IS samples and a document holding one has to be
able to say so.  A bar row's transforms act on the FRAME, so they belong beside
the frame's other controls and not in a strip inside the grid -- which is also
18px of editor back (`ui/barTools.js`, `BarGrid`'s toolbar is skipped when both
its slots are empty).

Toolbar menus are `components/DropMenu.vue`: a NAME you press that opens a list
under itself, which is how an application's menu bar reads.  No border and no
fill -- chrome around one makes it look like a control that does something on its
own, and a bar of them looks like a row of buttons that happen to open things.
The list hangs from whichever side has room, measured on the way open, since one
near the right edge of a toolbar runs off the window otherwise.  Not `PopupMenu`
either: that teleports to the body and opens at the pointer, which is what a
CONTEXT menu wants.

**There are no preset menus.**  The built-in curves and distortion settings are
shipped `.skwerl-wt` documents under `media/wavetables/curves` and
`.../distortion` -- separate folders, one kind, so both are there whichever
component is loading -- reached through `File` like anything else -- so a shape worked out in a patch and a shape that
came with the app are the same kind of thing in the same place.  What that gives
up is the PORT half of a distortion preset: it used to bring its own drive, trim,
oversampling and hysteresis, and a document carries shapes and nothing about how
they are read.  Which is the same rule that killed `.skwerl-dist`.

Both exist (`ui/FrameDoc.vue`, `ui/FrameCurve.vue`), drawn from the document in
`config.data` rather than from a state message -- the shapes are in the document,
so there is nothing for the DSP to publish.  The overview reuses the drawing
(`ui/WaveTableView.js`) and not `Wavetable3D`, which is bound to the oscillator's
own data shape: a media path, a base64 table and a frame size, none of which a
frame document has.

**All of it is ONE component**, `ui/FrameEditor.vue`: the two views, the switch,
the frame nav, both toolbars and the frame logic.  Two places need it and they
must not drift -- the Distortion's panel, and the library's own editor -- and the
only things that differ are where the document LIVES and where an edit GOES.
Those are `panelHost` and `editHost`, so a host supplies a component and a
destination and nothing else.  Which is also **the row axis** this replaces
`strips` with: N rows, a selected index, add and remove, no ports (see **No
strips** and **What stays out**).

A host puts its own items in the `tools` slot -- the Distortion its presets, file
menu and mode; the library editor its file name and File menu -- and may replace
the whole `wave` view through a slot of its own, which is how the Distortion shows
the document as the SIGNAL is reading it instead of as a plain waterfall.

They are on the same axes as the combined-signal view, deliberately: the frame
being edited is often not one the signal is reading -- in `series` every frame is
read and the combined curve looks like none of them -- so the two can be held
against each other across a switch.

**What picture the FACE shows is the reading, not the document.**  One view, and
`mode` decides it: the waterfall in `scan`, the combined curve in `series` or on
a one-frame document (see `ui/XferView.vue`, which is the switch).  A waterfall
of one row has no morph to show and loses the identity diagonal and the level
band, which are the two things that say whether the drive is right.

Frames are cycled with a frame selector and edited in place.  Switching frames
while editing is allowed and is **not** an undo boundary -- there is one stack
for the document, not one per frame.

**The editor's selected frame and the runtime `index` port are separate.**  Same
number would mean automating the index drags the selection around under your
hands.  The overview should still SHOW where the port is, the way the 3D view
highlights the playing frame.

Three edit modes, all over the same document, and a mode button per authoring
kind -- built from `KIND_LABEL`, so a kind added is named and offered once:

1. **Mouse / curve** -- built, with Bezier handles (stage 4, below).
   `ui/FrameSpline.vue` is
   `CurveEditor` on the frame, which is the same editor a Curve, a Map and an
   Automation lane use, because a `spline` frame stores exactly the list they
   store.  So a `.skwerl-curve` dropped on it keeps its corners where the same
   file dropped on the bars is analyzed into them, and the two default handles
   are the identity transfer curve.

   The Bezier half is stage 4, and it went in WITHOUT an upgrade -- see below.
2. **Harmonic bars** -- built, both bases (`algo/harmBasis.js`).  Chebyshev is
   signed bars with no phase row, which is what a transfer curve is; Fourier is
   an amplitude row and a phase row, which is what a wavetable frame is.  The
   editors follow: `ui/HarmBars.vue` for one, `ui/FrameHarm.vue` -- the additive
   oscillator's own editor, pointed at a frame -- for the other.  Switching
   between them re-analyzes and is lossy exactly as a mode switch is.
3. **Functions**, through `algo/expr.js`, which already parses them -- and which
   the planned dynamic Math component would share.

...and a fourth that is not an edit mode: **`samples`**, which freezes the shape
as it renders.  It is offered as a button anyway, because it is the only
conversion that loses nothing the axis can hold, and because without it the mode
a `raw` frame is already in shows as none of them.


### Live editing, and the two things that make it click

Edits in a patch have to be audible as they are made.  Two requirements:

 - **Crossfade the table on swap.**  A drag lands ~30 discrete `previewEdit`
   messages, each replacing the table outright, so each is a step in the
   transfer function of up to a thirtieth of the total change -- about -30dB,
   which is a zipper.  Hold two tables and lerp over 5-10ms; two reads during
   the fade only.
 - **The pyramid is the expensive half, and only the oscillator has one.**  An
   edited *drawn* frame needs its band-limited levels rebuilt, which is an FFT
   per level (`WaveTable.build`).  `algo/Harmonics.js` dodges that by building
   levels straight from the bins with integer table walks -- a few hundred
   microseconds -- which works for harmonic mode and not for a drawn or raw
   frame.  So live drawing on an oscillator frame needs a cheaper pyramid path
   or a throttle.  **The distortion has no pyramid at all**, which is one reason
   it is the prototype.

   Built, and it is the FRAME rather than the mode that made it cheap: see
   **The per-frame pyramid**.

### The per-frame pyramid

The cheaper path this doc asked for, and what it turned out to be: not a cheaper
transform, but **fewer frames transformed**.  A drag can only change the frame it
is on, so a preview rebuilds that one and the audio side splices it in.

 - `WaveTable`'s per-frame body is now `bandLimit(cycle, size, into, at)`, which
   `build()` calls in a loop and `frameLevels(cycle, size)` calls once.  So the
   two paths cannot drift: a spliced table is bit-identical to the table a full
   build gives, which is what `test/frames.js` asserts and what makes the drag
   sound like its own release.
 - `setFrame(f, levels)` is the splice -- a pyramid is per-frame contiguous, so
   it is a copy per level -- and it REFUSES an index past the end or levels of
   another frame size rather than writing part of one.  A frame added or deleted
   is a commit, and the full pyramid is already on its way behind it.
 - **The reader has to be told.**  `WaveMorph` caches a Farrow bank per (table,
   frame pair), and a splice changes neither -- the object and the position are
   the same, so nothing about the next read says the samples moved.  Without
   `morph.invalidate()` the drag is silent with the whole mechanism working
   perfectly.  That is the mistake worth naming: **the levels are not the only
   copy of the samples.**
 - **The description and the levels go in ONE edit.**  Two `previewEdit` calls
   would leave the audio side an edit in which `_frame` is old and `_levels` is
   the same as ever -- which falls through to the swap, and a swap crossfades
   for 10ms off the fast read path.  Once per mouse move, that is the whole
   drag spent on the slow reader.
 - **Identity, not contents.**  `_frame` stays in the config after the drag, and
   every later data change -- selecting another frame, most of all -- arrives
   with it.  So the audio side compares the object it last applied, which works
   because a push arrives structured-cloned.  Comparing contents would re-splice
   on every unrelated edit; not comparing at all would put a stale shape back
   after a commit.
 - **Measured**: 0.74ms for one frame against 160ms for a 256-frame document
   (112ms of rendering the descriptions, 47ms of transforms).  So the commit
   still costs what it costs, and it is the RENDER that dominates there, not the
   pyramid -- which is worth knowing before anyone optimizes the wrong half.


## Undo

The rule the app already teaches, from `App.vue`:

```js
undo() {
  if (this._subGraph) this._subGraph.undo(this.subCommand)
  else this._graph.undo(this.command)
}
```

**Whoever owns the scope owns Ctrl-Z.**  A compound's history is persisted in
its own data (`cfg.data.history = {undo, redo}`), so leaving and re-entering
resumes where it left off.  The class-face editor does the same and says why:
*"these edits are not the project's, so they do not belong on the project's
history -- undoing a face nudge must not undo the component that was added
before it."*

A curve document is a fifth scope of that kind (after project, library graph,
compound sub-editor, class-face draft).  So:

 - **Inside the editor**, Ctrl-Z steps the document's own stack.  Twenty small
   edits are twenty entries there and none on the project's, so whatever you did
   before entering stays one undo deep.  Exit, come back later, Ctrl-Z: it
   undoes the last edit you made inside, because the history persisted with the
   document.
 - **Outside**, Ctrl-Z means the project.

### Where this diverges from the compound precedent

A compound's internal edits get **no** project entry at all.  That is wrong for
a curve, and the distinction is: **a compound is a place, a curve is a value.**
You navigate into a compound and the whole grid changes; the project's undo
still means "the project graph".  A curve is one component's data -- the same
category as a knob, and a knob's changes ARE on the project stack.

So on **exit**, push one project entry whose patch replaces the shape
description.  A session is then one step from outside and fine-grained from
inside.  This is only affordable because the description is small; under raw
samples it would be tens of kilobytes an entry, which is what made a Patch delta
op look necessary earlier.  It isn't -- the fix was never a smarter patch over
big data, it was not storing the big data.  `engine/Patch.js` needs no change.

### Standalone editing

**Built**: `components/WaveDocEditor.vue`, which the media panel shows for a
`.skwerl-wt` exactly as it shows the wave editor for a clip.  There is no project
stack to push to, so it is `WaveEditor`'s model: its own undo/redo, a dirty flag,
and a save-or-discard gate on the way out -- the same `dirty` / `confirmLeave`
contract, because the panel asks both of them the same question.

Two INJECTIONS are what let one editor be both, and they are all a host supplies:

 - **`editHost`** (`ui/editHost.js`) -- where a view's edits GO, and which stack
   its undo button steps.  `$root` normally; an editor that owns a document
   provides itself instead, and the views ask.  That is the "whoever owns the
   scope owns the edits" rule made mechanical.
 - **`panelHost`** -- which component the views are OF.  A panel provides it
   already (see ui/panelHost.js); the standalone editor provides a synthetic one,
   which is what lets it use `PanelView` and so get the element box, the media
   drop target and the settle-on-first-render that a panel gets.

Everything else is `ui/FrameEditor.vue` and is shared outright, so the two cannot
drift.  `ui/frameEdit.js` was that shared half as a mixin and is gone: with one
component owning the logic, a mixin for it was a file for nothing.

Ctrl-Z means whichever scope has the KEYBOARD (Joseph, 2026-09-02).  It used to
be buttons only, on the reasoning that a docked panel is not a place you are
inside -- but an editor in front of you that does not answer Ctrl-Z is worse than
one that takes it off the graph while it is being worked in.  So an editor is
focusable, takes focus when it opens and when it is pressed in, and stops the key
before it reaches App's handler on `document`.  That is `ui/editorKeys.js`, and
every editor here uses it -- the frame editor, the piano roll, the face editor,
the wave editor and the two stack editors.

### The in-patch scope

The IN-PATCH document has a stack of its own, as the standalone editor does.  How
it works, because none of it is guessable from the outside:

 - **`ui/FrameEditor.vue` is the edit host in a patch**, as `WaveDocEditor` is
   standing alone.  Same methods, same `editHost` injection, so the views below it
   cannot tell which scope they are in.  The scope itself -- the session
   snapshot, the dirty flag, the staleness stamp, the transient apply and the
   exit entry -- is `ui/docEditor.js`, which the piano roll and the Automation
   and Beat Seq stack editors keep the same way.
 - **An inner edit is TRANSIENT** (`begin-transient` / `end-transient`, which
   `ConnectGridAction` already uses): it reaches the graph and the worker, so it
   is audible as it is made, and leaves nothing on the project's stack.
 - **"Exit" is `beforeUnmount`.**  Closing the panel, picking another component
   and switching the panel's tab all reach it, and nothing else has to be defined
   as leaving.  The entry it pushes sets the frames to what they already are, so
   applying it changes nothing and only its INVERSE -- the frames as they were on
   the way in -- matters.
 - **The stack lives in `config.data.history`**, exactly where a compound keeps
   its own, and is mutated in place rather than patched: it is not the shape, the
   worker never reads it, and a patch per keystroke carrying the whole history
   would be most of the project on every edit.  Capped at 100 entries, low
   because these are whole frame descriptions and a frozen frame is 5.5KB of
   base64 twice over.
 - **The loose end is closed by a fingerprint.**  `frameDoc.docKey` stamps the
   history with the shapes it was made against, and a mount whose frames do not
   match it throws the history away.  That covers an outside undo, an outside
   redo, a preset and a file loaded over the document with one check instead of
   four.  The key is stamped on the way OUT, because an edit reaches the graph as
   a worker echo and the frames are only settled once the editing has stopped.
 - **What is NOT an edit does not go on it.**  Which frame is on show persists --
   come back and it is where you left it -- but it is applied through `hostSet`,
   which is the transient half without the entry.  A stack of "select frame"
   steps between the edits you actually want is worse than no stack.
 - **Ctrl-Z steps the document while the editor has the keyboard** (see above),
   and the toolbar's buttons do the same for a pointer, their tooltips saying
   what they would step.
 - **A transient edit is not stored** (see `App.onGraphCommand`), so the autosave
   is asked for explicitly and debounced 250ms -- storing it synchronously would
   serialize the document as it was a moment ago.  The exit entry is not
   transient and stores by itself, which is the backstop.

What is knowingly left rough: a shape loaded from the panel's own `File` menu is
part of the session, while anything applied from OUTSIDE the editor is a project
entry -- so the session's baseline no longer matches and one undo from outside
reverts both.  Keeping the two stacks consistent needs the inner ops rebased,
which is the merge problem this doc already declines to invent.

### The loose end

Undoing the session entry from outside leaves the document's own history
describing edits to a shape that is no longer there.  Clear the inner history
when an outside undo reverts the shape it belongs to.  Nothing here is precious
about history anyway -- `CompGraphHistory` caps at 600 entries and splices 100
off the bottom.

The alternative, keeping both stacks consistent, needs the inner ops to be
rebasable, which is a merge problem not worth inventing for this.


## What stays out

**Sequences.**  The payload is different in kind: a step is a discrete EVENT,
not a sample of a continuous function.  Harmonics of a step pattern is
meaningless and so is a Bezier through steps; conversely swing, gate length and
per-step probability are meaningless for a waveform.  Length is *semantic* for a
sequence and incidental for a frame.  And `.skwerl-seq` already carries `div`,
because a pattern without its grid is ambiguous -- so it is not even
interpretation-neutral the way the curve file is.

What IS worth sharing is the **axis, not the payload**: N rows, a selected
index, add and remove without touching ports, an overview plus a per-row editor.
That is common to wavetables, sequences and automation stacks, and it is what
replaces `strips` here.  The row WIDGET is already shared four ways
(`ui/BarGrid.vue`) and that is the reuse that has been paying off.


## Facts worth not rediscovering

Established by measurement in `test/xfer.js` while building the current
component:

 - **Coefficients must not be clamped to +/-1.**  A curve bounded by 1 needs
   bars past it: the classic polynomial clipper is exactly
   `1.125 T1 - 0.125 T3`.  Clamping silently rewrote every preset into a
   different curve.  `MAX_AMP` is 2, with a mark at 1 in the editor.
 - **Ripple follows how sharp the corner is**, and the "9% Gibbs" figure is
   wrong for this: a moderate clipper rings 0.65%, a near-square 10.4%.  A
   corner in the *derivative* barely rings at all.
 - **`flipX` parity**: index k holds harmonic k+1, so `T_k(-x) = (-1)^k T_k(x)`
   means the sign flips on EVEN indices.
 - **Jiles-Atherton degenerates** when `(1-c)k` falls to the order of
   `alpha*|Man - M|`: the denominator changes sign and the output walks off (8x
   full scale, measured, at k = 1e-5).  `kOf` floors at 0.02 and `_slope` floors
   the denominator too.  So `coerce` at 0 is a hint of memory, not none; `hyst`
   is the bypass.
 - **A peak follower needs a HOLD, not just a release.**  A one-pole release
   sags 11% between peaks at 220Hz, and `surge` reads a rise -- so the sag came
   back as a surge firing twice a cycle on a steady tone.  Held 30ms it is flat
   to a fraction of a thousandth (-60dB, where the bug was -15dB).
 - **A view must not need the transport.**  `VoicePlot` rendered only ACTIVE
   voices, so a stopped patch published no curve and the series view was blank --
   which is most of a project's life and exactly when a shape is being authored.
   A reference voice is drawn whether or not it is sounding; the level band stays
   empty on its own, because nothing sat anywhere.
 - **Oversampler latency**, whole samples at every factor by construction:
   1x = 0, 2x = 16, 4x = 20, 8x = 22, 16x = 23.  The dry path of a mix and the
   `norm` inverse both have to be delayed by it.
 - **A curve must be CONTINUED past its domain, not held.**  Held, the identity
   curve is a hard clipper at +/-1: a straight curve at unity gain silently
   clipped anything over full scale -- which anything with unison on it is -- and
   aliased doing it.  Continued at the table's own end slope the identity is
   exactly `y = x` at any level, and a clipper still clips because its end slope
   is nothing.  Capped at unit gain, because a Chebyshev sum is bounded by 1
   inside the domain but T_32 leaves `x = 1` at a slope of 1024.
 - **The end slope has to be measured over a WINDOW.**  A truncated series packs
   its Gibbs ripple against the edge -- the last node of an N-term series is at
   `cos(pi/2N)`, inside one step of a 1024-point table for 32 terms -- so a
   one-step difference reads the ripple: the hard clipper came out at 0.14 where
   its shape's own slope is nothing.  Too wide and it becomes a secant across the
   real bend: at 8% the polynomial clipper, whose true end slope is exactly zero,
   reads 0.22.  Six ripple lobes is between the two and scales with the term
   count, which is 4.3% of the domain for 32 terms.

Established while building stages 3 and 4:

 - **A composite view must not need the DSP.**  An AudioContext starts SUSPENDED
   and only a user gesture may resume one, so nothing is published until the
   transport is first played -- and the distortion's combined curve was blank
   until then, which is most of a session's first minute.  `XferPlot` computes the
   same payload itself when there is none: the shapes as the mode reads them, with
   `bias` applied and no level band.  This is the third time that rule has been
   learned here; the first two were `VoicePlot`'s active-voice filter.
 - **A one-frame document is a CURVE and not a waterfall.**  A stack of one drawn
   in perspective is a single line receding into a picture that says nothing, so
   the preview draws the row flat instead.
 - **Cubics are only worth it if they win on point count.**  A corner is straight
   either side of a break, which a polyline says in fewer points and says
   exactly; a line is two points either way, and two handles at a third of one
   are controls that do nothing.  Measured: `tanh` 10 against 26, a cycle 17
   against 37, a corner and a 40-cycle wiggle both polylines.

 - **`min-height: 0` on a scrolling flex child is the wrong incantation here.**
   It is the usual one, and it let the editor be squeezed below its own content --
   whose overflow then painted straight over the control rows BELOW it, siblings
   a scrollbar on the panel can do nothing about.  `flex: 1 0 auto` with the
   default `min-height: auto` holds it to its content, so the PANEL's content
   grows and its `overflow-y` scrolls the editor and the controls together.
 - **A button that reads a text field must not let it blur.**  An edit reaches the
   graph as a worker echo, so a field's committed value is a frame or more behind
   what is typed: `→ all` read the frame and swept the PREVIOUS expression, which
   on a fresh document looks like doing nothing.  It reads the input and holds
   focus with a `mousedown` handler, which also makes one gesture one undo step.
 - **`@click.prevent` with no handler compiles to NOTHING.**  Vue's template
   compiler drops a `v-on` that has only modifiers and no expression, silently --
   `grep` the built chunk for the event name, because the source reads as though
   it works.

 - **Handles at a third of the span ARE the straight line.**  Which is the
   identity a cubic has to reproduce or nothing else about it can be trusted:
   measured at 1.1e-16, and it is also why a fresh pair reaches exactly that far.
 - **Carrying both segment forms costs the old one nothing** -- exactly zero
   against `warp` over a bent segment, measured, which is the whole argument for
   not upgrading.
 - **A Bezier has to be clamped twice**: its control points into their own segment
   (outside it t(s) folds back and the shape stops being a function, which a
   hand-edited file can ask for) and its RESULT into 0..1 (a cubic overshoots
   where a warped line cannot, and the range is what every reader is promised).
 - **A rebuilt pyramid rides the commit, not the drag.**  `hostPreview` reaches
   the worker with a description, which changes nothing until the resolver has
   built the levels -- so an oscillator's frame was silent while it was dragged
   and landed on release.  The distortion has no pyramid, which is why it was the
   prototype, and the fix is one frame at a time (see **The per-frame
   pyramid**).

Established while building stage 2:

 - **A `four` bag and a `cheb` bag with the same numbers are different curves**,
   and that is the axis decision made visible: cheb bar 1 is a RAMP across the
   axis (`T_1(2u-1)`) where four bin 1 is a sine.  So `T_k(cos t) = cos kt` is
   what makes a bar row a harmonic row, and never a conversion between consumers.
 - **Analysis in either basis is exact where the table was that bag** -- a Fourier
   bin round-trips its amplitude and its phase to 1e-5 with under 1e-5 leaking
   anywhere else -- so the cost of a basis switch is entirely the 32-term
   truncation and nothing to do with the transform.

 - **A fit is measured on a grid, so a corner between two of its samples is
   cut.**  Douglas-Peucker over `MAX_POINTS` samples reduces a straight curve to
   two handles and `tanh(3x)` to 26 within 4e-3, but `clamp(4x)` comes back at
   1.3e-2 -- a grid step's worth of the slope it turns through, which no
   tolerance can see because the deviation is between the samples it measures.
   Which is the argument for `raw` and against fitting a capture.
 - **A `spline` frame's `v` of 0..1 is `y` of -1..1**, so the two default handles
   are exactly the identity and a frame switched to drawn mode starts at unity
   gain.  Measured through the component: 3.7e-4 on a drawn clipper, 1e-5 on the
   two-handle identity, and no ripple at the corner where bars would ring.

Established while building stage 1:

 - **Hysteresis does not need crossfading.**  The J-A state IS the output (`M`),
   so replacing the anhysteretic table changes `dM/dt` and not `M` -- the loop
   bends toward the new shape instead of stepping to it.  Only the memoryless
   half of the signal path needs two vintages, which halves the machinery.
 - **The crossfade is worth 52dB, measured.**  A constant 0.5 through the
   identity is 0.5; through `T_3` it is -1.  Swapping the table steps by exactly
   1.5; over an 8ms ramp the largest sample-to-sample move is 3.9e-3.
 - **An equation frame must be SAMPLED, not projected.**  Rendering `clamp(4x)`
   straight into the table is exact to 3e-8; projecting it onto 32 bars first
   costs 3.6%.  Which is also the honest statement of what model (A) charges for
   switching a frame to bars.
 - **`clamp(4x)` on a 0.5 sine is a trapezoid, not a square** -- it clips only
   past `|sin| = 0.5`, so the first harmonic is 1.218 and not `4/pi`.  Both
   figures came out of the same test, one of them wrong; the fix was to make the
   test integrate the shape rather than remember a number.


## What exists today

Built and green (`npm test`, `vite build`).

| file | state |
|---|---|
| `engine/frameDoc.js` | **new** -- the document: the gate, `renderFrame`, `frameAmps`, `framePoints`, `asKind`, `docPreview`, `docFile`, the frame list.  `harm`, `equation`, `spline` and `raw` |
| `algo/CurveShape.js` | `MAX_POINTS`, `pointsOf` (the format's own gate), `fitPoints` (Douglas-Peucker, vertical), and **Bezier handles beside the exponential bend** -- `bezAt` and `handleMode`.  No upgrade, no drift |
| `ui/CurveEditor.vue` | `timeAxis`, and the handles: alt-drag to make a pair, drag to shape, right-click to cycle the mode.  Drawn for the selected point only |
| `engine/MediaResolve.js` | one branch for a document held INLINE, keyed by `docKey` -- which is what makes an oscillator hold its frames rather than reference a file |
| `ui/panels/Wavetable.vue` | **new** -- the oscillator's panel IS the frame editor: no edit mode, a transient take-up on the way in, and the reference put back if nothing was touched |
| `ui/Wavetable3D.vue` | draws a document held inline, from the descriptions, as the library's own preview of the same file does |
| `ui/framePos.js` | **new** -- where the frame an element addresses sits, as `{i, n, m}`; four views needed it and had three copies |
| `src/server/media.js` | `.skwerl-wt` is a `wavetable` extension the media server LISTS, and the content type follows the extension rather than the kind |
| `audio/Wavetable.js` | `data.frames`: the third way to hold a table, and the one the patch owns.  Plus `_frame`, the splice that makes a drag audible |
| `algo/WaveTable.js` | `bandLimit` split out of `build`, and `frameLevels` / `setFrame` over it: one frame's levels, built and spliced |
| `engine/wtWave.js` | **new** -- `.wav` in and out, `loadDoc` for either format out of the library, and `docSamples` for anything that wants the shapes as samples |
| `.skwerl-wt` | **new**, under the `wavetable` kind: its preview, its drop, its save, its derived `points`, and `MediaResolve` rendering one into an oscillator's table |
| `ui/editHost.js` | **new** -- the VIEW half of where an edit goes: ask for a host, fall back to the project.  Three kinds of write -- `hostEdit` (undoable), `hostSet` (a pref: applied and persisted, no entry) and `hostPreview` |
| `ui/docEditor.js` | **new** -- the HOST half: the session scope itself, shared by the frame editor, the piano roll and the Automation and Beat Seq stack editors |
| `ui/editorKeys.js` | **new** -- which stack Ctrl-Z means, decided by where the keyboard is.  Focus on open, focus on press, stop the key before App's handler |
| `ui/FrameEditor.vue` | **new** -- the whole editor: both views, the switch, the frame nav, both toolbars, the frame logic.  The row axis, what `ui/frameEdit.js` was, and the in-patch document's own edit host |
| `engine/frameDoc.js` (`docKey`) | **new** -- a document's fingerprint, for the two places that must notice one changed without comparing it |
| `ui/barTools.js` | **new** -- the transforms, as the editor's toolbar |
| `components/DropMenu.vue` | **new** -- the generic toolbar menu |
| `components/WaveDocEditor.vue` | **new** -- the standalone editor, opened from the library.  A file, a stack and a dirty flag around `FrameEditor` |
| `engine/VoicePlot.js` | `ref`: a voice drawn even when silent, so a stopped transport still has a curve |
| `ui/FrameDoc.vue` | **new** -- the overview: the document as a waterfall, with the live `index` marked per voice |
| `ui/FrameCurve.vue` | **new** -- one frame, on the combined view's axes |
| `ui/FrameSpline.vue` | **new** -- one frame, DRAWN: `CurveEditor` on a `spline` frame, and a curve file dropped on it keeps its corners |
| `ui/CurveEditor.vue` | `timeAxis`: a transfer curve's axis is amplitude, so the log-time toggle is not offered on one |
| `ui/XferView.vue` | **new** -- the switch: which of the two pictures the one face view is |
| `ui/XferPlot.vue` | the combined-signal plot, was `XferView.vue` |
| `ui/curveAxes.js` | **new** -- the -1..1 axes and the identity diagonal, shared so the two plots can be compared |
| `algo/Chebyshev.js` | unchanged -- the cheb basis: render, analysis, transforms, presets |
| `algo/harmBasis.js` | **new** -- the TWO bases on one axis: `renderBasis`, `analyzeBasis`, `phasesOf`.  The Fourier render is a complex rotation, not a `sin` per harmonic per sample |
| `ui/FrameHarm.vue` | **new** -- a Fourier frame's amp and phase rows, which is `HarmonicsEditor` pointed at a frame |
| `ui/HarmonicsEditor.vue` | `wave`: its own cycle pane off, for a host that draws the shape itself and does not normalize |
| `algo/Oversampler.js` | unchanged |
| `algo/Hysteresis.js` | unchanged |
| `algo/expr.js` | unchanged -- it IS the equation mode now |
| `audio/Distortion.js` | **rewritten** -- no strips, no `blend`, no per-frame ports; lazily rendered frame tables, one `index`, the crossfade |
| `ui/HarmBars.vue` | **frame-aware** -- shows a frame's bars or its projection, and a drag replaces the description |
| `ui/panels/Distortion.vue` | **rewritten** -- what makes it a distortion and nothing else: presets, the file menu, `mode`, `os`, the controls, and the signal's own wave view in the editor's slot |
| `engine/distSetting.js` | **deleted**, with `distPresets.js` and `ui/distApply.js`: the presets are shipped documents now and nothing else asked for a "setting" |
| `media/wavetables/skwerl/curves` | **new** -- the twelve classic transfer curves, one document each |
| `media/wavetables/skwerl/distortion` | **new** -- the thirteen built-in settings, as the documents half of what they were |
| `test/frames.js` | **new** -- the document, 169 checks |
| `test/xfer.js` | algo half unchanged; component half rewritten |
| `test/wtedit.js` | **new** -- a frame edited WHILE it plays, against the table a full rebuild gives |
| `src/help/en/Distortion.md` | **rewritten** -- and a `## panel` section |

No `upgrade.js` entry: nothing outside the component reads its format, and no
saved project, library or media file carried a Distortion.  A `.skwerl-wt` written
before `spline` existed reads unchanged -- a kind is added, none is renamed -- and
the derived `points` is written, never read.

And the last of it, **the per-frame pyramid**: `WaveTable.frameLevels` /
`setFrame`, `MediaResolve.frameLevelOp`, the splice in `audio/Wavetable.onEdit`,
and `test/wtedit.js` -- a frame edited while it plays, checked against the table
a full rebuild gives.

### A panel is not derived from the face

A panel is free to have views the face does not.  The bar editor and the frame
plot are the panel's own: it declares them and hands them to `PanelView` as
`:el`, which is what that prop is for (`panels/Curve.vue`, `panels/Console.vue`).
No flag on a face entry and nothing filtered out of the face -- the class simply
does not mention them.

What the class does keep is `state.harm` with no message behind it, so the editor
has a NAME: an edit is addressed by one, and on a compound's face the port name
is what resolves the leaf the patch lands on.

### One main toolbar, one subtoolbar

The main toolbar is the document: which frame, add, drop, undo, redo, and the
switch between the two views -- plus whatever the HOST puts at the left of it,
which is the only part that knows what the document is for (presets, `mode` and
`os` on the Distortion; a file name and a File menu in the library's editor).

The frame editor has a subtoolbar of its own, up only while that view is.
Everything on it belongs to the frame being worked on and to nothing else: the
mode buttons, and then whatever that mode needs -- the classic curves and the
transforms in `bars`, the expression and `-> all` in `f(x)`, and nothing at all
in `draw`, where the handles are the interface.

Undo and redo go through `editHost`, so the button steps whatever stack owns the
document: the project's in a patch, the editor's own standing alone.  They are
worth a button either way -- both hands are already in the editor.


## Curve, Map and Automation

The endgame of "a curve is a one-frame wavetable", and it went in without touching
one line of DSP.

`panels/Curve.vue` is the shared editor with two flags: `single`, so there is no
waterfall to switch to and nothing to add, and `derive`, which keeps `data.points`
in step with frame 0 on every edit.  The DSP and the FACE go on reading that
polyline and know nothing about descriptions -- so `audio/Curve.js`, `Map.js` and
`Automation.js` are all unchanged, and so is `ui/Curve.vue`.

Which means a curve can be authored as harmonics or as an expression, and gets the
document's own undo scope for free.  What it costs: `draw` is exact (the frame
stores the points themselves) and the other three are fitted for the DSP, to well
under a thousandth of the range.

**A MAP is a consumer too** (Joseph, 2026-09-02), and it took one file that
says nothing: `panels/Map.vue` is `{extends: CurvePanel}` with its own name and
icon.  Nothing in that panel was ever a Curve's alone -- its bottom row draws
whichever controls the component HAS, and a Map declares no time base, no rate
and no play mode, so those are simply absent and its `mix` and `bipolar` are
what is left.  A Map's shape and a Curve's are the same object; the difference
between the two components is what READS it.

`extends` and not a spread of the options: a spread copies the other file's
identity along with them, `__hmrId` included, which is one id for two components
and a dev server that hot-updates only the first.

That also gives a Map the document's own undo stack, which is the thing the
generic panel could not: there, a point drag was an `edit` command on the
project (`ui/Curve.vue` commits that way), so shaping a curve filled the
project's history with steps nobody wanted between the ones they did.

**An Automation LANE still reaches none of this**: it keeps its stack editor,
since its curves live at `data.lanes[n]` where this addresses `data.frames`.
That would need the editor's paths to come from the element rather than from the
component root, which is a change to `FrameEditor` and not to it.


### The editor addresses a BAG, not a component

Which is half of that change, and it went in for a different reason: the panel
of a class also has to open on a **compound that wraps it** -- clicking the wave
view of the library Wavetable Osc did nothing but open the generic stack, and
the whole authoring UI was unreachable there.

Two lookups make it work, and both are one line:

 - `panelFor` tries `panels[comp.type]`, then **`panels[comp.state[ui.state].type]`**
   -- the class the hoist published under the clicked element -- and only then
   falls back to `PanelStack`.  A compound has no file of its own and never
   will; the element it publishes stands for a leaf that does.
 - `panelHost` gained `bag` and `port`: `elData(comp, ui)` and `elPort(ui)`.
   Every panel reads and writes through those instead of `comp.data`, so the
   same file serves a class component and a face element with no case of its
   own -- which is exactly what every face VIEW already did (see
   `uiElement.elData`).

The test that keeps it honest is in `test/face.js`: a compound publishes the
leaf's data as a bag, and a class publishes **no** bag under its own state names
-- a Distortion declares `curve` and `harm` and puts a message index there, not
a `data` -- so `elData` falls through to `config.data` and one code path covers
both.  A panel that read `comp.data` outright was silently correct for a class
and silently wrong for a compound.

The frame index moved with it, from the `'@frame'` token to the clamped number
(`FrameEditor.at`).  The token resolves the raw stored value, so a document
swapped for a shorter one under a parked selection had every view reading past
its end -- and a bad index degrades to `blankFrame()`, which draws as the
identity line and looks like a bug in the shape rather than in the index.

Four things that only showed up under review, each worth not rediscovering:

 - **A panel instance is REUSED across two components of the same class.**
   `:is` stays the same, so Vue patches the props and nothing mounts or
   unmounts -- and a panel holding session state then carries the first
   component's into the second.  For this editor that is `opened`, the shapes
   its exit entry inverts to.  `PanelSlot` keys the panel by what claimed it.
 - **`opened` cannot be captured on mount.**  An oscillator's document is read
   from a FILE, so `take()` is a promise: on mount the frames are the one blank
   frame `docOf` stands in with, and undoing the session wrote that over the
   restored table -- a full-scale ramp, since a blank frame is the identity.
   It is captured before the first edit instead.
 - **Restoring a reference has to clear the frames.**  `frames` wins over
   `src`, so an exit inverse that puts the path back and leaves the inline
   document there restores nothing at all.
 - **A preview has to carry the derived `points` too**, or a drag is silent in
   a host whose DSP reads the polyline -- which is every Curve.  The commit
   carried it and the preview did not, so the shape arrived on release.


## Build order

1. ~~**The document and its store, distortion only.**~~  Done.
2. ~~**`raw`, `spline`, and the media round trip.**~~  Done: `.skwerl-wt` with its
   preview, `.wav` both ways, `raw` and `spline` frames, the derived `points`, and
   the oscillator accepting a document by URI.
3. ~~**The rest of the shared editor.**~~  Done: one component
   (`ui/FrameEditor.vue`), which is also the row axis that replaces `strips`
   here; both harmonic bases with the Fourier phase row; the oscillator HOLDING
   a document (see **...and what makes it HOLD one**); and an undo scope for the
   in-patch document (see **The in-patch scope**).

   And the **per-frame pyramid**, so a drag on an oscillator's frame is audible
   as it is made rather than landing on release (see **The per-frame pyramid**).
4. ~~**The Bezier upgrade to `points`.**~~  Done, and there is **no upgrade** --
   which was the choice (Joseph, 2026-09-02).  A point carries either a `c` or
   handles, and a segment with a handle on either end is a cubic while one with
   neither is the exponential bend it always was.  So no `upgrade.js` entry, no
   `test/upgrade.js` case, and **nothing in any saved project moved** -- measured
   at exactly zero against `warp`.

   The cost is two segment forms in `sampleCurve` for ever, which is what the
   alternative bought its way out of by moving every envelope in every project by
   a few percent.

   What made it cheap: `sampleCurve` is the ONE evaluator, so Curve, Map,
   Automation, the drawn frame kind, the editor's own drawing and its hit testing
   all took the handles from one change.  What it needed of its own: t(s) inverted
   per sample (a cubic is parametric and a shape has to be a function of `t`), the
   control points clamped into their segment so a hand-edited file cannot fold the
   curve back, and the result clamped to 0..1 because a Bezier overshoots where a
   warped line cannot.

   **A zero handle is not a handle**, and the editor has to honour that itself.
   `pointsOf` drops one -- a handle at `{t: 0, v: 0}` sits on top of its own
   anchor -- but `ui/Curve.vue` and `AutomationEditor` patch `data.points`
   verbatim and `audio/Curve.js` only sorts, so nothing on that path runs the
   gate: a degenerate handle reaches the saved project.  Which is how a fresh
   pair on an ENDPOINT broke it: an endpoint has one segment, so the other side
   came out zero-length, sat exactly on the point, and `hitHandle` -- which
   runs before `hitPoint` -- caught every press meant for it.  A point with one
   segment now gets one handle.

   The handle MODE -- corner, smooth, symmetric -- **is stored** (Joseph,
   2026-09-02), on the point, beside the pair it is a claim about.  It was
   inferred from the handles, which read beautifully and edited badly: the mode
   could change under the gesture, so a corner dragged near collinear silently
   became smooth and from then on moving one handle moved the other.  A mode is
   what the pair DOES, and that only changes when it is cycled.
   `handleMode` still infers where no field is stored, which is every point
   saved before it existed -- so there is nothing to migrate here either -- and
   a single handle is a corner whatever is stored, because `sym` and `smooth`
   are claims about two.  The editor also freezes the mode for the duration of
   a handle drag rather than re-reading it per move.

   Storing it is also what makes the cycle REACHABLE.  Derived from the
   handles, `sym` was unreachable unless the spans either side of the point
   happened to be equal: a fresh pair over unequal spans is collinear without
   being mirrored, so it read as `smooth` and the cycle skipped past.  The
   cycle is a list now, and each step conforms the handles to what was chosen.

**Joseph's Map & Curve pass** (2026-10-01).

- Axis labels follow the component's `bipolar` (`framePos.unipolar`): 0..1
  where it is off, on the drawn view and on the bars/f(x) plot.  A component
  with no such port (a distortion) is -1..1.
- A Curve starts unipolar (`bipolar` default 0, as a Map).  Every saved Curve
  carries its own value (221 checked), so nothing saved changes.
- The fine grid was drawn and invisible: `grid` was an opaque grey one step
  over the plot once PLOT went to #222.  `grid`/`gridMajor` are translucent
  white now, the same contrast over any plot.
- The drawn view is pointer-only (`CurveCanvas.pointerOnly`); a clip's editor
  keeps its tools.
- The mode is a `Select` like the tool menu, a glyph each; the bars pane only
  in the two bars modes; the Chebyshev transforms are buttons; the bars' sweep
  is one broom toggle on this bar (`barSweep`, injected into BarGrid and
  HarmonicsEditor, which now holds to its first bin with it off).
- Open and Save in every mode (`ui/frameMedia.js`, on FrameSpline and
  FrameCurve): a file holds the frame as it is, with its points; points alone
  open drawn; the frame is replaced, not merged.  None where the host owns the
  file (`fileHosted`).  `test/lib/uiRefs` follows a publishing view's mixins.
- One rule after Undo/Redo for a single frame.
- Found on the way: a PanelTools `sep` replaced its tool (FrameSpline's 2x
  never showed); a keyed remount's unmount dropped its successor's tools
  (`drop` now checks the group is its own); HarmonicsEditor dropped its working
  copy when its own preview came back, and the next move painted into null.
- Fourier frames take five of the bar row's transforms (`harmBasis.FOUR_OPS`,
  on FrameHarm): flip is half a turn on every phase, mirror is p -> 1/2 - p,
  odd/even/soften are Chebyshev's own on the amplitudes.  Bend stays
  Chebyshev's (`barTools` `cheb`): on a cycle it would be phase distortion, and
  lossy.  test/frames checks each against the WAVE it should make.  First cut
  returned Float32Arrays, which a config stores as length-less objects: the
  frame read back as the identity.
- 2x is the canvas's now, before Reset (`CurveCanvas.shapeTools`), with its
  help still FrameSpline's (`withHelp` keeps a ref already set).

- The f(x) and bars plots kept -1..1 labels: FrameCurve draws imperatively
  and only redrew on its LUT, and the port's value can arrive after the first
  draw.  It redraws on `unipolar` too.  And the INPUT axis: a Map's (and a
  distortion's) is -1..1 where bipolar, a Curve's is time and always 0..1
  (`framePos.xBipolar`, the drawn view's `timeFmt`).
- A sample (`raw`) frame showed an empty mode menu: nothing converts to
  samples, so `raw` was no choice.  It is one now where the frame is one.
- A drawn frame came up wide and shrank for seconds: FrameSpline's root lacked
  `el-stack`, so `.el-box > *` centred it, `.cc-room` took its width from the
  canvas, and at device scale 2 the canvas lost 2px a frame (917 -> 783
  measured with the class pulled live).  The same bug letterboxed the drawn
  plot into a "square" at scale 1.
- In a wavetable the frame has Open (a library curve REPLACES this frame, his
  pick) but not Save, which is the table's.  WaveDocEditor's [X] is a back
  chevron leading the bar (`tool.back`), as a clip editor's.
