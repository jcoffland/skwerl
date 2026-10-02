# Clip kinds, one shape

The four kinds of content -- notes, beat sequences, curves and samples -- each
exist as a clip on a Lanes lane, as a component of their own, drawn on a lane,
on a face and in a library preview, and edited in a panel.  Every one of them is
built differently.  This gives them all the same parts, in the same places, on
one shared editor.

THE PLAN, agreed with Joseph 2026-09-30.


## Why

Where each part lives now:

|                | note                   | seq                     | curve                   | sample                  |
|----------------|------------------------|-------------------------|-------------------------|-------------------------|
| model          | clipKinds.NoteClip, note.js, noteSched | clipKinds.SeqClip, seqData | clipKinds.CurveClip, CurveShape | clipKinds.SampleClip, sampDoc, **audio/Lanes.playAudio** |
| on a lane      | NotePaint -> curvePaint.paintNotes | SeqPaint -> paintSteps | CurvePaint -> paintCurve | SamplePaint -> paintWave, DocAudio, docPeaks |
| in the editor  | rollDraw mixin         | SeqRow.vue (a copy of BarGrid.vue) | LaneView        | WaveView (its band code twice) |
| clip editor    | PianoRollEditor, `bag` = a path | BeatSeqEditor, `bag` = a path | ClipEditor, `lane`/`at` | 3 wrappers -> WaveEditor, `bag` = an object |
| component panel | the same editor       | the same editor         | FrameEditor -> FrameSpline -> LaneView | WaveformPlot -> WaveEditor |
| component face | rollDraw thumbnail     | SeqRow                  | drawClip -- and ui/Curve.vue is the LANES face too | WaveView |
| zoom           | px/beat + scroll       | none                    | normalized window, bare wheel zooms, canvas scrollbars | frames window, bare wheel pans |
| colours        | rollDraw, PianoRollEditor literals, NOTECOL | seqData.SEQ_MODES (in the engine), SeqRow literals | laneTheme | WaveView literals |

- **The same thing is written four times.**  Rulers (rollDraw, WaveView,
  Timeline), grids, play heads, loop edges, band selects, the echo hold
  (LaneView, PianoRollEditor, WaveEditor, BeatSeqEditor), clipboards, banks,
  `double`, `setPref`, the back button, the wheel.  Four zoom models, four hit
  tests for "which step is this", two `paintLoop`s and two `paintEdge`s that
  are different functions.
- **About sixteen modules define editor colours.**  `laneTheme` covers the lane
  painters only.  The same concept is coloured differently in different places:
  a clip's steps are cyan on the lane and blue/green in its editor, a waveform
  cyan on the lane and magenta in the wave editor, the play head white, cyan or
  green depending on the view.
- **Callers still ask which kind a clip is.**  `panels/Lanes.vue`'s `PAYLOAD`,
  `LanesEditor.mediaData`'s `kind == 'curve'`, `audio/Lanes.js`'s `out ==`
  switches, `LanesEditor.onChange`/`onPreview`/`resetLane` writing `points`
  whatever the kind.
- **"Curve" and "lane" name the generic code** (`curveLane.Lane`, `curvePaint`,
  `LaneView`, `openCurve`), and "lane" means four things.
- **An editor opened on a clip is fed differently from one opened on its
  component**, and that is where the bugs below come from.


## The shape

Every kind has the same parts.  The engine half stays worker-safe (no UI
imports -- `test/lanescomp.js` pins it), the UI half has everything else, and
the kind NAME joins them, as now.

| part                          | note        | seq                    | curve        | sample       |
|-------------------------------|-------------|------------------------|--------------|--------------|
| `engine/kinds/<Kind>Kind.js`  | NoteKind    | SeqKind extends NoteKind | CurveKind  | SampleKind   |
| `ui/kinds/<kind>/<Kind>UI.js` | NoteUI      | SeqUI extends NoteUI   | CurveUI      | SampleUI     |
| `<Kind>Editor.vue`            | NoteEditor  | SeqEditor extends NoteEditor | CurveEditor | SampleEditor |
| `<Kind>Face.vue`              | NoteFace    | SeqFace                | CurveFace    | SampleFace   |
| component (stays in `audio/`) | PianoRoll   | BeatSeq                | Curve        | Sampler      |

```
src/engine/kinds/
  ClipKind.js     the base, kindOf, KINDS, blankClip, clipFrom, storesBars
  NoteKind.js  SeqKind.js  CurveKind.js  SampleKind.js
src/ui/kinds/
  ClipUI.js       the base UI half, uiOf, drawClip, clipSpec
  note/    NoteUI.js  NoteEditor.vue  NoteFace.vue  noteEdit.js  noteTools.js
  seq/     SeqUI.js   SeqEditor.js    SeqFace.vue
  curve/   CurveUI.js CurveEditor.vue CurveFace.vue CurveCanvas.vue curveEdit.js
  sample/  SampleUI.js SampleEditor.vue SampleFace.vue SampleView.vue sampleBag.js
src/ui/editor/    what every editor shares (below)
  Axis.js  ScrollBars.js  editorBase.js  EditorBar.vue  chrome.js  echo.js
  timeline.js  loopPaint.js
src/ui/lanes/     the Lanes component's UI
  LanesEditor.vue  LaneStack.vue  LanesFace.vue  rows.js  lanePaint.js
src/ui/theme.js   every colour
```

**Stored ids do not change** (Joseph): clip kind `seq`, media kind `seq`,
`.skwerl-seq`, face element kinds `pianoroll`, `beatseq`, `curve`, `waveform`,
the component types.  Code is named after the stored kind -- `Seq*`, not
`Beat*`.  `uiKinds` maps the old element ids onto the new faces.  The Lanes
lane element is built in code and stored nowhere, so it became `ui: 'lanes'`
(LanesFace); a compound face that hoisted one as `curve` + `song` is upgraded
(see the phase 2 log).

Supporting models stay where they are, renamed by the rules below:
`CurveShape`, `noteSched`, `sampDoc` -> `sampleDoc`, `SampleSource`.

Where the files come from:

