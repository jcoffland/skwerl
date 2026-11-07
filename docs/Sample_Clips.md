# Sample Clips

A sample is a DOCUMENT, not a buffer: a file it reads from, the regions it
reads, what is done to each of them, and the stretch of it that plays.

One of those plays on a Lanes lane and one of those is what a Sampler holds.
They are the same thing, saved as `.skwerl-samp`, and nothing about them
depends on how long the audio is.

THE PLAN, and the log as it is built.  All five phases are in, plus two rounds
of editor work below, and every one of them has been driven in a headless
browser and not only in Node.  What is left is in **What is still open**, at the
end -- read that first.


## Why

Skwerl has two sample models, split by a five minute line:

|                | held (under 5 min)            | paged (over)                |
| -------------- | ----------------------------- | --------------------------- |
| document       | `WaveDoc`: a real buffer      | `PagedDoc`: a `PieceList`   |
| an edit        | rewrites the samples          | is bookkeeping              |
| what plays     | one flat array, rendered once | int16 pages through a window |
| region effects | any, baked in                 | none                        |

The paged model is the better one and it is already written.  `PieceList` is a
clip described rather than held -- a list of `{src, at, len, gain, invert,
reverse}` where an edit is list surgery, undo carries pieces instead of audio,
and `src` is a NAME that whoever reads resolves.  Delete, trim, silence,
reverse, invert, gain, normalize, copy and paste are all expressed that way
already (see `algo/PieceList.js`, `algo/pieceEdit.js`).

What it could not express is the resynthesising four -- fade, stretch, pitch,
resample -- so those live as one set of values for the WHOLE document
(`algo/sampleParams.js`), and a paged clip is refused them entirely
(`MediaResolve.decode`).  That refusal is the seam, not a fact about long files.

So: the piece list becomes the only model, the effects move onto the piece, and
both players read through one reader.


## What a sample clip is

```
{ samp: 1,
  src:   'user:sample/hits/break.wav',   // the audio it reads
  name:  'break',
  slip:  0,            // seconds, + or -, added to what every region READS
  seq:   4,            // the next region id to hand out
  regions: [{
    id:   1,           // which region it IS, for as long as it exists
    at:   0,           // where it sits on the doc's axis, seconds
    from: 0.5,         // ...and what it reads out of the FILE, seconds
    to:   1.25,
    fx:   {gain: -3, invert: false, reverse: false, norm: null,
           pitch: 0, stretch: 1, algo: 'resample',
           fadeIn: {len: 0, curve: 1}, fadeOut: {len: 0, curve: 1}},
  }],
  play:  {from: 0, to: 2},               // what plays, and what is displayed
}
```

**The names avoid the clip spine's.**  A document lives ON a clip, and a clip
already has an `at`, a `len`, an `off`, a `span` and a `loop` of its own
meaning other things entirely (see `engine/clips.js`).  So the file offset is
`slip` -- what a DAW calls sliding audio under a clip, which is exactly what it
does -- and the play region is `play`.  The conversion writes over the bag it
was given rather than replacing it, and a test drives it with a real clip and
checks every placement field is untouched.

**Seconds, everywhere in the document.**  A project saved at 48k and opened at
44.1k would read every region from the wrong place if the numbers were frames:
`samples()` resamples to the engine rate on decode.  Seconds also survive the
file being swapped for one at another rate, which is a thing this format is
for.  Frames are what a READER works in, and `framesOf` is the one place the
two meet.

The one unit that converts rather than carrying over: a fade's `len` was FRAMES
of the rendered buffer in `sampleParams` and is seconds here, so converting an
old bag needs the rate and drops the fade where it has none.  480 read as
seconds is eight minutes.

**A gap is not a piece.**  Where no region covers the axis there is no span,
and a reader writes silence.  `PieceList` needs a `SILENCE` source because it
is SEQUENTIAL -- a piece's position is the sum of the lengths before it, so a
hole has to be filled by something.  A document places every region explicitly,
so it does not.

**Regions may overlap only under a fade.**  The reader SUMS what it reads, so a
crossfade is two fades that meet and needs no special case.  `crossfaded` is
the rule -- the overlap must be covered by a fade out AND a fade in, since one
alone is a stretch heard twice at full level -- and the editor is what enforces
it.

**The play region is the document's.**  Not the clip's, not the Sampler's ports
-- it is saved in the `.skwerl-samp` and it is what both players play.


## Effects

Every one of them is non-destructive and nothing is ever written back to the
file.

| effect        | when                | how                                     |
| ------------- | ------------------- | --------------------------------------- |
| gain          | read time           | a multiply                              |
| invert        | read time           | a sign                                  |
| normalize     | read time           | a gain, from the store's peak envelope  |
| fade in / out | read time           | `sampleParams.curveAt` over the position  |
| reverse       | read time           | the index runs the other way            |
| pitch/stretch, `resample` | read time | `FastResample.lagrange4`, which the Sampler already reads through |
| pitch/stretch, vocoder    | frozen    | rendered once into a store of its own   |

`normalize` costs no scan: the peak over a range is what the store's envelope
answers, and it is already built for drawing.

**A frozen region** is the answer to a vocoder's FFT, which has no business on
the audio thread.  Setting `algo: 'ipl'` or `'pvdr'` renders that region once
into its own page store and points the piece's `src` at it -- which is what
`PieceList` was designed to allow and what a recording's store already is.  It
re-renders when the region's own fields change and nothing else does.  Until it
lands the region plays unaffected, and the editor says it is rendering; that is
the same rule the library picture follows before its fetch arrives.


## One reader

`MediaResolve.decode` stops rendering audio.  The document is already in the
config and crosses with it; what the fetch adds is the window for the file it
names, and the reading happens where the sound is made:

    engine/SampleSource.js   regions + effects + the file's window -> samples

It presents the PLAY REGION as a buffer: position 0 is where playing starts and
`length` is how long it runs, so a Sampler's `start`/`end` are still fractions
of what it plays and a lane still maps clip time onto a length.  That is what
makes it a drop-in -- `sample`, `sampleAll`, `want`, `resident`, `span`, `fits`
and `read` are the window's own names, and a player holds whichever it was
given without a branch.

A CURSOR rather than a search per sample: the region the last read landed in is
tried first, which is a hit for as long as a region lasts.  The list is walked
only where a document HAS an overlap, and nothing allocates -- this runs per
output sample per voice.

For the UI side, the document answers `spansOf(doc, from, to)` instead: what
lies under a stretch of it as runs of the file, which is `PieceList.spans` with
two differences -- a span carries its region's effects, and two spans may
overlap.  That is what a view's peaks and an export walk.

Both callers keep their own arithmetic.  `Lanes.playAudio` still maps lane time
to a position; the Sampler still jitters, sprays and pins.  What changes is the
one line where each of them reads.

**Residency.** Playback walks forward in doc time and each piece walks forward
in file time, so the lookahead `Sampler.pin` already does is the same question
per piece.  Two voices reading regions far apart in a long file can still
collide in the direct-mapped window; that is true today and the answer is the
same one -- clamp into the resident run and count the miss.


## Pages

**Float32 pages, and ONE FORM for every sample.**  The held path goes.

What a component is handed is a `SampleWindow` descriptor, whatever the length:

    decode() -> {_window}          never {_samples}

`SampleWindow` was already both halves of the split.  A held sample is a window
whose `pageBits` is 31, so every position falls in page 0 and the paging
arithmetic folds away; a long one is a window over `slots` pages a worker
fills.  The five minute line never decided how a sample is READ -- it decided
who had to know, and every player carried both branches (Joseph, 2026-09-22).

So a short sample is filled on the main thread, where the audio already is
(`SampleWindow.of`), and is all here before the component sees it: no store, no
worker, no first-play wait.  A long one opens its cache and a server session
exactly as it does today.  A window WRAPS the memory it is given rather than
copying it, so two clips on one file share the audio and Lanes' cache of
windows-per-decoded-array went away with the copy it existed to avoid.

