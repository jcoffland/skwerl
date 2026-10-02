# Long clips

The wave editor used to refuse anything over twenty minutes.  It held the
decoded clip in memory several times over, and a decoded second of stereo
48k float32 is 384KB — 1.4GB an hour, 16GB for twelve.

Two things changed.  The copies were collapsed, which moved the limit out to
about half an hour.  Past that the clip is not decoded into memory at all: it
is written to disk once in pages and read back as the view and the transport
ask for it.

## What a clip costs

| | per second | 30 min | 12 hours |
|---|---|---|---|
| float32 stereo 48k | 384KB | 691MB | 16.6GB |
| the pages on disk (int16) | 192KB | 345MB | 8.3GB |
| the envelope, on disk | 1.5KB | 2.7MB | 65MB |
| the coarse envelope, in memory | — | ≤8MB | ≤8MB |
| the seek index, in memory | 8B | 14KB | 35KB |

Nothing in the bottom three rows grows with the clip in a way that matters,
which is the whole point: a twelve hour recording draws, scrubs and plays out
of about ten megabytes of memory.

## Two modes

`MEM_SECONDS` (30 minutes) decides, and the length is read off the container
rather than taken from what the library recorded — a recording knows how long
it is and a sample file does not say.

**In memory.** As before: `decodeAudioData`, a `WaveDoc` over the samples, a
`ChannelSource` for the view, the whole clip handed to the worklet.  Everything
is editable.

**Paged.** `SampleCache` decodes the source once into a `PageStore`; the document
becomes a `PagedDoc` — a list of extents over those pages — the view draws from
a `PagedSource`, and the transport plays through a ring a worker fills.  It is
still edited; what is off is the two tools that have to *produce* samples, a
stretch and a pitch shift, because there is nowhere for twelve hours of new
samples to go.

### Stage 0: the copies

A clip used to exist about four times over.  Now:

 - `renderParams` hands back the base itself when there is nothing to render,
   instead of a copy.  `applyParams` still owns its result, because everything
   downstream of it writes to what it is given or transfers it.
 - channel arrays are allocated on a `SharedArrayBuffer` (`WaveDoc.alloc`), so
   the worklet reads the document rather than a transferred copy of it.  The
   page is already cross-origin isolated for the engine's own ring buffers.

## The cache

```
PageStore                       one clip, in chunks, over an injected backend
  0 .. pages-1                  a page: 65536 samples/channel, int16
  SPAN + i                      a chunk of level-zero peaks (256 samples each)
  2 * SPAN                      the coarse level, read once into memory
```

The backend is injected — IndexedDB in the browser (`idbPages.js`), a `Map` in
a test, and OPFS if IndexedDB turns out to be too slow.  The layout (page size,
chunk size, bucket size) lives in the store's own metadata, so a cache written
before the constants moved still reads, and a test can build a small store that
still crosses every boundary.

Caches are keyed by uri, mtime and size, and swept down to three: what is here
can always be built again, and eight gigabytes is not something to keep for a
clip nobody opens.

### int16, with a scale per page

The pages are a cache for **drawing and monitoring**, not a master.  int16
halves the disk and the reading, and each page carries its own peak as a scale
— block floating point — so a decoder that hands back samples past 1.0, or a
float wav that does, is not clipped.  A flat top in the waveform where there is
a real peak is a peak you cannot click on.

Nothing that leaves the editor comes from the pages.  A region saved or
exported is decoded **again from the source at full resolution**, because that
is what a Sampler will play (`MediaResolve` → `derive`).  This is also why
float32 on disk was not needed: what a sample IS in this codebase is already
its source plus an edit list, not a buffer.

### The index

An entry every five seconds: where in the container to start reading again, and
which sample that lands on.  Exporting ten seconds out of the middle of twelve
hours decodes ten seconds.

The spacing is also the pre-roll.  A decoder started mid-stream takes a few
frames to come right — mp3 carries part of a frame in the frames before it,
AAC has its overlap, Opus asks for 80ms — so what lies between the entry and
the wanted audio is thrown away, which is far more than any codec needs.  No
format has to declare how much pre-roll it wants.

A wav and a flac need none of it: a sample number and a frame offset are both
exact, and reading from one begins precisely where the entry says.

## Reading a container

`decodeAudioData` cannot stream: it wants the whole compressed file in memory
and hands back the whole decoded result.  So the container is walked into
packets and those go through WebCodecs a few at a time.