| now                                                 | becomes |
|-----------------------------------------------------|---------|
| engine/clipKinds.js                                 | engine/kinds/*Kind.js |
| ui/clipPaint.js                                     | ui/kinds/ClipUI.js + each `<Kind>UI.js` |
| ui/curvePaint.js                                    | editor/chrome.js (grid, head, cursor, band, hover, axis labels), lanes/lanePaint.js (labels, groups, clip header, folds, strips, gaps, add), the rest into each `<Kind>UI.js` |
| ui/curveLane.js                                     | lanes/rows.js (`Rows`), the lane geometry beside ClipUI, the curve hit tests into curve/ |
| ui/curveZoom.js                                     | editor/Axis.js, editor/ScrollBars.js |
| ui/LaneView.vue                                     | lanes/LaneStack.vue + curve/CurveCanvas.vue |
| components/LanesEditor.vue                          | lanes/LanesEditor.vue |
| ui/Curve.vue                                        | curve/CurveFace.vue + lanes/LanesFace.vue |
| components/ClipEditor.vue                           | curve/CurveEditor.vue |
| components/PianoRollEditor.vue, ui/rollDraw.js, ui/rollTools.js | note/NoteEditor.vue, NoteUI.js (drawing), noteEdit.js (gestures), noteTools.js |
| ui/PianoRoll.vue                                    | note/NoteFace.vue |
| components/BeatSeqEditor.vue, ui/SeqRow.vue, ui/seqMedia.js | seq/SeqEditor.vue; SeqRow and seqMedia go |
| ui/BeatSeq.vue                                      | seq/SeqFace.vue |
| engine/seqData.js                                   | engine/kinds/SeqKind.js; the old shape's reader moves to upgrade.js |
| components/WaveEditor.vue, ui/WaveView.vue          | sample/SampleEditor.vue, sample/SampleView.vue |
| components/SampleClipEditor.vue, SampDocEditor.vue  | the host contract; the library document keeps a thin host for its own stack |
| ui/WaveformPlot.vue                                 | sample/SampleFace.vue |
| ui/laneTheme.js                                     | ui/theme.js |
| ui/timeline.js, ui/loopPaint.js                     | ui/editor/ |


## The kinds

A kind is still a class of statics over plain data (see the header of
clipKinds.js).  What changes is that EVERY question a caller asks goes on the kind -- no table and no
comparison outside it:

- **Engine half:** `blank`, `clean` (what `seqsOf`/`pointsOf`/`sampOf` do now),
  `contentBars`, `units`, `loop`, `valueAt`, `chop`, and `prepare`/`play` for
  its own output.  SampleKind gets `playAudio` out of audio/Lanes.js, so a lane
  plays every kind through `kind.play` and Lanes loses its `out ==` switches.
- **UI half:** the painter (`view`, `body`, `overlay`, `handles`), `read`,
  `save`/`saveData`, `barsOf`, `clear`, the editor component, the face
  component, and `payload` -- the path under a clip its editor is opened on,
  which replaces `panels/Lanes.vue`'s `PAYLOAD` and the `bag` branch there.
- The Lanes clip menu asks the kind: Clear calls `clear`, not a flat curve.


## One painter per kind

A kind's painter draws its content wherever it is shown: the clip on a lane, the
ghost on the pointer, the component's face, the library preview, and the
EDITOR.  The editor adds handles and selection over it; nothing else draws the
content itself.

- `rollDraw.drawNote` and `paintNotes` become NoteUI's.
- `SeqRow` and `paintSteps` go; a beat is drawn by SeqUI (below).
- `WaveView`'s two band routines and `paintWave`/`paintSamples` become
  SampleUI's, over `DocAudio`/`docPeaks`.
- `paintCurve` and friends are CurveUI's.

A painter is handed a MAPPING -- time and value to pixels -- and a rect.  On a
lane that mapping folds and repeats (today's `curveLane.Lane`); in an editor it
is the editor's two axes.  The lane geometry keeps geometry only: the payload
fields it carries now (`points`, `notes`, `seq`, `peaks`, `audio`) go straight
to the painter as its `view`.


## Hosting an editor

Every editor takes the same props and emits the same events, whichever panel
it is in:

```
props:  compID, comp, el, head
emits:  close
```

- `el` is the ELEMENT naming the document: a component's own face element, or
  `{data: ['lanes', slot, 'clips', at, ...payload]}` for a clip, the kind's
  `payload` saying what is under it.  An element and not a bare path, because
  on a compound's face an editor reaches its leaf through the element's
  published state and `port` (see uiElement.elData) -- a path alone cannot.  No
  `bag`/`lane`/`at`/`port`/`config` variants.
- `head` is the play position in the document's own units, or -1.  The Lanes
  panel supplies it for the open clip, so a clip editor has a play head.
- **Settings are per host, per kind** (Joseph): `data.prefs.<kind>.*` on
  whichever component hosts the editor.  A Lanes keeps the roll's snap apart
  from its own.  The upgrade moves a Piano Roll's `snap`, `lane`, `fold`,
  `scale`, `root`, `scaleLock`, `channel`, a Beat Seq's `sweep`, a Curve's
  `snap`, `gridDiv`, `logTime` into their `prefs`, and the faces' paths
  follow.
- The undo scope is `path` (docEditor, as now).  Save saves the DOCUMENT, by
  the kind's `save`/`saveData` -- never the host component.
- An audition goes to the host.  The Lanes host plays it on the open clip's
  lane.
- The library document host (today's SampDocEditor) keeps its own stack by
  providing `editHost`, as WaveDocEditor does.


## The editor base

What every editor shares, in `ui/editor/`.  Each editor supplies its items, how
they are hit and dragged, its painter and its own commands; the base does the
rest.

**The view is the piano roll's** (Joseph).  `Axis` is pixels per unit plus a
scroll offset, one per axis:

- a bare wheel scrolls -- which axis is chosen by the column, or Shift; Ctrl
  zooms that axis at the pointer; Ctrl-Shift zooms the other one
- the middle button pans both; a drag up and down the ruler zooms time;
  double-clicking the ruler fits, as does the Fit button
- the view may overhang the content by `PAD` at each end and reach twice the
  content's length, room to draw into
- a resize rescales, so the same content stays in view (`rollDraw.rescale`)

This reverses the 2026-09-20 call that a bare wheel zooms in the curve editor.

**Scrollbars are DRAWN, on both axes where it makes sense** (Joseph) -- the
curve editor's (`curvePaint.paintBars`, `curveZoom.thumbOf`,
`LaneView.barRect`/`thumb`/`hitBar`/`scrollTo`), lifted into the base as
`ScrollBars` beside `Axis`.  Drawn with the scene, from the axis itself, so
there is no second scroll state to keep in step and no frame between the bar
and what it scrolls (the ruler's lesson, docs/Lanes.md 2026-09-30); coloured by
the theme; no spacer and no `HBAR_MAX` cap on how far a long song zoomed in can
scroll.

- **Horizontal: every editor, always shown** -- the roll's view always has
  room past the content, so there is always somewhere to scroll.
- **Vertical: where the content can be taller than the view** -- the Lanes
  stack, the roll's 128 rows, a curve zoomed in on its value.  Not a beat's
  one row, and not a sample's channels, which are fitted to the height.
- **Lanes drops its native scrolling** on both axes: `.lane-hbar` and its
  spacer, `syncBar`/`onHBar`, and `.lane-grid`'s `overflow-y` over a spacer
  `stackH` tall with the canvas sticky over it.  The canvas owns the vertical
  offset (it already draws at `scrollTop` through `Rows`).  `win` and
  `scrollTop` stay saved per component, as now.

The base also owns:

- **drawing:** the ruler (Timeline), one tick generator (`transport.ticks`),
  the loop strip and its edges (loopPaint), the play head, the cursor, the
  band select, the hover readout
- **interaction:** tools on the left button and their digit keys, the
  selection, the 3px travel before a drag or a Ctrl-copy, the clipboard,
  delete, nudge, Esc, pointer capture
- **the edit cycle:** one preview -> commit -> revert with the echo hold
  (`echo.js`, replacing the four there are now), time-range delete/insert/
  duplicate (`timeRange.js`), loop to selection, banks, double, clear
- **the bar:** `EditorBar.vue` -- back, open/save, undo/redo, tool, snap,
  zoom/fit, then the kind's own.  The roll's hand-made bar goes.


## Curve

CurveEditor moves onto the base: time is the clip's beats, with the ruler and
bar grid; value fills the height at Fit and zooms with Ctrl-Shift, as row height
does in the roll.  Its play region is the loop strip the roll and the wave
editor use, in place of the white markers band.

LaneView splits in two: `LaneStack` for the Lanes stack (rows, labels, groups,
clips, ghosts, drag and drop, the ruler) and `CurveCanvas` for editing points,
bends and handles.

**Two hosts, one canvas** (Joseph): the Curve component keeps FrameEditor over
`data.frames`, whose spline view is CurveCanvas; a curve clip keeps its points
and opens CurveEditor.  The face and the clip draw through CurveUI.


## Beat Seq as a one-row piano roll

**Content.**  A sequence becomes a note pattern with no pitch:

```
{notes: [{t, dur, vel, pres, chance, range}], play: {from, bars}}
```

Events can be off the grid (Alt places freely) and longer than a grid step.
Overlaps cut the event overlapped (TODO).  SeqKind extends NoteKind: one slot,
no frequency out.  The Beat Seq component and a seq clip both play through it.

**Editor.**  SeqEditor is NoteEditor with one row and no keys: the same tools,
snap, time ranges and loop.  An event is drawn as tall as its velocity, in
`T.steps`, with the dim rest of the bar above it (TODO).  The expression lane
below carries pressure, chance and range.  The Velocity/Length modes go.  The
randomize dialog in the TODO comes later, on this.

**On a lane: the full roll gestures** (Joseph).  NoteEditor's gestures on items
come out into a plain class (`noteEdit.js`) that takes a mapping, a rect and
the items and emits edits.  NoteEditor and LaneStack both drive it, so a beat
clip on a lane is edited with the roll's tools -- and so is a NOTE clip
(Joseph, 2026-09-30).

**Upgrade.**  Step `i` with a velocity becomes
`{t: i · stepBeats, dur: lens[i] · stepBeats, vel}`.  The loop is
`steps × stepBeats` beats, written as `play.bars`.  `div` becomes the editor's
snap (`prefs.seq.snap`).  Saved projects, both seq clips and Beat Seq
components, and `.skwerl-seq` files as they are read.

**What goes:** BeatSeqEditor, SeqRow, seqMedia, `stepAt`/`newStep`,
`paintSteps`/`paintStepLines`, `SEQ_MODES`, LaneView's steps section, the V/L
badge and the machinery under it (`ClipPaint.modes`, `clip.mode`,
`LanesEditor.onMode`).

**VoiceSpread** saves its bars as `.skwerl-seq` (`mediaKind: 'seq'`, its
values written as `vels`).  It needs a format of its own, or to read and write
events on its grid.  BarGrid stays for VoiceSpread, ChordBars, HarmBars and
ChordGrid.


## Sample

SampleEditor moves onto the base: time in seconds with the bar ruler, the loop
in the ruler.  The Sampler's face at panel size, a sample clip and a library
document are the three hosts of one contract; SampleClipEditor, SampDocEditor
and WaveformPlot's editor branch shrink to it.  The destructive file mode (a
library audio file) stays, as a mode.  Last, being the biggest and the most
likely to break.


## Colour

`ui/theme.js`, grown out of `laneTheme`, holds every canvas colour, in sections:
the stack, labels and groups, clips, editor chrome (ruler, grid, loop, head,
cursor, band, selection), notes and keys, steps, curves, waveforms.  It also
sets CSS custom properties at startup, so the Stylus chrome of every editor and
panel bar reads the same values.  No colour literal in a painter or an editor's
style; a test fails on one, as the help drift test does.

**The lane look wins** (Joseph):

- steps: `T.steps`, not SEQ_MODES' blue and green (which leave the engine)
- waveforms: `T.wave(hue)`, not the wave editor's magenta per channel
- the play head: `T.head` in every editor and on the Lanes face.  A
  component face that draws one head per voice keeps `voicePen`.
- the band select: `T.band(hue)` everywhere
- region and clip headers: `T.clipHead`/`clipHeadOn` (WaveView has them as
  literals)
- scrollbars: `T.bar`/`T.thumb`, drawn (see The editor base)
- the piano keys' root: one colour (the roll's `#ffd24a` and NoteMask's
  `#ffd700` today)


## Naming

- Code is named after the stored kind: `Note*`, `Seq*`, `Curve*`, `Sample*`.
- **"curve" means a curve** (the TODO): nothing generic is called
  curve-anything.  `openCurve` -> `openClip`.  The Lanes state port stays
  `state.curve`, being stored.
- **"lane" means a Lanes track.**  The roll's velocity/pressure lane is the
  expression ROW.
- **"sample" is audio, "wave" is a wavetable.**  WaveEditor/WaveView/
  waveSource/WaveformPlot become Sample*; `sampDoc` -> `sampleDoc`;
  `algo/WaveDoc` (a sample buffer) gets a sample name.
- One word, one meaning: `snap` is always beats; `bag` is always a data
  object and `path` an edit path; `sel` the selection; `fit()`; every editor
  emits `close`.  `pattern` is the content, `bank` the index into
  `patterns`.


## DSP

`PlayClock` takes the loop copied into PianoRoll.js, BeatSeq.js, Lanes.js and
Curve.js -- the phase-delta integration, the groove, `head.run`/`gate`/`at` --
and the Sampler's per-voice version uses it.  Lanes plays every clip through its
kind (see The kinds).


## Bugs found on the way

Checked:

- The roll opened on a clip reads and writes its settings in the LANES
  component's `data`: Lanes' `snap: true` reads as a snap of one beat
  (`elData(comp, {})` falls back to `comp.data`).
- ...and its Save writes the whole Lanes component (`mediaComp` takes
  `comp.type`).
- Neither the roll nor the step editor has a play head on a clip:
  `panels/Lanes.vue` passes neither `head` nor `config`.
- The clip menu's Clear is offered for every kind and writes a flat curve's
  `points` onto note, seq and sample clips.
- `LaneView.onUp`'s second `mode == 'mark'` block can never run.
- `LaneView.onWheel`'s comment says the wheel scrolls; the code zooms.

Reported by the survey, not checked:

- The step editor's `sweep` is one setting for every seq clip in a Lanes.
- The roll's audition goes to Lanes, which has no `onNote`.
- `WaveEditor.toolNote` divides a fade's seconds by the rate again.
- `WaveEditor.liveGain` applies a region's gain on top of a mix that has it.
- `panels/Lanes.vue`'s `lane()` reads `ui.index`, a constant 0.

All but the dead code are fixed by the phase that moves the code they are in.


## Order

Each phase leaves the tests passing and is checked in the browser before the
next.  Phase 1 moves files, so it waits for the current uncommitted work to be
committed.

1. **Moves and renames**, nothing else: the folders, `clipKinds`/`clipPaint`/
   `curvePaint`/`curveLane` split per kind, the second `paintLoop`/`paintEdge`
   renamed.
2. **The host contract and the kind methods**: one set of props, `prefs` with
   their upgrade, `payload`/`clear`/`save` on the kind, Lanes playing through
   `kind.play`.  Fixes the bugs above.
3. **The theme**, and the literals out.
4. **The editor base**, lifted out of the roll with no change in what it does,
   plus the drawn scrollbars -- the roll's first, then the Lanes stack's in place
   of its native scrolling.
5. **The curve editor on the base**, and LaneView split in two.
6. **Beat Seq as one row**: the content, its upgrade, SeqEditor, gestures on the
   lane for beat and note clips, VoiceSpread's format.
7. **The sample editor on the base.**
8. **PlayClock.**


## Log

### Phase 1 -- moves and renames (2026-09-30)

Nothing changed in what the code does.  Done by a script, run on a copy of the
tree first, then on the tree.  The script handled:

- **Moving files**, with every import path recomputed from where each file now
  lives.
- **Splitting the multi-kind modules** by top-level declaration.  Each
  declaration's comments went with it, and each new file imports what it uses.
  Every importer was sent to the module that now holds each name.
- **Renaming** the classes (`NoteClip` -> `NoteKind`, `CurvePaint` ->
  `CurveUI`, ...), `paintOf` -> `uiOf`, `paintForMedia` -> `uiForMedia`, and
  the editors and faces after their files.  The help areas followed: renaming
  the `ui/*.md` files keeps each area answering to its component's `name`.
- **Updating path and `module.symbol` references** in comments.

Where things went:

- `engine/clipKinds.js` -> `engine/kinds/`: `ClipKind.js` (the base,
  UnknownKind, `EPS_T`), a file per kind, and `index.js` (KINDS, kindOf,
  blankClip, clipFrom, storedBars).
- `ui/clipPaint.js` -> `ui/kinds/`: `ClipUI.js` (the base, BlankUI),
  `index.js` (uiOf, uiForMedia, drawClip, clipSpec), and `<kind>/<Kind>UI.js`.
  Each of those holds its kind's painters out of curvePaint:
  - NoteUI: `paintNotes`
  - SeqUI: `paintSteps`, `paintStepLines`
  - CurveUI: `paintCurve`, `paintBends`, `paintDot`, `paintPoints`,
    `paintHandles`
  - SampleUI: `paintWave`, `paintSamples`, `DocAudio`, `docPeaks`, `clipArt`
- `ui/curvePaint.js`, the rest of it:
  - `editor/chrome.js`: grid, head, cursor, band, markers, hold, labels,
    readouts.  Its `paintLoop` is now `paintLoopTint`.
  - `editor/ScrollBars.js`: `SB`, `paintBars`.
  - `lanes/lanePaint.js`: label column, groups, add button, clip header,
    gaps.  Its `paintEdge` is now `paintRowEdge`.
- `ui/curveLane.js` -> `ui/kinds/Lane.js` (unchanged, curve hit tests
  included, until phase 5) and `ui/lanes/rows.js` (`Rows`, `PAD`, `RIM`,
  `PADX`).
- `ui/curveZoom.js` -> `editor/Axis.js` (`zAxis`) and `editor/ScrollBars.js`
  (`thumbOf`).
- `ui/rollTools.js` -> `note/noteTools.js`, `lanes/laneTools.js`,
  `sample/sampleTools.js`, and `editor/tools.js` (`selTables`).
- Moved whole:
  - `rollDraw` -> `note/noteDraw.js`
  - `laneTheme` -> `ui/theme.js`
  - `loopPaint`, `timeline` -> `editor/`
  - `LaneView`, `LanesEditor` -> `lanes/`
  - curve: ClipEditor -> CurveEditor, Curve.vue -> CurveFace, curveEdit
  - note: PianoRollEditor -> NoteEditor, PianoRoll.vue -> NoteFace
  - seq: BeatSeqEditor -> SeqEditor, BeatSeq.vue -> SeqFace, SeqRow,
    seqMedia
  - sample:
    - WaveEditor -> SampleEditor, WaveView -> SampleView,
      WaveformPlot -> SampleFace
    - waveSource -> `samplePeaks.js`, SampDocEditor -> SampleDocEditor
    - SampleClipEditor, sampleBag, clipSource and RegionEdit moved as they
      are

**Left for the phase that rewrites the code they are in:**

- `sampDoc` and `algo/WaveDoc` (phase 7)
- `seqData` (phase 6)
- splitting LaneView and Lane's curve hit tests (phase 5)
- the CurveFace/LanesFace split and names inside files such as `openCurve`
  (phase 2)

**Tests.**  `test/lanes.js` now loads `paintWave` through the mirror, as
lanescomp does.  It sits beside the media stack now, which pulls in the FFT's
`.wasm`.

**The trap.**  A symbol renamed where it is defined (`paintEdge`,
`paintLoop`) had its IMPORT renamed and its calls left alone.  LaneView threw
on the first draw of the Lanes panel.  Build, suite and all six checkers
passed with it: none of them sees a free name used and never imported.  The
headless browser found it.  After the fix, a scan of every file for every name
the split modules defined found none unimported.

**Checked:**

- The build.
- The suite: the same failures as before (drums 2, help 6).
- `check.sh`: the same findings, at the new paths.
- The browser, headless: bass-grinder, psi-test and nightbloom-3 loaded.  Each
  component's panel opened: NoteEditor, SeqEditor, FrameEditor/FrameSpline,
  SampleEditor, LanesEditor.  A clip of each kind opened its editor:
  CurveEditor, NoteEditor, SeqEditor, SampleClipEditor.  No console errors.


### Phase 2 -- one host contract, kinds that answer for themselves (2026-09-30)

**Every editor takes `{compID, comp, el, head}`** and emits `close`
(NoteEditor, SeqEditor, CurveEditor, SampleClipEditor).  `el`, not the plan's
`path`: see Hosting an editor.  An editor works out from its element whether
it owns banks (`banked`: the doc has `patterns`) and where it writes.
`panels/Lanes.vue` builds the element from the kind's `payload` -- its
`PAYLOAD` table and its `key == 'notes'` branch are gone -- and hands every
editor the Lanes' head in the editor's own units (`ClipUI.headOf`: beats into
a pattern, steps, 0..1 of a curve; -1 for a sample, whose editor plays its
own).  NoteFace and SeqFace pass their own heads the same way.  The curve
editor draws the head through `playheads`, which is in the curve's own t: the
LaneView `head` prop is in window units and would ignore its zoom.

**Settings under `data.prefs.<kind>`** on the host (`ui/editor/prefs.js`),
written with no undo entry, the missing parent written whole: a patch cannot
`set` under a key that is not there.  `upgrade.fixEditorPrefs` moves them:

- PianoRoll: scale, root, scaleLock, channel, snap, lane, fold -> `note`
- BeatSeq: sweep -> `seq`
- Curve and Map: logTime, snap, gridDiv -> `curve`
- Lanes: curveGrid -> `curve.gridDiv`, logTime -> `curve.logTime`.  Its own
  `snap` stays; the curve clip editor has a `curve.snap` of its own now.

The PianoRoll's inspector controls, `faces/PianoRoll.json` and `mediaSave`'s
MIDI channel read the new paths.

**The kinds answer.**

- UI half: `payload`, `clear` (curve flat, notes and steps emptied; null for a
  sample, which disables Clear), `headOf`.  NoteUI got `save = 'PianoRoll'`,
  and the roll saves through it: on a clip it had saved the whole Lanes.
- Engine half: one `kindTag` for the `kind` field, where three places wrote
  `kind == 'curve' ? {} : {kind}`.

**Lanes plays through the kinds.**  `ClipKind` declares a port API: `port`,
`idle`, `ready`, `lane`, `prepare(clip, ctx)`, `play`, `rest`, `begin`, `end`.

- CurveKind holds its value where the head stops and in gaps.
- NoteKind owns the note port: voices, holds, voice claims, audition.
  SeqKind feeds that port (`port` = NoteKind) and works out its own cycle.
- SampleKind opens its source and plays it (was `Lanes.playAudio`).

`Lanes.js` builds one port record per lane and output, and runs one loop
(`playPort`) with the cached region lookup the curve path had.  The note path
used to allocate an array per sample.  A/B against HEAD, sample-exact, six
projects, 375 ports (27 curve, 44 note, 2 audio live), an edit mid-play: no
difference.

**Audition from a clip.**  The roll sends its pattern's path with each note.
`Lanes.onNote` plays it on that lane through `engine/Audition.js`, which the
PianoRoll uses too: its `preview`/`spareVoice`/`previewHas` moved there.
Tested in lanescomp.

**LanesFace.**  The lane element is `ui: 'lanes'`, drawn by
`ui/lanes/LanesFace.vue`.  CurveFace lost every `song` branch.
`upgrade.fixLaneFaces` converts a stored `curve` + `song` element.

**Fixed:**

- The roll on a clip read the Lanes' `snap: true` as one beat.
- The roll on a clip saved the whole Lanes.
- No play head in any clip editor.
- Clear wrote curve points onto every kind.
- The Lanes panel opened on lane 0 whatever was clicked: it read `ui.index`, a
  constant 0; the row is `ui.grow`.  LanesEditor follows `lane` after mount
  too.
- The curve clip editor's snap was the stack's.
- `openCurve` (it opens every kind) is `openClip`.

**Tests.**  lanescomp reads `comp.ports` where it read `lanes`/`notes`/`audio`
and calls `prepare`/`play` with their new arguments.  New:

- upgrade: the settings move
- lanescomp: audition on the clip's lane
- curvedoc: a settings edit as the editor writes one

The browser, headless with autoplay allowed:

- Settings land under `prefs` on the right host.
- The Lanes' own `snap` is untouched by the roll's.
- Save names a PianoRoll and one pattern.
- Auditions carry the path.
- The heads move in each editor's units while the transport runs.
- Clear per kind, and its undo.
- The panel opens on the lane clicked.
- LanesFace draws each lane's clips.


### Phase 3 -- one theme (2026-09-30)

**`ui/theme.js` holds every colour** of the editors, the lanes, the clips,
their rulers and the library preview, in sections:

- the stack, the label column, clips, and what is in them (by hue)
- the editors' chrome: rulers, loop strips, ranges, heads, cues, readouts
- the piano roll: rows, grid, notes, keys, the expression lane
- the step editor, the sample editor's scale, the library preview
- the CSS chrome: bars, buttons, fields, focus, record, dirty, empty, busy

`applyTheme()` runs at startup (main.js) and sets every string token as a
custom property, `barInk` as `--bar-ink`.  The Stylus of every editor, of the
faces and of base.styl's `.panel-bar` reads them.  `NOTECOL` left
voiceColor.js; the engine's `SEQ_MODES` lost its colours.  lanePaint's tint
mixes up from `T.plot` rather than a copied 20.

**test/theme.js** fails on a colour literal anywhere in ui/kinds/, ui/lanes/,
ui/editor/, MediaPreview.vue or seqData.js.  About 230 were replaced: three
agents, one per group of files, working from a token list and a mapping.

**The lane look won** (Joseph).  What looks different now:

- steps: cyan `T.steps`, not blue and green
- the wave editor's waveform: cyan, both channels, not magenta per channel;
  its head white, not green; its background the plot's grey
- band selects: `T.band(hue)` in the roll, the steps and the wave editor
- time ranges, the roll's and the wave editor's selection: the Lanes' blue
  range, not amber or cyan
- region headers and frames: the clip tokens
- the Lanes face's head: white, not the voice's cyan
- the curve clip editor's region markers: the amber of every other loop
- the roll's ruler: the Lanes ruler's colours
- the roll's cut guide and mark: `T.cut`, orange
- the roll's toolbar `.on`: every other bar's
- NoteMask's scale root: the roll's amber

Also, from the token values: the roll's record button's text is `--bar-ink`,
and `.panel-bar`'s separator went #333 -> #444.

Checked: theme test, build, suite (the same failures as before), checkers
(mixin noise only), screenshots of the roll, the Lanes panel, the Beat Seq and
the Sampler panels.

Left: the roll's `.pr-bar` inner-border rule now sets the same colour as the
one above it; the bar itself is replaced in phase 4.


### Phase 4 -- the view, the bars, the bar (2026-09-30)

**`ui/editor/Axis.js` `Axis`**: `scale` px a unit and `start`, and what they
become -- `zoomAt` (the unit under the pointer held), `zoomBy`, `panBy`, `fit`,
`clamp` (least scale, `pad` of overhang, `whole` units for a folded roll),
`least`, `rescale`.  Arithmetic only: a view keeps its own reactive fields.
The roll's zoom, pan, fit, ruler zoom, resize and clamps are written on it;
`ppbOf`, `mostBeats`, `span`, `clampTop`, `clampFold` are gone.  A/B against
HEAD's roll, 22 steps of zoom, pan, fit, fold and resize: the same view at
each.  `zAxis` stays beside it for LaneView until phase 5.  test/axis.js.

**Drawn scrollbars**, `ScrollBar` in `ui/editor/ScrollBars.js`: a bar's rect,
the room it scrolls through, the part on show, `flip` for an axis that grows
up; `thumb`, `hit`, `startFor`, `paint`.  `paintBars` went, `thumbOf` and `SB`
stayed.

- **The roll**: both axes, drawn with the scene, the grid `SB` less each way
  (`vw`/`vh` in noteDraw).  Room: twice the extent across, the 128 rows (or
  the folded ones) down.  A press on a bar jumps, on the thumb drags; a press
  in the strips off a bar is ignored.
- **The Lanes stack**: its native scrolling is gone -- `.lane-hbar` and its
  spacer, `onHBar`, `syncBar`, `hbarW`/`hbarAt`, `HBAR_MAX`, `onScroll`,
  `left`, `gridStyle`, `canvasStyle`, the sticky canvas over a `stackH`
  spacer.  The canvas fills `.lane-grid` and draws both bars.  LaneView takes
  them from its host through a `scroll` prop (`[c0, c1, z0, z1]` per axis) and
  emits `scroll`; with none it draws its own zoom's, as the curve editor's.
  A plain wheel scrolls the stack, Shift pans, Ctrl zooms time, Ctrl-Shift
  the lane height -- as before.
- **The curve clip editor**: its own bars, as before, shown when zoomed.
- **SeqEditor, SampleEditor**: none yet (phases 6, 7).

**`ui/editor/EditorBar.vue`**: back, Open/Save, Undo/Redo, a rule -- rendered
INSIDE each editor's `.panel-bar`, so the bar and its help stay the editor's.
Undo/Redo go to the injected edit host, or to the editor's own stack given as
`steps` (SampleEditor on a library file).  In NoteEditor, CurveEditor,
SeqEditor, LanesEditor and SampleEditor.  The roll's hand-made bar is a
`.panel-bar` now: `.pr-sep` -> `.pb-rule`, its CSS down to layout and its own
widgets.  NoteEditor.md lost the four `tool.*` sections the shared buttons
answer for (help 222 -> 218).

**Not lifted, waiting on a second editor to take it** (phase 5): the ruler,
tools on the left button, the selection, the clipboard, `echo.js`, the
time-range ops.  Lifted from the roll alone they would be the roll's code in
another file.

Checked: axis test, build, suite (the same failures as before), checkers
(mixin noise only).  The browser: the roll's bars jump and drag on both axes;
the Lanes' wheel scrolls, Shift-wheel pans, a bar press jumps; the bar in all
five editors, no warnings.


### Phase 5 -- the curve editor on the base; LaneView split (2026-10-01)

**The view base, `ui/editor/editorBase.js`**, out of the roll: the wheel (the
column picks the axis, Ctrl zooms, Shift the other one), the middle-button pan,
the drawn bars, the ruler's drag-zoom, the loop's edges taken in the ruler, the
rescale on a resize, the clamp.  A host keeps its own view fields and answers
a few hooks (`timeAxis`, `crossAxis`, `timeRoom`, `crossRoom`, `clampCross`,
...).  The roll adopted it first.  A/B: its fit is exactly the formula for the
canvas it is in; the phase-4 run's numbers differ by the canvas, which was 9px
wider and 10px taller in that session.  The ruler and the time grid are
`chrome.paintRuler`/`paintTimeGrid` now, so the roll's face draws the same grid.

**The gesture base, `ui/editor/ItemEdit.js`**, out of the roll: the tool on the
left button, the selection, the region a band or a Time drag leaves (its edges
draggable), the 3px of travel, move and Ctrl-copy, the Erase/Cut sweep, the
clipboard, the arrows, Delete, Esc, Ctrl-A.  A kind says what an item is in a
subclass: `NoteEdit` (`kinds/note/noteEdit.js`: resize, Draw, the expression
row), `CurveEdit` (`kinds/curve/curveEdit.js`: handles, bends, endpoints fixed
in time, a group held back by its neighbours).  A plain class, not a mixin, so
the Lanes stack drives one over every clip on it.

- An edit is a LIST: the entry as it becomes and as the gesture started, the
  host writing `Patch.diff` of the two with the start as the inverse.  Several
  entries commit as one step (`commitAll`).
- **`ui/editor/echo.js`**: what was committed, held until the host says it has
  echoed.  The roll's `pending`/`added`/`pendingList` and LaneView's `pending`
  were four versions of it; the roll now holds the whole list.
- Changed on the way: a click on a note's END no longer snaps it (a resize
  waits for travel, as a move always did); the expression row commits only a
  value that changed.

**`CurveCanvas.vue`**: one curve filling its box, on both bases -- the roll's
wheel (a bare wheel SCROLLS, reversing 2026-09-20), its bars, its tools,
region, clipboard, arrows and Time menu.  Both axes hang over the ends, the
value by at least a dot's radius, so a point on 0 or 1 is not cut in half
(TODO: "Control points on edges are cutoff").  It draws through a Lane built
per read from the two axes, so every painter and hit test is the stack's.

- **CurveEditor** counts the clip's curve in BEATS under the bar ruler, with
  the roll's grid; the play region is the loop strip, edges in the ruler, in
  place of the markers.  The Time menu: loop to range (Ctrl-L), and delete,
  insert or duplicate time -- which changes the curve's `bars`, the region
  carried as the roll's loop is (`curveEdit.deleteSpan`/`insertSpan`/
  `duplicateSpan`, the joins as steps).
- **FrameSpline** and **CurveFace** (with room) are CurveCanvas too.  A Map has
  no log-time toggle any more: its t axis is not time (`timed`).

**`ui/lanes/LaneStack.vue`**: LaneView less its one-curve half -- no zoom
window, markers, axis labels, voice heads or reset.  A curve clip's points are
CurveEdit's, the same gestures as the panel.  Changed: Shift on a point ADDS
(it toggled), and a point is hit only on the clip under the pointer -- it was
the row's first clip, which on a Lanes scrolled along hit points that were not
on screen.  A band in the stack takes clips only.  LaneView.vue is gone.

Also: Lane.js's curve hit tests are `curveEdit.hitPoint/hitCurve/hitHandle`;
`zAxis` is gone (Axis does the zoom); `PAD` lives in Axis.js; the tool list and
the Time menu are `editor/tools.js`'s (`toolModes`, `TIME_MENU`).  Help:
CurveCanvas.md and LaneStack.md replace LaneView.md; CurveEditor.md tells of
the loop.

**Tests**: `test/itemedit.js` (new, 40 checks: both kinds through a host with no
canvas, the curve's time ops, one step across entries).  lanes.js calls the hit
tests where they now are; tools.js keeps the thumb and loses the zoom; wave.js
takes PAD from Axis.

Checked: build; suite, 109 pass, drums and help as before; checkers, mixin
noise only.  The browser, headless:
- the roll: move, undo, Ctrl-copy, band, Delete, double-click, Time range,
  Erase, Cut, resize, Draw, paste, nudge, the expression row;
- the curve clip editor: the same, plus the wheel, the region's edges and the
  Time menu;
- the stack: move, double-click, right-click on an on-screen curve clip;
- a Curve's panel.
No console errors or warnings.

**Not done:** the editors' ruler is the roll's numbered strip (`drawRuler`),
not the song's Timeline -- two rulers still, the song's and an editor's.  A
Ctrl-copy in the stack spans clips, but the stack's band never picks points.


### Phase 6 -- Beat Seq as one row (2026-10-01)

A sequence is a note pattern with no pitch, `{notes: [{t, dur, vel, pres,
chance, range}], play: {from, bars}}`, on a Beat Seq's banks and on a seq clip
itself (the clip IS the pattern, as a note clip is -- no `seq` key, no `mode`).
`SeqKind extends NoteKind`: one voice, freq 0 (`slotsFor(..., pitched=false)`),
an event starting inside another cuts it, and a pass over the loop is an onset
so an event filling its loop still retriggers.  `phased` like a note clip now:
a trimmed clip keeps its events where they were in time.  BeatSeq.js plays it
with the roll's clock and PlayHead, one scratch voice copied to every active
voice.

**Upgrade** (`upgrade.fixSeqEvents`): steps → events through
`engine/seqSteps.js` (`stepsToEvents`, `isSteps`, the old `stepBeats` /
`nearestDiv`), the step size → the editor's snap (`prefs.seq.snap`), sweep and
a clip's view mode dropped.  `oldSeq` counts only a pattern OF STEPS with no
`div` -- it counted every events pattern as pre-lanes and emptied it.  A
`.skwerl-seq` of steps is read as events wherever it is opened
(`SeqKind.patternsOf`).

**UI**: `SeqEdit extends NoteEdit` -- velocity is the cross axis, an event is
taken anywhere in its column, overlaps are `cut` on commit (two starting
together: the one the edit put there).  `SeqEditor` is NoteEditor told
`pitched: false`: one row, no keys, record/step/scale/lock/fold/invert gone,
expression row pres/chance/range.  A `.js` and not a `.vue`: plugin-vue gives a
template-less SFC `render: () => {}`, which beat the inherited one and drew
nothing.  SeqFace extends NoteFace and must restate `panel`/`panelMin`
(`viewFor` reads the raw option, which `extends` does not reach).  Both
painters are `SeqUI.paintEvent`: as tall as the velocity, the rest of the
column dim.  NoteEdit gained `dbl` (writes a note, a step long) and `written`,
and a hit in any time round of a looping clip.

**The stack**: one ItemEdit per UI kind (`ClipUI.Edit`, `editHost`, `mapOf`,
`drawn`, `inset`), so note and seq clips take the roll's gestures in place as
curve clips took the curve editor's.  `change`/`preview` carry `{lane, key,
items, prev}`.  Gone: the steps machinery, the V/L badge, `badgeOf`, the step
theme tokens, SeqRow, seqMedia, seqData, SEQ_MODES.

**VoiceSpread**: its own `.skwerl-spread` (`{spread, mode, bipolar,
values}`); an old `.skwerl-seq` spread still opens.

**Help**: SeqEditor.md rewritten; BeatSeq.md and LanesEditor.md for events;
`test/lib/uiRefs.js` gives an `extends:` component its parent's refs.

**Tests**: seq.js rewritten (70 checks); upgrade, lanescomp, voices for the new
shape -- lanescomp's note-painting case had been passing on an empty list
(`paintNotes`' old signature); itemedit gains SeqEdit, `cut`, NoteEdit's
double-click and the looping hit.

Checked: build; suite 109/111, drums and help as before; checkers, `extends`
noise only.  Browser: psi-test's Beat Seqs upgraded, the panel's
double-click/drag/right-click/undo; drum-demo's seq clips and bass-grinder's
note clips edited on the stack (hit, pick, right-click, double-click, undo);
VoiceSpread save and both opens.  No console errors or warnings.


**Follow-ups, his answers (2026-10-01):**
- An item narrower than two handles has NO ends (`noteEdit.endAt`): all body,
  moved and velocity-dragged, resized zoomed in.  A 16th on a lane was all
  edge before, resizable only.
- Fit and open frame the notes AND the loop.
- The sequence editor's key column is a velocity scale (the sample editor's
  scale colours).
- `ClipKind.phased` is gone; every clip has a phase.
- What is WRITTEN on the stack floors into its step, as in the editors: the
  rounding goes through `Lane.snapT(t, round)` → a lane's `snapTo` →
  `transport.snapPos`.  CurveCanvas uses `CurveUI.mapOf`; the stack's dead
  curve-host methods (which still emitted `points`) are gone.
- A bank switch mid-event stays an onset where the head lands (his call).

Checked: suite 109/111 as before; browser -- the one-beat sequence opens framed,
a 16th on a lane drags its velocity, a lane double-click at 12.8 beats writes
at 12.


### Phase 7 -- the sample editor on the base (2026-10-01)

His picks: bars on top and seconds below; the VIEW onto the base and the
region gestures left as they are (ids, not indexes; stretch, fades, value
tools); loop edges in the ruler only; `WaveDoc` -> `SampleBuffer`.

**Renames.**  `engine/sampDoc.js` -> `sampleDoc.js`, every `sampDoc` with it
and `isSampDoc` -> `isSampleDoc`; `algo/WaveDoc` -> `algo/SampleBuffer` (the
stored type id `'WaveDoc'`, a wavetable document, untouched); test/sampdoc.js
and wavedoc.js -> sampledoc.js and samplebuffer.js.

**SampleView takes editorBase** in an editor (`editing`, was `zoom`): an Axis
over the host's window, held in `win` until the host hands it back -- and
clamped in `setTime`, never in `draw`, where an emit per draw would loop with
the host.  The roll's wheel, the middle button's pan (the Shift-drag pan is
gone), a drawn horizontal bar, the bar ruler with its zoom drag, double-click to
fit (`@fit` -> `zoomAll`) and the loop's flags.  The loop's edges are the
ruler's alone, snapped by the editor (`snapAt` -> `SampleEditor.snapPoint`,
which `snapRange` now uses for each end).  Seconds in the gutter under the wave;
`barsAt` gone, `gridAt` positions only.  The prop is `playLoop` ({start, end});
the base's `loop` is computed from it.

**editorBase**: `RULER_H`, and `noCross` for an editor with nothing down (the
sequence, the sample) -- SeqEditor's own copies of it gone.  `viewW` takes the
vertical bar off only where one is drawn: the sequence's fit had been a bar's
width short.

**One tick rule.**  `transport.tickStep(pxPerBar, pulses)`, which the song's
ruler (`ticks`) and every editor's (`chrome.paintRuler`) use: a number every 2^k
bars, at least 46px apart, bar and beat lines once 8px apart.  The editors drew
every bar, which a minutes-long sample turned into a smear of numbers.

**One envelope.**  SampleView's two band routines are `SampleUI.paintEnvelope`.
The lane's `paintWave` keeps its own data path (mono, `DocAudio`/`docPeaks`):
the editor reads the source's peak pyramid per channel, which is what keeps a
long file cheap, so the two share colours and not code.

**Two of the reported bugs, confirmed and fixed.**  `toolNote` divided a
region's fade length -- already seconds -- by the rate again, and read the
direction off `3:in-end`, so a region's fade in said "fade out".  `liveGain`
put the picked region's gain and fades over the whole document's mix, which
already carries them (a drag's too, see `liveDoc`).

Help: SampleEditor.md (the wheel, the ruler, seconds below, the loop's flags,
the playhead's colour).

Checked: build; suite 109/111 as before.  Browser: the Sampler's panel in
psi-test -- wheel, Ctrl-wheel, ruler double-click, a loop end dragged in the
ruler (snapped, one undo), the bar; a chopped sample clip in bass-grinder (a
shipped impulse response standing in for the user's kick, which this profile
does not have).  Not checked: SampleDocEditor (nothing shipped opens in it).


### Phase 8 -- PlayClock (2026-10-01)

`PlayHead.step(gate, mode, now, rate, span)` is the gate every player normalled
by hand: an edge starts it, ungated the looping modes run from the clock's zero
and the finite ones sit idle.  True where a run began, which the Sampler's
voices start clean on (`newRun`).  `PlayClock`, beside it, is the wired phase
counted into beats -- the copy in the Piano Roll, Beat Seq, Lanes and Curve
(one per voice there).  Lanes still takes no groove and the rest do, as before.
Beat Seq's two passes over the block are one.

A/B, sample-exact, against the tree before the change: 46 projects upgraded and
expanded as the app loads them, notes held (22 sound); 12 graphs wiring a phase
and a gate into the Piano Roll, Beat Seq, Lanes and Curve, in loop, one-shot and
bounce; every Lanes port of six projects (375, 73 live) ungated, and gated with
a phase at 1.5x the song in trigger and bounce.  No difference.


### After phase 8: one note painter, one ruler, the names (2026-10-01)

**One note painter.**  `NoteUI.paintNote(ctx, box, note, {on, off, name})`
draws a note on a lane and in the roll: brightness by velocity, the selected
and off-scale fills, a frame -- dashed where it may not sound -- and its name
where it fits.  `noteDraw.drawNote` and `paintNotes` call it; `nameNote`,
`NOTECOL` and `NOTEOFF` are gone.  A frame now needs a note taller than 4px
(it was 2 in the roll), so a lane's thin notes stay solid and the roll's
tightest zoom loses its frames.

**One ruler painter.**  `chrome.paintTicks` draws the bars, beats and numbers
for the song's Timeline and every editor's ruler, clipped to its box, in the
Timeline's look (beat lines full height, numbers at 10px).  `paintRuler` is
that with an editor's background and edge.  Beat lines are now the counted
pulses in the Timeline too, as `tickStep` already measured them: a bar of 6/8
draws six and not three.

**Names.**  The roll's expression strip is the expression ROW: `EXPRH`,
`exprOn`, `exprTop`, `drawExpr`, `EXPRS`/`EXPR_DEF`/`EXPR_SEL`, `startExpr`,
`resetExpr`, the host's `expr`, the help's `part.expr` -- `expr` and not `row`,
which the roll already uses for its pitch rows.  The stored pref key is still
`lane`.  Sample code is named for samples: `sampleEdit`, `sampleParams`,
`SamplePlayer`, `samplePage`, `sampleStream`, `sampleBlock`, `SampleCache`,
`SamplePreview` (worklet `sample-preview`), `SAMPLE_*` tool tables; `WaveFeed`
and `WaveFeeder` are `PagedFeed`/`PagedFeeder`, `SampleFeed` being the
Sampler's window feed already.  Tests waveparams/waveplayer follow.  Stored
localStorage keys (`waveTool`, `waveSnap*`) unchanged.

Checked: build; suite 109/111 as before; checkers, no import errors; browser
-- the roll's expression row writes a velocity, a note clip lane, the sample
editor plays through `sample-preview`; screenshots of the roll and the lanes.


### Open, as of 2026-10-01

- The sample editor's region gestures, clipboard, band and echo are its own
  (his call for phase 7); ItemEdit would need ids rather than indexes.
- `test/wave.js` still says "wave views" for what SampleView draws.
- SampleClipEditor and SampleDocEditor are the contract's hosts but did not
  shrink further; SampleDocEditor is not browser-checked.
- Colour literals remain in component faces outside this plan (EQView,
  Goniometer, Harmonics and others); the theme test covers kinds/, lanes/ and
  editor/.
- media/shipped.json names `seq`; the server's directory is `seqs` (the build
  prints it; not new).