Pages on disk are float32 now.  They were int16 while they were only a picture
to draw and something to monitor -- the real audio came from decoding the
source again -- but a sample is PLAYED through them, so the cache is the
master.  The window a worker fills is already `Float32Array`, so this costs
disk and read bandwidth, not residency: 12 hours of stereo is 16GB instead of
8GB, and 32MB of window holds exactly what it held before.  A cache already on
disk goes on reading correctly, since a store carries its own `bits`.

**What was NOT done, and why.**  The plan said a short sample would get a
memory-backed `PageStore`.  It does not, and should not: the filler worker
opens a store by KEY out of IndexedDB, so a `Map` on the main thread is not
something it could read, and a store for audio that is already in hand is a
copy and an indirection for nothing.  "Paged, and it all fits" IS a held
window.  The uniformity the plan was after is in the READER, and that is
delivered -- one descriptor, one class, no branch in any player.


## Saving, and swapping the file

`.skwerl-samp` joins the `sample` kind, beside `.wav` and `.flac`.  Two
formats in one bucket is how `wavetable` and `curve` already work: they are the
same thing to go looking for, and only a reader cares which it got.

It is a text file, the document above, and it is what Save means in the wave
editor.  Saving audio is Export, which is `sampleStream` walking the pieces and
decoding each stretch again from the source at full resolution -- which is
already written.

Two different commands open a file:

 - **Open** replaces the document: one region over the whole file, no effects,
   loop over all of it.
 - **Replace audio…** points `src` at another file and keeps every region and
   every effect exactly as they are.

The second is what `PieceList` has always been able to do and what
`relink.DROPS` currently forbids, having no way to tell the two apart.


## What goes

 - `algo/sampleEdit.js` -- the destructive ops.  Erase and trim are region edits,
   silence is a gap, reverse and invert and normalize and gain are fields on a
   region.  Nothing is left that rewrites a buffer.
 - The held branch of `MediaResolve.decode`, `sampleParams.derive`,
   `renderParams`, and `_samples` as a thing that crosses to the worker.
 - `sampleBag.editKey` rebuilding a buffer on every edit: the editor draws from
   the store's envelope, so an edit redraws without decoding anything.

`WaveDoc` stays where a buffer genuinely IS the document -- the wavetable
editor, the previews (`wtWave.js`, `FrameEditor`, `XferView`, `SamplePreview`).
`sampleParams` stays as the vocabulary: the fade curve, the algo list, the dB
helpers.  Its values move onto a region.

**Old edits are dropped.**  A bag carrying `edits` loads as one region over the
whole file with no effects, and says so in the error panel, naming the
component and the file.  There are very few of them and none in the shipped
libraries (Joseph, 2026-09-22).


## The Sampler

Its `start` and `end` stay exactly what they are: modulatable signal ports over
0..1 of what it is playing, which is now the document's loop region.  Nothing
in the grain engine changes.  The editor's markers set the LOOP; the ports
window inside it, so modulating a start point still works and a sample clip
saved out of a Sampler carries a region that can be moved.

A take still writes a recording and resets the document to one region over it.


