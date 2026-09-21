# Sample Clips

A sample is a DOCUMENT, not a buffer: a file it reads from, the regions it
reads, what is done to each of them, and the stretch of it that plays.

One of those plays on a Lanes lane and one of those is what a Sampler holds.
They are the same thing, saved as `.skwerl-samp`, and nothing about them
depends on how long the audio is.

THE PLAN.  Nothing here is built yet.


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
(`algo/waveParams.js`), and a paged clip is refused them entirely
(`MediaResolve.decode`).  That refusal is the seam, not a fact about long files.

So: the piece list becomes the only model, the effects move onto the piece, and
both players read through one reader.


## What a sample clip is

```
{ samp: 1,
  src:   'user:sample/hits/break.wav',   // the audio it reads
  name:  'break',
  off:   0,            // seconds, + or -: the file's zero on the doc's axis
  regions: [{
    at:   0,           // where it sits on the doc's axis, seconds
    from: 0.5,         // ...and what it reads out of the FILE, seconds
    to:   1.25,
    fx:   {gain: -3, invert: false, reverse: false, norm: false,
           pitch: 0, stretch: 1, algo: 'resample',
           fadeIn: {len: 0, curve: 1}, fadeOut: {len: 0, curve: 1}},
  }],
  loop:  {from: 0, to: 2},               // what plays, and what is displayed
}
```

**Seconds in the file, frames at runtime.**  A project saved at 48k and opened
at 44.1k would read every region from the wrong place if the numbers were
frames: `samples()` resamples to the engine rate on decode.  Seconds also
survive the file being swapped for one at another rate, which is a thing this
format is for.  The runtime `PieceList` is frames, as it is now, converted on
load.

**A gap is not a piece.**  Where no region covers the doc's axis there is
silence, and the loop may cover as much of it as it likes.  `PieceList` already
has `SILENCE` as a source name; the conversion fills gaps with it, so the
reader has no empty case.

**Regions may not overlap except under a fade.**  The reader SUMS what it
reads, so a crossfade is two fades that meet and needs no special case; what is
policed is the editor, which refuses a drop that would overlap by more than the
two fades in question.

**The loop is the document's.**  Not the clip's, not the Sampler's ports -- it
is saved in the `.skwerl-samp` and it is what both players play.


## Effects

Every one of them is non-destructive and nothing is ever written back to the
file.

| effect        | when                | how                                     |
| ------------- | ------------------- | --------------------------------------- |
| gain          | read time           | a multiply                              |
| invert        | read time           | a sign                                  |
| normalize     | read time           | a gain, from the store's peak envelope  |
| fade in / out | read time           | `waveParams.curveAt` over the position  |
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

`MediaResolve.decode` stops rendering audio.  What crosses to the worker is the
document plus a window per distinct source, and the reading happens where the
sound is made:

    algo/SampleDoc.js       pieces + effects + a window per src -> samples

It hands out a CURSOR rather than answering per sample: which piece covers a
position, the source frame it maps to, the direction, and the gain in force.
The cursor is valid for the run of that piece, so the inner loop stays as flat
as it is today -- which matters, because a Sampler asks per grain and Lanes
asks per output sample.

Both callers keep their own arithmetic.  `Lanes.playAudio` still maps lane time
to a position; the Sampler still jitters, sprays and pins.  What changes is the
one line where each of them reads.

**Residency.** Playback walks forward in doc time and each piece walks forward
in file time, so the lookahead `Sampler.pin` already does is the same question
per piece.  Two voices reading regions far apart in a long file can still
collide in the direct-mapped window; that is true today and the answer is the
same one -- clamp into the resident run and count the miss.


## Pages

**Float32 pages everywhere, and every sample is paged.**  The held path goes.

The window a worker fills is already `Float32Array` (`SampleWindow.allocate`),
so this costs disk and read bandwidth, not residency: 12 hours of stereo is
16GB of cache instead of 8, and 32MB of window holds exactly what it holds now.
What it buys is that a 3 second drum hit plays at the resolution it decoded at,
the same as it does today, through the same path as everything else.

`wavePage.encodePage` already writes float32 when asked (`bits: 32`, which is
what a recording uses, because a take has no source to decode again).

**The backend is injected** -- IndexedDB in the browser, a `Map` in a test.  A
short sample's store is built in memory, so nothing that plays instantly today
starts waiting on a database; a long one is written to IndexedDB as it is now.
Where that line sits is a number to measure, not a design.


## Saving, and swapping the file

`.skwerl-samp` joins the `sample` kind, beside `.wav` and `.flac`.  Two
formats in one bucket is how `wavetable` and `curve` already work: they are the
same thing to go looking for, and only a reader cares which it got.

It is a text file, the document above, and it is what Save means in the wave
editor.  Saving audio is Export, which is `waveStream` walking the pieces and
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

 - `algo/waveEdit.js` -- the destructive ops.  Erase and trim are region edits,
   silence is a gap, reverse and invert and normalize and gain are fields on a
   region.  Nothing is left that rewrites a buffer.
 - The held branch of `MediaResolve.decode`, `waveParams.derive`,
   `renderParams`, and `_samples` as a thing that crosses to the worker.
 - `sampleBag.editKey` rebuilding a buffer on every edit: the editor draws from
   the store's envelope, so an edit redraws without decoding anything.

`WaveDoc` stays where a buffer genuinely IS the document -- the wavetable
editor, the previews (`wtWave.js`, `FrameEditor`, `XferView`, `WavePreview`).
`waveParams` stays as the vocabulary: the fade curve, the algo list, the dB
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

 1. **The document.**  The format, seconds-to-frames, gaps, the conversion of a
    `{src, edits, params}` bag, and `.skwerl-samp` read and written.  No UI, no
    audio: a Node suite over the arithmetic.
 2. **Pages for everything.**  Float32 pages, the memory backend, the held
    branch removed, every sample opened through `openPaged`.  The Sampler and
    Lanes still play one region over the whole file, so the audio is unchanged
    and the A/B graphs prove it.
 3. **The reader.**  `SampleDoc`, the read-time effects, and both players
    reading through it.  Region effects work here; freezing does not.
 4. **The editor.**  Regions drawn, selected, added, deleted, copied, dragged
    and resized; the effects panel bound to the selection and written per
    region; the loop markers as they are now.
 5. **Freezing**, Replace audio…, and the Sampler's face.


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