```
demux.js        which container, and a demuxer for it
demuxMP3.js     frame headers, walked; Xing for the length
demuxMP4.js     the sample table, flattened to one offset and size per sample
demuxWebM.js    EBML; SimpleBlocks inside Clusters
demuxOgg.js     pages and segments; Opus only
audioSource.js  packets -> WebCodecs -> float blocks.  A wav skips the decoder.
FlacFile.js     a flac too: frames decoded here, a frame at a time.
```

All four answer the same way:

```js
{config, rate, channels, length, async *packets(from)}
```

`offset` on a packet is whatever THAT container needs to start reading again
there — a byte offset in an mp3, a sample number in an mp4, a cluster or a page
in the other two.  Nothing outside looks at it: the import writes one down
every few seconds and hands it back later.  Timestamps run from zero at
whatever `packets` was resumed from.

`test/demux.js` checks all of this against `ffprobe` over files `test/media.sh`
makes with ffmpeg, including the one that matters: that resuming from a
recorded offset gives back exactly the packets that follow it.

## Drawing

`PagedSource` answers every draw at once, from the coarsest thing that can, and
sharpens behind it:

| zoom | from |
|---|---|
| `spp` ≥ coarse | the coarse level, in memory — always there |
| bucket ≤ `spp` < coarse | level-zero peak chunks, read from disk |
| `spp` < bucket | the sample pages themselves |

A read that has not landed falls through to the coarser thing that has, and the
view is told when it arrives (`onReady`) so it redraws.  Zooming in shows the
shape immediately and sharpens a frame later, rather than showing a hole.

What a column covers is looked up through the piece list first, so each column
is drawn from the stretches of the original it is actually made of, with that
piece's gain or flip put on before it is merged.  A cut through the middle of
twelve hours changes nothing on disk and the waveform redraws immediately.

A column that straddles two tiles reads both.  A peak that fell on the far side
of a boundary is a peak the view would never draw, and `test/pages.js` holds
the paged source against the in-memory one column for column to prove it does
not happen.

## Playing

The audio thread cannot read a page: IndexedDB is asynchronous and a worklet
that waits has already missed its deadline.

```
PagedFeed      reads ahead of the playhead, fills a ring  (in PagedFeeder, a worker)
sampleBlock.js  what goes down the ring
SamplePreview   pops blocks, fades, reports where it is    (the worklet)
```

What goes into the ring is **blocks**, not a stream of samples, and each
carries a header: which run of the transport made it, how many frames, which
sample of the clip it starts at, and whether it is the last.

That header is what makes a seek free of races.  Nothing is drained and nothing
is acknowledged — the editor bumps the run number and hands the same number to
both ends, so whatever is already in the ring belongs to a run that is over and
the worklet drops it as it comes past.  The ring is a second deep, so without
this a seek would be heard a second late.  It is also where the playhead comes
from: the block says where it is, so no counter has to be kept in step across
three threads.

The feed has no play or stop.  It only ever keeps the ring full, so a run that
starts where the last one stopped begins with its audio already read.  The
worklet holds the transport, because it is the side that can fade sample
accurately.

## Editing without a buffer

`WaveDoc` rewrites the samples: a cut allocates a new buffer and copies what is
left into it.  At half an hour that is a third of a gigabyte moved per edit, and
at twelve hours the audio is on disk in int16 pages — the very thing an edit
must not write to.

So a paged clip is a **piece list** (`PieceList`, `PagedDoc`).  Each piece is a
stretch of some source read under a gain, a phase flip, or backwards:

```js
{src, at, len, gain, invert, reverse}
```

There is exactly one mutator, `splice(at, del, pieces)`, and every op is
expressed as one — a cut is a splice with nothing to put back, a gain is the
same stretch handed back carrying a number, a reverse is the pieces in a range
put in the other order with their own flag flipped.  It returns the splice that
undoes it, carrying the pieces it removed, and that is the whole undo model
(`EditStack`, which `WaveDoc` now shares).

None of it reads a sample or writes one.  Undoing a cut through the middle of
twelve hours costs the forty bytes the piece was written in, and a copy is a
piece list — so a paste is exact and free, and what it refers to is only read
when something has to make a sound.

`PieceList.tidy` puts neighbours that were one piece back together, or a long
session ends up walking thousands of pieces to draw one column.  In practice a
few hundred randomized edits settle at a few dozen pieces.

What is gone is the ops that resynthesise — a fade, a stretch, a pitch shift
over a region.  Those are not missing so much as relocated: a fade, a gain, a
stretch and a shift are values the whole clip is SET to rather than edits made
to a region (`sampleParams.js`), and that is where they live for a paged clip.

Three things then read the list, and each maps view positions to the original's
through `spans(from, to)`:

| | reads |
|---|---|
| `PagedSource` | peak tiles, for the column |
| `PagedFeed` | int16 pages, for the ring |
| `sampleStream` | the original file, at full resolution |