## Phases

 1. **The document.**  BUILT 2026-09-22: `engine/sampleDoc.js`, the extension
    registered, and `test/sampledoc.js` over the arithmetic -- placement, the
    stretch that makes doc seconds and file seconds different numbers, reading
    backwards, `slip`, gaps, the overlap rule, the conversion, and the file
    round trip.  Nothing calls it yet: no UI, no audio, and `upgrade.js` does
    not run the conversion until something reads a document (phase 2).
 2. **Pages for everything.**  BUILT 2026-09-22: `SampleWindow.of` and
    `chansOf`, `decode` handing over `_window` and never `_samples`, the held
    branch gone from Sampler, Lanes and ConvolutionReverb, and float32 caches.
    The Sampler and Lanes still play one region over the whole file, so the
    audio is unchanged: `test/run.js HEAD` says every graph is, and the suites
    that hand a component its audio now hand it a window (`lib/harness`
    `sampleWindow`).  One flaky check fixed on the way: a grain cloud at full
    jitter was asked whether its LAST block made a sound, which is a coin toss
    -- it is asked about the whole run now.
 3. **The reader.**  BUILT 2026-09-22: `engine/SampleSource.js`, and Lanes and
    the Sampler both reading through it.  `decode` stops rendering -- the window
    is the FILE now, and a gain, a fade, a reverse or a resampled stretch is
    applied where the sample is read.  `sourceFor` hands back the window itself
    for a bag that says nothing a window does not, so an unedited sample costs
    nothing and the A/B graphs are flat.  Freezing is not built: a vocoder
    stretch or a pitch shift plays unaffected.

    Two things fell out of it.  A bag is keyed by the FILE now (`wanted`), so
    two components playing one file differently share a decode -- what they
    want is the same file.  And how long a sample IS became a question about
    the document rather than the buffer (`docFrames`), because a stretched
    region is a different number of frames from the audio behind it.

    The conversion is LAZY: nothing rewrites a config on load.  `sourceFor`
    calls `sampOf` with the length the fetch turned out to be, so an old
    `{src, edits, params}` bag becomes a document at the moment it is read, and
    the values carry over.  The edits are dropped and the error panel says so,
    per holder, with the count and the file (`projectErrors.noticed`).
 4. **The editor.**  BUILT 2026-09-22.  The wave editor's axis is the
    DOCUMENT's: each region is drawn from the file it reads, at the place it
    sits, under its own level, and what is between two of them is the silence
    that is actually there.  A press picks the region under it; the values
    panel is that region's and writes `regions[i].fx`; Chop cuts one in two,
    Repeat copies one after itself, Delete removes one, Erase takes a stretch
    out and leaves the hole, Trim keeps only the selection.  Reverse, Flip and
    Normalize became what a region IS rather than something done to a buffer,
    and Silence is gone -- a gap is silence.

    The strip along the top of a region is what MOVES it, and its edges resize
    it; the body still marks a range out, which is the same rule a clip's
    header follows in the lane view.  An edge dragged reveals or hides the
    audio behind it rather than stretching what is there.  The gesture is held
    in `liveDoc` until the drop, so the picture follows the pointer and one
    edit lands.

    Verified in a headless browser: a chop changes no sound (sample for sample,
    read through the code the worker runs), erase leaves a hole that reads
    silence with audio resuming after it, a region drag moves it on the
    document while it goes on reading the same audio, and the values land on
    one region and no other.

    NOT done, and named in section 5: multi-select (the values act on one
    region at a time), cut and paste between documents, and the PAGED editor --
    a file too long to hold still gets the piece-list editor it had, though its
    regions play through the reader like any other.
 5. BUILT 2026-09-22, all but one of it.

    **`.skwerl-samp` is a file the library saves and opens.**  It is the first
    form the save dialog offers for a sample, ahead of the audio ones, because
    it is the only lossless one -- every other form has already decided what
    the sample sounds like.  Opening one takes the whole document: the file it
    names, the regions, the play region and the slip.

    **Replace audio…** points the document at another file and keeps every
    region and every effect.  Open means the other thing -- play this file, and
    forget what was done to the last one -- and the two are separate buttons
    because they are separate intentions.

    **Multi-select and the clipboard.**  Shift-click adds a region to the
    selection (Shift and not Ctrl: Ctrl is the grid's copy drag and never
    reaches the view).  The values act on every selected region and each keeps
    its own copy, which is what makes a chopped sample worth chopping.  Ctrl-X,
    Ctrl-C and Ctrl-V cut, copy and paste them, relative to the earliest of the
    group, at the playhead.

    **Freezing.**  A region asking for a vocoder stretch or a pitch shift is
    rendered once, on the main thread, into a window of its own
    (`engine/freeze.js`); the reader maps document time onto it one for one and
    has nothing left to resynthesise.  Only the resynthesis is baked in -- the
    gain, the fades, the phase and the reverse stay at read time, so moving any
    of them keeps the render.  The key is what went INTO the vocoder and
    nothing else, it is part of what a bag `wanted`, so a change asks for a
    fetch, and the cache is capped rather than pruned to one document: every
    holder shares it.

    **The Sampler's face** needed nothing: its plot is drawn by `envDraw`,
    which has read through the source since phase 3, so it already shows the
    document rather than the file.

    TWO THINGS JOSEPH FOUND, both fixed 2026-09-22:

    **A move was not visible until the next click.**  `WaveView` redraws from
    a list of watched props, and `regions`, `pick`, `picks` and `extent` were
    not on it -- so a gesture rebuilt the region list, the host folded the drag
    in, and nothing repainted until something else that IS watched changed,
    which in practice was the next press moving `sel`.  Four watchers.  The
    commit half was already right: the drag is held in `liveDoc` and one
    undoable entry lands on release -- 9 repaints and a changed canvas while
    the config still said 0.25, then 0.5 committed on release, and the editor's
    own undo takes it back.

    **The block on a Lanes lane drew the file, not the clip.**  What goes to
    the DSP is the file as it is -- nothing is rendered any more -- so the
    envelope `sentPeaks` holds is a picture of the wrong thing the moment a
    clip is chopped, faded, turned down or reversed.  `clipPaint.docPeaks`
    walks the block's own timeline instead: per column, which region covers it,
    where that region reads, and what it is multiplied by there, with a stretch
    no region covers coming out flat.  The file's envelope is handed straight
    back for a clip nobody has edited, so nothing costs anything until it does.

    **...and Play played the original.**  The editor's transport is a worklet
    handed ONE buffer and ONE set of values, which is not a thing a document
    can be said in: it was being given the file plus the picked region's
    settings, so it played the file.  `buildMix` renders the document over its
    whole extent -- through `SampleSource`, so it is the same reading the DSP
    does -- and that is what the worklet, the export and Save-as-audio are all
    handed, with the values sent neutral because they are already in it.
    Rebuilt when the COMMITTED document changes (`docStamp`), not per drag
    frame.  Verified by spying on what leaves for the worklet: peak 1 for the
    plain sample, 0.1363 after erasing the first half and dropping the rest
    12dB.

    The same change fixed a quieter one: `refresh` was rendering the picked
    region's stretch over the whole file, so a vocoder stretch on one region
    stretched the editor's whole buffer -- invisible until a region had one.

    KNOWN, and the price of the mix: a gain or a fade being DRAGGED is no
    longer heard until the drop.  It is seen live, and a worklet applies one
    value over one buffer -- which is the wrong sound for every region but the
    one being dragged.

    **A normalized region crashed every lane holding one.**  `level` reads the
    window to work out what to normalize BY, and the block painter has no
    window -- it has the file's ENVELOPE.  The comment above that function said
    a caller without one gets the region anyway; the code did not, and every
    render of a lane with a normalized clip threw on `win.chans`.  Two halves
    to the fix: the guard the comment promised, and an envelope handed in as
    something that can be measured (`clipPaint.peakWin` -- a window answers two
    questions and an envelope answers both, coarser, which is all a picture
    needs).  The editor has the file itself, so it passes a real window and
    caches it against the channels it was built over.

    **The region gestures, as Joseph asked for them (2026-09-22).**  Ctrl now
    reaches this view where there are regions -- there is no grid behind the
    panel to hand it to -- so Ctrl-click adds one to the selection and Ctrl-DRAG
    copies what is selected.  The two are told apart the way the grid tells
    them apart: a Ctrl press does not toggle anything until it is released
    without moving, because toggling on the press would leave a copy dragging
    out of a selection it had just changed.
    A drag moves or copies EVERY selected region by one delta, the grabbed one
    saying how far.

    An EDGE is grabbable all the way down the region, not just in its header:
    it is the line you are aiming at and it is drawn the whole way down.  The
    header alone moves, because the body is where a range is marked out.

    And the header is a BAND above the wave rather than a strip over it
    (`headY`/`plotY`), so the audio is all there to see and the grip is
    something to aim at -- which is how a clip on a lane has always drawn.

    NOT enforced yet: that regions may not overlap except under a fade.
    `sampleDoc.crossfaded` and `overlapsIn` say which pairs break the rule and
    the reader sums them either way, but nothing refuses a drop that would --
    so a copy dropped on top of its original plays twice.

    **A copy took the selection with it (2026-09-22).**  A region list is kept
    in TIME ORDER, so a copy dropped before an existing region takes its index
    and everything after it moves up -- and the selection, which is indices,
    then named whatever had landed on the old numbers.  The copies are found by
    VALUE now (`selectLike`, which is how the paste already did it).  The
    browser says `picks [1, 4]` where it used to say `[3, 4]`.

    **The tool and the snap are remembered** between sessions, in localStorage
    beside the panel's own size, and are on nobody's undo stack: what tool is in
    hand is how you work, not something you did to the audio.  A value that is
    no longer one of the things it may be falls back to the default.

    **The back button** is the curve editor's -- the same Lucide chevron -- and
    it is on the EDITOR's toolbar rather than on a bar of the host's above it,
    which is where the curve editor keeps its own (`WaveEditor.back`).

    **The stretch tool takes the region's own grips.**  An edge STRETCHES
    instead of trimming -- the same stretch of file, taking longer or less long
    -- and the middle slides the audio under the region without moving it or
    changing its length (`sampleDoc.stretchTo`, `slipAt`).  The middle is
    grabbable anywhere in the region with that tool in hand, since that is where
    a tool is dragged; with the pointer it is the header alone.  A slide is in
    the file's own seconds, so a stretched region slides by what it READS: 4800
    frames of pointer at stretch 2 moved the window by 2400.

    **Seven more, 2026-09-22.**

    *Delete deleted everything.*  There is always a selection and it covers the
    whole sample until something is dragged (see `refresh`), so erasing "the
    range" with nothing marked out erased the lot.  Delete acts on a range that
    was actually marked out, and otherwise on the picked REGIONS -- which is
    what the Del key means, and it is wired to the same command now.

    *The play region kept snapping back.*  Two reasons, and the second was the
    real one.  It was the CLIP's `off`/`span`, which `clips.js` clamps to the
    content; it is the document's `play` now, which nothing clamps -- it may
    reach past the last region, which is how a clip comes to hold silence at its
    end.  And `emitDoc` was emitting `doc.regions` alone, so `play` and `slip`
    never reached the host at all: an edit that silently did half of what it
    said.  The event carries the whole document now.

    *The view zooms out past the document* (`WaveView.max`, twice the extent):
    an axis that stops at the last region is one nothing can be dragged past,
    and dragging past it grows the document, which gives the next drag room
    again.

    *Two snaps, each with its own switch.*  Edges -- of other regions, of the
    play region, of the document -- and the grid.  The edge wins where both are
    near, because it is the more particular of the two: a grid line is
    everywhere and an edge is somewhere.  The tolerance is a hundredth of what
    is ON SCREEN, so it feels the same however far in the view is zoomed, and a
    region is never snapped to its own edge.

    *A region has a context menu*: cut, copy, paste, reset effects, edit, delete
    -- and `components/RegionEdit.vue` behind the last-but-one, which is where
    the numbers a gesture moves can be typed instead.  It lists the effects that
    are actually ON, since a region carries nothing until something is set, and
    offers the rest as rows to add.

    *A clip opens on DOUBLE-CLICK*, anywhere on it -- except a curve, whose body
    is where a double-click writes a point, so there it is the header.  The one
    part of a curve clip that is not curve.

    STILL OPEN: the **paged editor**.  A file too long to hold gets the
    piece-list editor it always had.  Its regions play through the reader like
    any other -- that is phase 3 -- but the wave editor cannot chop one, because
    what it draws there is a `PagedDoc` and not a document.  That is the last
    place the old model is still standing.


## The editor, second pass

2026-09-22, against Joseph's list.  Seven of the items on it were one bug
apiece; the rest were the editor saying two things with one control.

### A region is named by its ID

`normalize` gives every region an `id` and the document a `seq`, which is the
next one to hand out.  Nothing reuses a number: a region deleted takes its name
with it.  A split keeps the head's and names the tail; a copy, a paste and a
repeat all arrive with no id and are named on the way in.

Every edit in `sampleDoc` takes an id.  So do `picks`, `picked`, the view's
`pick`/`picks`, `barAt`, `regionAt`, and the three events a drag emits.

The list is sorted by time, so an INDEX names whatever is currently in that
place.  That was behind four of the things on the list at once: a drag that
crossed a neighbour changed what was selected halfway through, a Ctrl-drag copy
selected whatever landed on the old numbers, Del left the wrong regions
selected, and a dialog opened on one region applied to another.  `selectLike`
-- which matched copies by value to work around it -- is gone.

