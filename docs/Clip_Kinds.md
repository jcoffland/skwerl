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
  seq/     SeqUI.js   SeqEditor.vue   SeqFace.vue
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
lane element stays `ui: 'curve', song: true`; CurveFace hands a `song` element
to LanesFace.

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
props:  compID, comp, path, head
emits:  close
```

- `path` is the edit path to the document: a Piano Roll's pattern, a clip, a
  clip's payload, a Sampler's bag.  The kind's `payload` says which on a clip.
  No `bag`/`lane`/`at`/`el`/`port`/`config` variants.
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


### Open, as of 2026-09-30

Nothing yet.