## Streaming out

Nothing assembles the export, in either direction.  `sampleStream` walks the
piece list and decodes each stretch again from the source; `encodeStream` feeds
the encoder and hands each packet straight to a sink.

A decoder cannot run backwards, so a reversed stretch is decoded forwards in
four-second chunks from its far end and each chunk turned round — one seek per
chunk, which the index makes affordable.

The three containers differ only in how much each has to be told before the
audio:

 - **WAV** — the length is arithmetic (`frames × channels × 2`), so the header
   goes out first and complete.  Nothing to seek back to, which is what lets a
   twelve hour export go into the user's library, written in chunks.
 - **MP4** — the sample table describes every packet, so the file is turned
   round: `ftyp | mdat (streamed) | moov`.  Only the size and duration of each
   packet is kept — eight megabytes of typed array for two million packets
   rather than the packets themselves.  The mdat header goes out as a hole and
   is patched at the end: four bytes, one seek.
 - **WebM** — a Segment may declare an unknown length and a Cluster carries its
   own timecode, so nothing at the front has to know what follows.  No index,
   no patching.  The cost is a Duration of zero: a player works the length out
   from the clusters, so the seek bar only settles once the file is read.

Sinks (`sink.js`): `fileSink` (seekable, for `showSaveFilePicker`), `mediaSink`
(chunked into the library, cannot seek), `blobSink` (in memory, for tests).

**Fixed along the way:** the old export path took `this.out`, which is
`renderParams` output — the gain and the fades were *not* in it, so what you
saved was not what you heard.  They are applied over the clip's own timeline in
`WaveEditor.outFor` now, for both kinds of document.

## The Sampler plays them too

The same storage, a different reader.  A Sampler is random access -- a head per
voice, eight grains each landing anywhere, reverse, a scrubbed position -- so
there is nothing to read *ahead* of.  What it gets is a resident window instead
of a ring: `algo/SampleWindow.js`, filled by a worker straight into shared
memory.

```
SampleWindow            slots x channels x pageSamples float32, in a SAB
  meta[slot]            the page each slot holds, -1 while it is being filled
  meta[slots + slot]    ...and the page the audio thread wants there
SampleFeed              reads what is wanted, writes the take   (in SampleServer)
samplePages.js          the main thread's half: windows, takes, the worker
```

### What it cost before

`1 << 22` samples, allocated in the constructor: **32MiB for every Sampler in
the project**, whatever it held, and a ceiling of 87 seconds at 48k.  A one
second kick paid the same as an eighty second loop, `reset()` zeroed all 32MiB
on the audio thread, and `update()` rescanned the whole buffer thirty times a
second while recording.

| the sample | window | pages? | worker? | can miss? |
|---|---|---|---|---|
| 1 s kick | 384KB, exact | no | no | never |
| 40 s loop | 15MB, exact | no | no | never |
| 4 min song | 57MB, exact | no | no | never |
| 12 h recording | 32MiB | yes | yes | only outside the pin |

`HOLD_SECONDS` (5 minutes) decides, and the length is read off the container
(`clipSeconds`) rather than taken from the library, for the same reason the
editor reads it there.

### One reader, two shapes

A held sample is a window with ONE slot, as long as the sample, and `pageBits`
of 31 -- so `pos >>> pageBits` is always 0, `pos & pageMask` is `pos`, and the
page arithmetic folds away without a branch or a second code path.  A held
sample cannot miss, and `test/sampler.js` holds the reader against
`FastResample` over the old flat buffer: **bit-identical at every fractional
position in both channels**.  The interpolation itself is one function now
(`lagrange4`), because two readers of the same samples must not disagree.

Slots are **direct mapped** -- `page & slotMask` -- which is what makes the
guarantee worth stating: a contiguous run of at most `slots` pages is resident
all at once with nothing evicting anything.

### Glitch-free means bounded, not lucky

 - **A region that fits is pinned.**  Then every read -- any grain, any jitter,
   reverse, any scrub -- is in a pinned slot, and there is no prefetch heuristic
   to be wrong.  This is what nearly every musical use is.
 - **A region that does not fit is streamed**, with a second of lookahead per
   voice, the same depth `PagedFeed` uses.  A loop's turn is a jump, so where it
   lands is asked for too.
 - **Everything else is clamped into what is resident** (`Sampler.ok`) rather
   than allowed to miss.  Over twelve hours that bounds grain jitter to the
   window instead of the clip, which nobody can hear, and it is the only way
   case two is glitch-free.
 - Two samples in from the edge, because the interpolator takes four taps: a
   position clamped to the last resident sample still reads the two after it.
   That was measured, not reasoned about -- it was 942,000 misses in 400 blocks.