The header shows a region's NAME and nothing where it has none.  It used to
carry its position, which is a number that changes when anything moves and that
nothing is addressed by.

### The Select Range tool

Marking a stretch of time out is a tool, not what the pointer does when it is
doing nothing else.  In that mode and no other the drag marks a range out and
no region can be selected; in every other mode a drag on the wave does nothing
and the pointer belongs to the regions.

One stretch of the toolbar belongs to whatever tool is in hand.  With the range
tool it holds Delete, Collapse, Trim, Copy, Cut, Paste, Repeat, Reverse, Flip
phase, Normalize and Info; otherwise the same commands aimed at the selected
regions.  Every range op is a pure function in `sampleDoc` -- `copyIn`,
`pasteIn`, `collapseIn`, `repeatIn`, `fxIn` -- and each cuts at the range's
edges first, so what is acted on is what was marked out and not the region that
happened to reach into it.

There is no implicit range.  `refresh` used to put one around the whole
document whenever it found none, which is why Delete with nothing dragged
deleted everything.

### The rest of it

 - **A commit that changes nothing is not a commit.**  A gesture ended in one
   whenever the POINTER travelled, so a drag that snapped back to the edge it
   started on put an entry on the stack that undid nothing -- and Ctrl-Z took
   three or four presses to reach the last real edit.  `emitDoc` compares
   `docKey` and emits nothing when they match.
 - **The menu was bound to an event nothing emits.**  `PopupMenu` emits
   `select`; this one host bound `@pick`, so the menu opened and not one
   command in it did anything.  `PopupMenu` now declares its `emits`.  The menu
   opens anywhere -- a region's list, a range's, or the document's.
 - **A drag that started on a region beats the armed tool.**  The value-tool
   branch ran first, so the stretch tool never reached a region at all: it set
   a stretch over the whole sample instead.  That is the whole of why it "did
   not work as asked".  An edge now stretches, the middle slides the audio
   under every SELECTED region, and the cursor says which is which.
 - **A plain press on a selected region keeps the selection.**  Without it the
   press that starts a drag threw the rest away first, so a gesture meant for
   five regions landed on one.
 - **Markers clamp to `max`, not to `len`.**  Every drag position was held
   inside the current extent, so the play region could never be taken past the
   last audio and the usable area only ever grew by dropping a region over the
   edge.
 - **Two fade handles on one edge.**  Both are zero long and both sit on the
   shared boundary.  They are flags now, pointing the way their fade runs --
   into their own region -- and each is grabbable only on the side it points.
 - **Two ruler gutters.**  Time along the top, beats in a band under the wave.
   One ruler handed off to the other whenever the grid happened to fit, so the
   numbers changed meaning as you zoomed.
 - **A faint green line follows the pointer**, at the place a click would land
   once the snap has had it.  It is the playhead's own line and the playhead is
   phosphor green.  Ctrl-V pastes there.
 - **Cut is its own tool**, off the toolbar: a click splits where the pointer
   is, Alt off the snap.
 - **Rate, Gain and Loop are gone from a sample clip** -- controls, and reads.
   A lane always goes round past what a clip plays, and how loud a sample is
   and how fast it runs are the document's, one region at a time.  The stretch
   algorithm went with them: it is a region's, in its dialog.
 - **The edit dialog takes the selection.**  Where they agree it shows the
   number, where they do not a dash, and only what is typed is written.  The
   offset cannot be set for several -- there is no one answer, and one would
   stack them.
 - **The name has its own space** on the bar, before the readout; the readout
   itself is the range in range mode and the pointer's own position -- time and
   bar -- in every other.

Snap-to-edge was measured rather than changed: with the grid off it is already
magnetic, landing free at 20000 and pulling to 18000 from 18400.  Both switches
default on, and the grid is what was quantizing.


## The editor, third pass

2026-09-22.  The tool split from the second pass held; what was left was the
editor lying about where things are.

### Transients, and chopping on them

`algo/onsets.js` finds the attacks: high-pass, log-energy envelope, positive
flux, a threshold that follows the local median, peak picking with a minimum
gap, and a walk back to the foot of the rise.  Detected against the FILE, so a
marker stays on the sound it was found on when a region is moved, trimmed or
slid, and a hit copied to four places is marked in all four.  Not stored and not
on the undo stack -- a measurement of the audio, and the audio is the file's.

Two buttons chop: at the transients, or on the grid.  Either acts on the range
where one is marked out, the selected regions where there are any, and the whole
document otherwise -- the same three-step rule every command here follows.

Two things decide whether a detector like this is any use, and both were got
wrong first:

 - **The window must look BACKWARD.**  One that reaches forward sees a hit up to
   its own length early, and every onset came out 30ms before the sound.
 - **The window must span a CYCLE of the lowest thing it will meet.**  Shorter,
   consecutive windows catch different parts of one cycle and the envelope
   alternates every block -- which is a drum roll to a flux detector.  One bass
   drum came out as seventeen onsets, sixteen of them in its own decay.  20ms
   over a 5ms hop, after a 200Hz high-pass, gives that kick exactly one.

Both are in `test/onsets.js`, which measures the SIGN of the error as well as
its size: a cut may be a block early and must never be late, because a transient
left on the end of the region before it is the one audible way to chop wrong.

### The rest of it

 - **The echo hold ate its own undo.**  It retired by comparing the document's
   key to the one the commit was made AGAINST -- and an undo returns it to
   exactly that key, so the hold read as still pending and went on drawing the
   edit that had just been undone.  It retires on the prop moving at all now.
 - **The gutter is always there** and always 38px, showing the armed tool's
   scale or the amplitude, one -1..1 per channel lane against that channel's own
   centre.  The wave no longer shifts sideways when a tool is picked up.
 - **The view is held against the ROOM there is**, not the document's length, so
   shrinking the play region no longer drags the window back with it.
 - **The range is the range tool's**: not drawn, not grabbable, and not
   selectable anywhere else.  Its edges were grabbable in exactly the modes that
   do not show them -- a `!` in the hover test.
 - **A range may collapse and its ends may cross.**  Both were forbidden, so
   bringing the two markers together made the range jump a grid step wide.
 - **Ctrl-A** takes the whole clip as a range, or every region.
 - **The pointer's line is white and snapped**, at the place a click would land;
   the playhead stays phosphor green.  The host does the snapping, so the line
   and the readout cannot disagree.
 - **A rubber band** in pointer mode selects every region it touches; Shift adds.
 - **The phase drag snaps, with zero as an edge** -- the one place a phase drag
   has to be able to land exactly.
 - **The beat gutter names bar.beat**, not the bar alone.
 - **The fade's bend handle** says `move`; its length handle keeps `col-resize`.
 - **The region dialog** shows Offset and Length on one row and nothing else:
   where a region reads from is what dragging an edge says, and four boxes over
   two facts is two of them disagreeing.  Its stretch type is a native `select`
   -- a `Select`'s popup teleports to `body` and a modal `<dialog>` draws in the
   top layer, so it was opening behind the dialog.

Cut, Copy, Paste and Delete were checked against the report that they move other
regions: they do not, and did not.  What moved was the NUMBERING, before ids.


## The editor, fourth pass

2026-09-22.  Mostly small, and two that were not about the editor at all.

 - **Re-entering a clip is consistent, and keeps its stack.**  What is open was
   the panel's own data, so a component with no panel view left it mounted and
   you came back into the clip, while one with a panel view remounted it and you
   came back to the lanes with the session pushed.  Two ways back from the same
   gesture.  It is remembered per component now, outside the component.
 - **`.wave-editor` had no `flex: 1`.**  As a flex child it could shrink and
   never grow back, so the editor came back short after the panel was resized or
   hidden -- "it shrinks but does not grow".
 - **The grid division is settable with the snap off.**  It was disabled with
   it, and it is what the grid is DRAWN at and what Chop on the grid cuts at, so
   a control you had to turn something else on to reach read as one that did not
   work.
 - **Bar.beat on every beat line**, downbeat included: `1.1` beside `1.2` rather
   than `1`.  A frame-sized epsilon added to a bar count put the first bar at 25.
 - **Snap to transients**, magnetic like the edges and dead until something has
   been detected.  An attack beats an edge, an edge beats the grid.
 - **Ctrl and Shift band-select** on empty space, with the grid's own rules --
   Shift adds, Ctrl toggles, both against what was selected when the band began.
 - The tool is called **Select**; **Play only the selection** is gone (the
   transport plays what the editor shows, and what sounds inside that is the
   play region's business); **zoom to fit** is on the bar, wearing the graph's
   own glyph; the stretch dialog's dropdown no longer clips its longest choice.

Two reported items measured FINE and were left alone.  The stretch tool over a
region's header already phase-shifts rather than moving (`from` 0 -> 0.0609,
`at` unchanged, `ew-resize`) -- that came with the drag-order fix in the third
pass.  And a play region set to four sixteenths comes out as 0.25 bars in the
editor and 0.25 bars on the clip, through `docFrames` and `settleBags`.


## The editor, fifth pass

2026-09-22.  One real engine bug, one checker earned, and a list of small ones.

### A content length in bars is the CLIP's, and the tempo does not move it

**Superseded by the sixth pass below.**  The reading here -- that the stored
number was stale and should track the tempo -- was backwards, and making it
track more eagerly made the clip's size a function of the tempo.  Left in place
because the measurement that led to it is real and is the same one that
disproved it.

### kindcheck

Four computed/method mix-ups in three sessions, every one found by a browser
round trip: `footY()` threw on mount, `cueAt()` made a chop do nothing, and
`cueSnap` -- declared under `methods` and read as a truth -- made a snap that
could not be turned off.  Vue puts both kinds on the instance under their own
name, so neither is a syntax error and neither reaches a build.

`test/tools/kindcheck.mjs` reads both halves and is NOT noisy, which is the
bargain the other two silent checkers make: a computed that returns a function
is meant to be called, and a method passed as a callback is meant to be passed,
so it only flags a computed CALLED and a method read where a TRUTH is wanted.
Clean over 158 components; it catches all four of the originals.

### The rest of it

 - **A region's header moves it, whatever tool is in hand**, and no edge is
   grabbable there.  The body is where an edge is taken and where the stretch
   tool slides the audio.  Two bands, no exceptions -- a grip you have to aim
   between two meanings is not a grip.
 - **Shift is the band's, not the pan's**, wherever a band can be dragged.
 - **The bottom gutter never goes away.**  Its step is now the finest that
   fits -- the grid, the bar, or as many bars as it takes -- where it used to
   give up and answer nothing, taking the whole band with it and making the
   wave jump thirteen pixels.  It runs to the end of the AXIS, so the ground
   you can drag into is numbered.
 - **A dragged region snaps by whichever of its two edges is nearer**, so it can
   be butted up against the region on its right.
 - **Detect is an action**, not a toggle; the transient snap is the toggle.
 - `Select`; no `Play only the selection`; zoom to fit on the bar.


## The sixth pass: what a clip's length IS

2026-09-23.  A quarter-note clip lined up with a quarter note at exactly one
tempo, and Joseph named the rule it should follow instead: in Bitwig a clip's
length and its loop region are in BARS and do not move.  Change the tempo and
the AUDIO inside takes up more or fewer bars; the clip covers the same lane.

The two lengths were already independent in the DSP:

 - the lane repeat period is `bars`, in bars
 - the audio loop is `n` frames -- the play region, which knows nothing of tempo

They only ever coincided because `settleBags` FORCED `bars` to the audio's
length at the current tempo, on every settle.  That is the whole bug: the
clip's size was a derived quantity, so it moved whenever the tempo did.

Now `bars` follows WHAT THE CLIP PLAYS and nothing else.  **Corrected once
more, 2026-09-23** -- freezing it after the first measurement also made it deaf
to the play region, so setting the internal loop no longer resized the content
and the lane repeated at whatever the loop had been when the audio landed.  See
"Which of the two moved" below.

Measured, one clip at `bars: 0.25` over 0.4s of audio:

```
120bpm  content 24000 frames, audio 19200 -> audio ends at 80%, loops into the rest
147bpm  content 19592 frames, audio 19200 -> audio nearly fills it
168bpm  content 17143 frames, audio 19200 -> audio cut at 89%
```

The content is a quarter of a bar at every one of them.

`docPeaks` draws it the same way: a column's position in the CONTENT becomes
elapsed time and is wrapped into the play region, so the picture shows the audio
at its natural length and going round when it runs out.  Its loud head restarts
at 0.801, at 0.98, and not at all -- which is the DSP's 19200/24000, 19200/19592
and "shorter than the audio", to the column.

This is very likely the whole of the earlier "the repeats show the unedited
sample" report: the picture stretched the play region across the content
whatever the tempo, so it only agreed with what was heard when the two happened
to be equal.


## The view is a window, never "all of it"

2026-09-23.  The same complaint as the play-region drag, from the other half of
the same thing: moving the last region back from past the end re-zoomed the
picture.

`view: null` meant "the whole document", so with no window set the axis FOLLOWED
the document -- and any edit that changed the extent rescaled everything under
the hand that did it.  Measured: the span went from `0..79408` to `0..36208`
when a region sitting past the play region was dragged back.

The earlier fix held a window against the ROOM there is, which was right and
only covered the case where a window existed.  There is always one now: it is
seeded to the whole document on load, Fit puts it back around the whole
document rather than clearing it, and `WaveView.max` never reports less than
what is currently shown -- otherwise the next wheel notch jerked a window wider
than the new room back inside it.


## The seventh pass

2026-09-23.

 - **The bottom gutter names every line**, and the view drops the ones there is
   no room for -- every line, else the beats, else the bars.  It named only
   BEATS, so zoom in anywhere between two of them and the band was blank; past
   the end of the audio, where beats are far apart, that was most of the time.
   `bar.beat` on a beat and `bar.beat.n` finer, which is what every timeline
   says.
 - **Replace audio is a SWITCH on Load**, in the browser, not a button of its
   own: `MediaGallery` takes an `alt` label, draws it as a checkbox beside Load
   and says whether it was ticked.  A sample that has regions offers it; both
   hosts -- the clip editor and the Sampler -- do so on the same condition.
 - **A drag is auditioned while something is playing.**  Two transports hear it
   by different routes: this editor's own is a worklet holding one rendered
   buffer, so the buffer is built again and handed over; the project's reads the
   document, so the document goes as a preview edit with no undo entry (see
   ui/editHost.hostPreview).  Rate limited by what the last render COST, so a
   long sample does not turn a drag into a slideshow.

Two reported items measured correct and were left alone:

 - the stretch tool over a region's HEADER moves it (`at` 0 -> 0.0609, what it
   reads unchanged), and shows `grab`
 - an EDGE dragged with the grid off lands exactly on its neighbour

### ...and the two that did not, found on the next report

**Snap-to-edges did nothing without the grid.**  `snapRegion` offers a region's
two edges and takes "the closer" -- but `snapOne` hands back what it was GIVEN
when nothing is near, a distance of zero, which beats every real snap there is.
So with the grid off, where finding nothing is the ordinary case, a region never
snapped; with the grid on both edges always move and it always did.  It takes
the edge that actually LANDED now, and the nearer where both did.

**The gutter reserved a fixed width per name**, so it assumed the longest --
`12.3.4` is twice `1.2` -- and threw away labels that would have fitted easily.
On a short sample that left `1.1` and nothing else.  The width is measured now,
and a fitted short sample reads `1.1  1.1.2  1.1.3  1.1.4  1.2 ...`.

**Fit asked the looser question** -- does the window contain the whole sample --
so it was dead whenever you had zoomed OUT past the audio, which is exactly when
it is wanted.  It compares against the fit view itself.


## The gutter has its own scale, and a mix follows its audio

2026-09-23.

**The bottom gutter was borrowing the snap grid**, and a grid step can be longer
than the whole of what is on show: one 1/16 note is longer than some samples
outright, so a short one had exactly ONE grid line in view and the gutter read
`1.1` and nothing else however far it was zoomed.  Two fixes had made it denser
without touching that -- a grid line is where a gesture LANDS, and a ruler line
is where you ARE, and they want different spacing.