`test/window.js` is the oracle.  The store is given a latency **counted in
audio blocks** rather than milliseconds -- the audio thread there runs hundreds
of times faster than real time, so a wall-clock delay would either be skipped
or turn the test into a stopwatch -- and every guaranteed case asserts **zero**
misses.

A read that misses anyway holds the last resident position rather than falling
silent, and a Sampler missing half a second's worth says so through `ctx.warn`:
nothing filling the window at all is a component playing silence, and it should
not do that quietly.

### An offline render waits

A render is the one place in the codebase where audio may wait for the disk, and
the only place it has to: it produces faster than any timer would answer, and
there is nothing to read *ahead* of.  So `RenderWorker` owns the feeds itself
and pumps them **between blocks, awaiting** -- every page a block asked for is
in hand before the next block runs.  `renderSong` marks its resolve `offline`,
which is what stops the page worker being given the same window to fill as well;
two fillers writing the same slots would race.

The first block is covered by the window asking for the head of the clip the
moment it loads (`fill`) rather than on the block that first reads it -- a
hardware sampler's preload, and it takes the warm-up miss out of the live path
too.

`test/window.js` renders ten seconds of a paged clip this way and asserts zero
misses, including the first block.

### Recording

The window is the take's buffer, with a flusher trailing the record head.

 - **Pages are 8192 samples** (170ms, 64KB) -- the flush granularity, so also
   what a crash can lose.  The window is 64 of them, 11s: sized by the flush
   lag and not by the take, and deliberately deeper than the ring it flushes
   down, so a writer that stalls is caught up with rather than losing the take.
 - **The window is allocated by the audio thread**, on the rising edge, and the
   main thread attaches a store and a ring whenever it gets there.  A take that
   waited for the main thread would start whenever the event loop allowed --
   tens of milliseconds late on a punch-in.
 - **The flusher reads the WINDOW**, not the record loop.  So a session that
   arrived late, or a ring that filled, catches up by reading what the window
   still holds, and there is one account of the take rather than two that can
   disagree.
 - **A take's pages are float32**: the argument for int16 is that a region saved
   comes from the source, and a take HAS no source -- these pages are the master.
   Twice the disk for the one case where the alternative is losing the only copy.
 - The audio it appends to is written by the **main thread**, from the samples it
   handed the component in the first place.  Nothing is read back out of the
   audio thread, and priming a store the recorder is also writing stays one
   writer, in order (`prime` then `primed`).
 - **Keeping a take** streams it out of its store into a wav in the library
   (`streamStore` -> `encodeStream` -> `mediaSink`), so twelve hours never
   exists in one piece.  `dump()` is only for a held sample now.
 - Recording is **not per voice** any more.  It was inside the voice loop, so
   two sounding notes advanced the record head twice per sample and wrote the
   input into the buffer twice.  There is one buffer; the lowest sounding voice
   is where the input is read from.

### The envelope

The plot's 1024 columns are **accumulated as the audio arrives**, with the
bucket doubling when they run out (`envSeek`/`envAdd`/`envStep`), because a take
has no buffer to rescan -- what was recorded is on disk.  The bucket stays
FRACTIONAL so the columns come out full: a floored one covers
`1024 * floor(bucket)` samples and leaves the rest of the plot empty, which is
the stretch against the position markers that `test/wave.js` pins.

A paged sample publishes no envelope at all.  The UI draws it from the coarse
level beside its pages, the same `PagedSource` the editor uses -- shared through
`ui/clipSource.js`, which is also what makes the caches shared: open a clip in
the editor and the Sampler's is already built.

### What a paged sample gives up

Its own edit list.  A Sampler's edits are replayed onto decoded channels, and
paged there is nothing to replay them onto -- reading a piece list per sample is
not what a grain cloud should be doing.  The region ports are the trim, and
loading a long sample with edits already on it says so in the console.  The
piece list is ready for it if it is ever wanted; `PagedFeed` already reads one.

## What is not done

 - **Stretch and pitch on a paged clip.**  Rendering twelve hours through a
   vocoder needs somewhere to put the result, which means a scratch source in
   the page store and a progress bar.  The piece list is ready for it — a
   rendered stretch is a piece over that scratch — but nothing writes one yet.
 - **Cross-document paste.**  A copy is a piece list, and its pieces name
   sources the other document does not have.  Within one clip it is exact and
   free; between two it needs the audio to be materialised into a scratch
   source first.
 - **Vorbis in Ogg or WebM**, and laced WebM blocks.  Neither is written by
   anything Skwerl talks to; both fail with a clear message rather than
   quietly.