`barsAt` is the ruler's own: it starts at the bar and doubles or halves until a
handful fit across the window, down to a sixty-fourth of a beat.  The lines
drawn over the WAVE are still the grid's.  Measured at three zooms on a short
sample, the last two of which have one grid line between them:

```
whole sample      grid 7   gutter 1.1  1.1.2  1.2  1.2.2
an eighth of it   grid 1   gutter 1.1  1.1.2  1.1.3  1.1.4
a fortieth of it  grid 1   gutter 1.1  1.1.2  1.1.3
```

**The editor's mix did not follow its audio.**  The transport plays the document
RENDERED, and that render was rebuilt on the document's own stamp -- which says
nothing about the file under it.  Replace the audio with another take of the
same length and the editor went on playing the one it had already rendered.  It
is rebuilt where new audio arrives now.

Where the two files differ in LENGTH the document's extent changes, so the stamp
moved and the mix happened to follow -- which is why a trace with two different
files showed it working.


## Which of the two moved

2026-09-23.  Two things sit under a clip's content length and only one of them
should move it:

 - the **play region** -- what the sample plays.  Setting it is an edit, and the
   lane has to repeat at what it says.
 - the **tempo** -- which must not move it at all.  A clip covers the bars it
   was given; what changes is how much of them the audio fills.

`bars` alone cannot say which one moved: the play region is stored in SECONDS,
so both change what `barsOfAudio` answers.  Re-deriving on every settle made the
size a function of the tempo; deriving it once made it deaf to the play region.
Both were reported.

So the clip remembers `secs` -- the play length it was last sized against.
Seconds are the tempo's business and nobody else's, so a difference THERE is the
play region and a difference in bars alone is the tempo.  Compared to within a
frame, since what is stored is seconds and what it came from is a whole number
of them.

```
loop = 1/4 note   clipBars 0.25   content repeat 0.25   audio repeat 0.25
after settling    clipBars 0.25   (stable -- it does not oscillate)
at 90bpm          clipBars 0.25   audio repeat 0.1875
```


## A sample clip is windowed ONCE

2026-09-23.  The repeat on the lane came out at exactly HALF the internal loop
after an undo, and stayed there.

A sample clip had two play regions: the document's `play`, which says which
stretch of the file sounds, and the clip spine's `off`/`span`, which is the same
question asked by the machinery every kind shares.  The DSP and the drawing both
applied BOTH, so the repeat was their product -- a quarter-note loop under a
half-content region repeated every eighth.  And `settleBags` rescaled `off` and
`span` whenever it resized `bars`, which held that ratio for ever: once it was
anything but 1, the repeat never matched the internal loop again.

A sample's content is what its document plays.  `settleBags` CLEARS the clip's
own region rather than carrying it over, and what repeats is the internal loop:

```
before  loop 1/4, span half the content -> repeat 1/8
after   loop 1/4, span cleared          -> repeat 1/4
```

This is the double window that had been sitting in "What is still open" since
the second pass, under a guess about the fold.  It was not the fold.


## ONE BAR NUMBER -- the format as it should have been

2026-09-23.  Joseph's rule, arrived at after a day of getting it backwards.

Every report in this series -- "only aligns at 168bpm", "repeats 1/32 too soon",
"repeats less than 1/8", "undo snaps to half", "the loop does not survive
saving" -- was two numbers describing one fact drifting apart.  A sample clip
stated "what plays and how long one repetition is" FIVE times, in two unit
systems, kept in step by a repair pass:

    bars   clip   how long the content is
    off    clip   where its region starts
    span   clip   how long its region is
    play   doc    which stretch sounds
    secs   clip   which play region `bars` came from (added, then removed)

### The rule

 - **AUDIO is SECONDS.**  Where a region reads (`from`, `to`, `slip`), where it
   sits (`at`), where the loop starts (`play.from`).  All of it describes a
   place in a recording, and a recording does not know what tempo it is being
   played against.
 - **THE LOOP LENGTH is BARS**, and it is the only one.  `play.bars` -- how long
   one time round is.  A quarter note stays a quarter note at any tempo, and it
   is the number the lane repeats at.
 - **The conversion happens where the tempo is known**, and nowhere else: in the
   DSP, per block, against `ctx.bpm` at that sample; and in an editor drawing
   the document against a clock.  Nothing caches a tempo.

Joseph, on the first attempt (placement in bars): *"It sounds to me like the
SampleSource has no business dealing in bars.  Sample data is in seconds.  Clip
ranges are in bars.  The conversion depends on BPM.  So the conversion should
only be made in real-time when needed at the correct boundary."*

### Why placement in bars was wrong

It was tried first, for a day: `at` and `play` both in bars, so a clip covered
the same lane at any tempo.  It reads well and it fails, because it puts a tempo
into every reader -- including the one the DSP holds.

`Lanes` took `spbOf(ctx.bpm, ...)` once, in its constructor.  `ctx.bpm` is a
`Float32Array` -- the tempo is a per-sample signal -- so `0 < bpm` was false and
it fell back to the default of 120.  Measured, through the real DSP:

    bpm 120:  repeat 24000 frames, source 24000   -- right
    bpm 147:  repeat 19592,        source 24000   -- each pass cut short
    bpm  60:  repeat 24000,        source 24000   -- should be 48000

At 60 a quarter-note loop played eighth-note repeats.  The fallback was right at
120 and wrong everywhere else, which is why it survived every check.

The behaviour bars were supposed to buy falls out of seconds anyway: the audio
covers more or fewer bars as the tempo moves, because it is seconds and a bar
is not.

### Where it lives now

 - `sampleDoc.js` -- the format, and every edit on it, in seconds.  `spb` survives
   in exactly one place: `normalize`, to invent a loop length for a document
   that has never had one.  `playSecs(doc, spb)` is what the loop is worth, and
   is asked for with a tempo rather than holding one.
 - `SampleSource` -- no tempo at all.  `length` is how much AUDIO there is from
   the loop's start on, not how long the loop is; past its end a read is
   silence, which is what a loop longer than its audio should sound like.
 - `clips.barsOf` -- ONE answer to "how long is one time round", asking the
   kind.  It replaced six copies in that file alone.
 - `clipKinds` -- `contentBars` is the kind's answer: stored on the clip for a
   curve, a pattern, a sequence (the content is AUTHORED), derived from
   `play.bars` for a sample (the content SAYS).  `storesBars` asks which, by
   offering a stored length and seeing whether the kind takes it.
 - `Lanes` -- the DSP reads `phaseOf(c, x) * barsOf(c) * spb * rate`, with `spb`
   from `ctx.bpm[s]`.  That line is the whole conversion.
 - `Lanes.settleBags` -- writes a loop into a document that has none, once.
   Nothing else.  It used to re-measure the clip on every settle.

### One loop point, not two

A sample used to go round at the end of its AUDIO as well as at its content
length.  Two loop points, and both applied: that is a second repeat inside the
first, and it is where a quarter-note loop came to repeat at an eighth.

Now the loop length is the period.  Audio shorter than it plays once and leaves
silence; a loop that should turn over twice as often is a loop set to half the
length.  **This is a behaviour change** from 2026-09-22, where the audio wrapping
at its own end was asked for -- under the old model those two points coincided,
which is why it read as right.

### Two traps this cost

 - **A version field is only usable where every holder carries it.**  `normalize`
   converted a `samp: 1` document, but a holder commits `regions`/`play`/`slip`
   and nothing else, so `samp` never came back -- every read converted an
   already-converted document and the play region halved each time.  That was
   "the loop does not survive saving it".  The conversion is gone.
 - **A blank built to fill gaps must not fill the ones that are set.**  `sampOf`
   spread `blankSamp` OVER the bag, so a bag carrying a loop and no regions --
   a whole file with its loop moved in -- had its loop put back to zero.

### Seven copies, not six

`clips.barsOf` replaced six inline copies of "how long is one time round" in
`clips.js` and three more in `Lanes`, `clipPaint` and `SampleClipEditor`.  A
SEVENTH was missed, in `LanesEditor.laneSpecs`, and it is what drew the block
wrong while the DSP played it right (Joseph, 2026-09-23):

    const bars = 0 < c.bars ? c.bars : c.len

With a sample clip no longer storing `bars`, that fell back to the clip's
LENGTH.  So a two-bar clip was drawn as ONE repetition of a two-bar content,
folded into a window a sixteenth of it wide -- the waveform and the repeat lines
measuring different things.  It plays from `Lanes`, which asks the kind, so only
the picture was wrong.

**When a fact moves, the copies that go stale are the ones nobody grepped for.**
The fix is the same line everywhere: `barsOf(c)`.

### Checked

 - Through the real DSP in Node, at 60/120/147/168: a quarter-note loop repeats
   at a quarter note at every one of them.  It was wrong at three before.
 - In a browser: setting the loop to 1/4 writes `{from: 0, bars: 0.25}`, the
   clip reports 0.25 with no stored `bars`, `off` or `span`, and retiming
   147 -> 100 moves neither.  Undo and redo step it 1/4 -> 1/8 -> 1/4 -> 1/8.
 - In a browser, Joseph's case: audio a little over a 1/8 at 147, loop 1/4,
   clip stretched to 2 bars -- eight even repetitions, each on its repeat line.

### The editor's view, once the loop's end stopped being in the extent

`extentOf` cannot know where the loop ENDS -- that is bars -- so it stopped
counting it, and the editor went on fitting to `extentOf` alone.  With the audio
shorter than the loop, Fit covered the audio and the loop's end was off the
right of the window.  Its flag was then drawn PINNED to the canvas edge, which
read as the loop ending at the audio's end until you zoomed out (Joseph,
2026-09-23).

 - `WaveEditor.docSpan` is the extent in frames: every region, and the loop with
   its end worked out here, where the tempo is known.  Fit covers that.
 - A view may hang over either end by `waveSource.PAD` (1/32) of itself, so the
   markers at each end are whole and grabbable rather than half off the canvas
   or jammed against the help panel.  A share of the span, so it is the same
   margin at every zoom.
 - An off-screen loop flag is not drawn.  The pixel inset is for a marker that
   is ON the edge, not one past it.
 - `snapOne` floors at zero on every path, not just the snapped ones -- the view
   can show a margin before zero, and the document has nothing to put there.

The SELECTION's edges (`drawSel`) are pinned the same way the loop's were.  Not
changed; nobody has reported it.

### What would stop it coming back

Nothing guards against an eighth copy of the content length appearing.  A
checker over the tree for `.bars ? ` outside `clips.js`/`clipKinds.js` would
catch it; not written.


## What is still open

Collected here because the log below buries them in the phase they came up in.

 - ~~**The paged editor.**~~ Done 2026-11-08 for a host's sample (see the
   log at the end).  The library's own wave editor on a long PLAIN file still
   edits a piece list (`PagedDoc`, `pieceEdit`): the last of the old model.
 - **Overlap is not enforced.**  `sampleDoc.crossfaded` and `overlapsIn` say which
   pairs break the rule -- may not overlap except under a fade -- and the reader
   sums them either way, so a copy dropped on its original plays twice.  What
   should happen on such a drop (refuse it, slide it clear, fade it) is a
   decision and not a fix.
 - **A gain or a fade being DRAGGED is not heard until the drop.**  It is seen
   live.  The worklet is handed one buffer and one set of values, which is the
   wrong sound for every region but the one under the pointer, so the values
   stopped being sent (see buildMix).
 - **A project written before 2026-09-22 loses its clip Rate and Gain.**  Both
   are still in the file and nothing reads them any more (Joseph, 2026-09-22).
   A project that leaned on either will play at the wrong speed or the wrong
   level until the region's own `fx` is set.  Nothing upgrades them, because a
   rate is a stretch and folding one in would change what the clip is as well
   as how it sounds.
 - **`slip` is read as an offset INTO THE FILE** -- it slides the audio under
   the whole arrangement, leaving region positions and the play region where
   they are.  That reading was taken from the spec rather than confirmed; the
   other one (shifting positions instead) would be a one-line change in
   `regionsOf` and `spansOf`.
 - **Not covered by any test**: the fetch seam (uri -> window -> `sourceFor`),
   the dropped-edits notice reaching the error panel, and the whole of the
   editor's UI.  All three were checked by hand in a browser; none of them has
   anything that would go red on its own.
 - **A repeating sample clip drawing its repeats unedited** was reported and
   never reproduced from a synthetic setup.  The sixth pass accounts for it --
   the picture and the sound now agree at any tempo -- but that was not checked
   against the project it was seen in.
 - **Nothing stops a clip's own region being set on a sample clip again.**  It
   is cleared where the content is sized, which is where it was doing harm, but
   a region dragged on the lane would write it back and window the sample twice
   over.  What a lane drag should do to a sample clip -- move its edges, or
   nothing -- has not been decided.
 - **Nothing checks that a bound event is one the child emits.**  The dead
   context menu was `@pick` on a component that emits `select`, and Vue turns an
   unknown listener into an attribute without a word.  A sixth checker over
   `test/check.sh` -- for every `@x` on a known child, is `x` in its `emits`? --
   would have caught it, and would catch the next one.  Proposed, not written.


## Risks

 - **Cache build on first play.**  Every sample now needs a store before it
   sounds.  For a short one that is a decode it was doing anyway, in memory --
   but it is a decode that used to be shared through `mediaAudio`'s cache, so
   whether two Samplers on one file build one store or two is a thing to get
   right in phase 2.
 - **Grain reads through a cursor.**  A per-grain piece lookup is a branch the
   inner loop does not have today.  Measure before phase 3 is called done.
 - **A long reversed region** reads pages backwards.  Nothing in the window
   cares about direction, so no cap is needed for playback; an EXPORT already
   decodes reversed stretches forward in four second chunks.
 - **16GB caches.**  Float32 doubles what a twelve hour recording occupies.
   `idbPages.sweep` already prunes what nothing references; what it costs a
   user who keeps ten of them is worth watching.


## Save and Bounce (2026-09-23)

**Save writes the document, and only the document.**  A sample that is a
document saves as its `.skwerl-samp` -- a page of JSON naming a file -- and the
dialog offers nothing else (`mediaFormats.saveFormats` with `doc`).  It used to
offer every audio encoding beside it, so a save of a clip's regions could
quietly become a render of them.

The Lanes clip menu's **Save clip** was writing every clip as a curve:
`LanesEditor.mediaComp` said `type: 'Curve'` whatever the clip held, and its
browser opened on the whole of `lanes`, so the form it offered was whichever
folder it landed on.  Which writer a clip is saved by is now its kind's
(`clipPaint.ClipPaint.save`/`saveData`), and a clip save opens on its own kind.
One writer for a document (`mediaSave.SAVABLE.SampleDoc`), used by the sample
editor too.  It is handed the file ready-made: making it needs `sampleDoc`, which
is the DSP's, and `mediaSave` is loaded where none of that is.  Note and
sequence clips have no writer that takes a clip, and are refused rather than
written as curves.

**Bounce** (clip menu, sample clips -- `ClipKind.canBounce`) renders ONE TIME
ROUND of the loop -- regions, effects, vocoder renders and all -- through the
same `SampleSource` the DSP reads (`freeze.renderLoop`), writes it as a WAV
(`mediaSave.saveWavTo`), and points the clip at the file raw: no regions, no
slip, no effects, the loop length kept.  The file is exactly one time round, so
the lane plays what it played before.  Checked: 19592 frames for a quarter note
at 147, the region's audio at its gain, silence where the loop outruns it.

**Load keeps a document's regions**, which its help says it does not.  A raw
open goes through `relinkFields`, which drops what was derived from the old
file's audio but leaves `regions`/`play`/`slip` -- right for the error panel,
which relinks a missing file to where it went, and wrong for Load.  Not changed.

**Opening a document from the library** (same day) was treating it as audio in
three places:

 - `SamplePaint.read` made a clip with `src: <the .skwerl-samp>`, and the fetch
   reported the document itself as a missing file.  Opening a sample -- a
   document or not -- is one function now, `sampleBag.sampleFields`, used by
   the editor's Open and by a clip placed on a lane alike.
 - The library preview handed it to the audio decoder, which threw on the JSON.
   It has its own previewer (`mediaPreview.sampPreview`): the named file, read
   through the document, over its EXTENT -- the loop is bars, and a preview has
   no tempo.  The reader is imported lazily, keeping the DSP out of a module
   Node tests load.
 - The picture on the pointer was worked out once, before the library's
   picture of the file had loaded, and so was an empty box.  It is a computed
   now (`LanesEditor.ghostShown`), and a clip that has sent no audio yet lays
   the document over the preview's own duration.

A placed document covers ONE time round of its loop (`SamplePaint.barsOf` asks
`play.bars` first).  Placing sized the clip from `bars`, which a sample clip no
longer carries, and it went down a bar long -- it reads `len` now.

**A document brought into a clip makes it one time round** (same day).  Every
way in now gives a clip as long as the document's loop, since the document says
how long that is: Open (placed with the ghost), Open into clip, a drop onto the
panel with a clip selected, and the sample editor's own Open.  Before, a clip
loaded INTO kept the length it had -- the raw audio's, if that is what it held
-- by the curve rule "a shorter file repeats rather than moving the edges".  A
raw file or a curve loaded into a clip still keeps it.

Two things this found in `LanesEditor`: `mediaData` decided "into the selected
clip" from the SELECTION alone, so an Open made with a clip selected handed the
ghost a payload with no length (a bar-long clip went down); and "Open into clip"
never loaded into the clip -- it set `intoClip`, which only chose where the
browser opened, and then placed a new one.  `mediaData` takes `into` from its
caller now, and Open into clip loads.

**Joseph's test pass** (2026-10-01).

- On a lane the wave turns from columns into the line through the samples at
  4 frames a pixel (`LINE_FPP`), not 1: columns a few frames wide read as
  bars.  Between 1 and 4 the line goes through every frame between two pixels,
  so nothing between them is skipped.
- The Sampler face names its file over the top left of the readout
  (`SampleFace.fileName`, the bag's name else the file's stem).
- The "Stretch" tool is "Time" (its id stays `stretch`: a stored tool choice).
- The Time tool's slide moved the WINDOW into the file with the pointer, which
  moves forward audio against it -- right only for a reversed region, which
  reads the window backwards.  `SampleEditor.slid` sends the window the other
  way for a forward region; `sampleDoc.slipAt` still moves the window by what
  it is given.
- The editor's toolbar is two rows: files, tool, play/loop and snapping, with
  the name and readout, above; the tool's own commands, chopping, measure, fit
  and layout below.
- Loop was `fa-repeat`, the same glyph as Redo; it is Lucide's `Repeat`.


## 2026-10-06 -- a Sampler driven by notes: the pitch, and the edits unheard

Joseph: a sequence clip into a Sampler (repitch, trigger) played every hit
repitched and with a click at its end; a note clip at the root lost the
repitch but kept the click; a sample clip had neither.

- **The click was the whole file playing.**  Every edit in the Sampler's
  sample editor was drawn on its face and never heard: `Sampler.onEdit`
  returned when `_window` was the one it had, and an edit to the document's
  regions arrives over the same audio.  It now compares the document as well
  (`docKey`: the data less its `_` fields) and rebuilds what it plays over the
  window it holds (`source()`), the envelope with it; not while recording,
  whose source is the take itself.  Measured with a file whose last 100
  samples are a step: trimmed to half in place, playback ends at the trim.
- **The pitch.**  A sequence writes nothing on the freq lane, `laneOr` reads a
  lane at rest as unwired, and the Sampler fell back to its `freq` knob --
  440 against a root of 60, nine semitones up.  With a note wired the Sampler
  now reads the note's freq lane and plays a note with none at its root.
  Exactly unity in Node; 1.66 off before.
- The `freq` knob (value only, not on the face) now has no effect at all:
  unwired notes never used it either (`shift` is false).  Three sampler.js
  tests transposed through it with a gate wired; they now put the pitch on the
  note, as a real one does.

Tests: sampler.js (a pitchless note at the root; a document edited over the
same audio is what plays -- both fail on the old code).  Not checked by ear:
the headless browser has no audio.


## 2026-10-12 -- library audio in regions, and the mix gone

Joseph: Normalize with the pointer acted on a range nobody could see, and a wav
opened from the library had no regions -- "all audio editing should have
regions and show the same editor interface".

- **The library opens audio as a document.**  `MediaPanel` hands a plain file
  to `SampleDocEditor`, as a new document over it (`sampleFields`), unless it
  is longer than `EDIT_SECONDS` (30 minutes, `samplePages.js`), which stays in
  the plain, paged editor.  Saving one is a Save As to `.skwerl-samp`, never
  the file it reads; **Bounce** (new, on the editor's bar in document mode)
  renders one time round of the loop to audio.
- **What a range acts on is what is ON SHOW** (`shownSel`, Select tool only).
  In the plain editor Delete and Trim need one; the rest act on the whole clip.
  In a document, Reverse/Invert/Normalize/Reset with no region selected act on
  every region, each keeping the rest of its fx (`eachRegion`).
- **One copy, not five.**  Measured at 30 minutes: the decode cache, a copy
  for the edits, the editor's `copyOf`, the window `fileWin` built and the mix
  -- 3.3GB.  `sampleBuf` now writes the file once into a SHARED window and
  hands its views over with it; the editor adopts both (`load`), and a clip
  past `HOLD_SECONDS` is decoded uncached (`mediaAudio.samples(.., keep)`).
  660MB held at 30 minutes.
- **No mix.**  `buildMix` rendered the whole document on every edit, undo and
  audition: 0.7s for five minutes, 4.2s for thirty.  A document now plays out
  of a `DocFeed` in the feeder worker, reading `SampleSource` a block at a
  time into the same ring a paged clip uses (`RingFeed` is PagedFeed's
  transport half, factored out).  An edit is a new document under the running
  position -- no seek, so no gap -- heard within four blocks (the ring is kept
  three deep).  Measure and save read only what they cover (`rendered`,
  `docStream`).  The feed runs ~75x real time over 64 overlapping regions.

Tests: docfeed.js (the feed against SampleSource across a region edge, the
gap, a seek, a live edit, a loop, the end); feed.js still passes over the
factored base.  Not checked in the browser.


## 2026-11-08 -- a long sample edited as a short one

A Sampler past five minutes, a lane clip past five and a sample document past
thirty had no editor at all: a host decoded the file itself, and declined what
it would not hold (`a16ca3b`, 2026-08-27: "nothing is editable ... there is
nowhere for an edit to go").  That was true while an edit was ops replayed on
the decoded audio; since regions it is not, and the engine already played a
long sample's regions over its pages.

Now a host hands a file it will not hold over as the FILE (`sampleBuf`
answers `{uri, sec}`), and the editor reads it: decoded up to thirty minutes,
paged past that -- and either way the same document, `sampleDoc`, over the
file's length.  Cut, delete, trim, reverse, invert, normalize, gains and fades
are region edits as for a short one.  Over pages:

 - a region's level comes off the envelope (`levelWin`, `PagedDoc.level`), as
   `measure` already read it;
 - the editor plays through a window over the pages, the one a Sampler plays
   a long sample through (`samplePages.openPaged`), and `DocFeed` now asks a
   second ahead of what it reads (`SampleSource.want`) -- the page worker
   fills only what is wanted;
 - pitch and stretch TOOLS and the vocoder algorithms stay off: they render
   new samples (`needsFreeze`), and there is nowhere for hours of them to go.
   Resample-based stretch and pitch per region are offered (RegionEdit).
 - Writing the audio out from here is refused: its regions would have to be
   read over pages that arrive as asked, which only an offline render waits
   on.  A song render writes it.

The old edit path went with it: `edits`/`params` emitted to the host,
`sampleBag.onEdit/onParams`, the replay in `sampleBuf`, `sampleParams.derive`,
and `relinkFields`' empty `edits`/`params` on every drop.  An old bag's
`edits` are still dropped with a notice, its `params` still converted.

Checked in Chromium: a 6-minute sample in a Sampler (decoded by the editor,
reverse as a region effect) and a 31-minute one (paged: a document, cut
splits a region, reverse a region effect, the window over its pages filled
once wanted).  Not heard: headless.
