# Banks dialog

One way to see and manage a component's banks, the same on every component
that has them: a dialog in the media browser's style -- a tile a bank, each
drawn, picked like files, heard through the component -- and a file of
banks for every kind, so a set of them saves and loads as one.

THE PLAN, 2026-11-01.  Agreed; built (log at the end).


## His picks

 - **Each kind keeps its own file**, no new extensions: the NES, PM-6, MIDI
   and seq files that already hold several stay as they are, and
   `.skwerl-wt` and `.skwerl-samp` learn to hold several -- each item a
   reference or a document.
 - **What holds a reference can hold the data instead**: a set's item can be
   the document itself where it would name one, and a sample document can
   carry its audio where it would name the file.
 - **A banks file keeps what the component keeps**: data where the
   component holds data (NES, Distortion, Piano Roll, Beat Seq), references
   where it holds references (Wavetable, Sampler, Convolution Reverb) --
   except PM-6, whose set is written as the presets themselves.
 - **Heard through the component**: picking a tile makes it the bank on
   show, so the next key plays it with the patch around it.  Close keeps
   the last one picked; Cancel puts the original back.
 - **Every component at once.**


## The components

| Component | A bank | Its banks file |
|---|---|---|
| NES Instrument | a preset, inline | `.skwerl-nes` `{nes: 3, items}` |
| Piano Roll | a pattern, inline | `.mid`, a track a pattern |
| Beat Seq | a pattern, inline | `.skwerl-seq` `{seq: 2, items}` |
| Distortion | a curve document, inline | `.skwerl-wt`, a set of documents |
| Wavetable | a copy: a document's frames, or a .wav's audio by hash | `.skwerl-wt`, a set |
| Sampler, Convolution Reverb | a reference to a sample | `.skwerl-samp`, a set of references |
| PM-6 | a preset, a copy | `.skwerl-pm6` `{pm6: 2, items}` |

Every one holds them as `data.banks` and `data.bank`, the one on show --
the Piano Roll's and the Beat Seq's patterns included, which were
`patterns` and `pattern` (Joseph, 2026-11-07).

A bank copied from your library says where from, `from: {id, version}`
(Joseph, 2026-11-07, see engine/carry.js): what a bank holds is the
project's, edited in the project, and only audio is referred to.  A PM-6's
banks file Exports as a DX7 `.syx` too.

A banks file opened anywhere it already opens -- the panel's Open, a drop
on the face -- adds its banks after the last, as NES files do now; one
bank still replaces the bank on show.


## One shape for every set file

**Every file holding several things is one shape, always a set, even of
one** (Joseph, 2026-11-07, `engine/setFile.js`):

```js
{<tag>: <version>, items: [...]}   // wt 3, samp 4, pm6 2, nes 3, seq 2
```

A reference into another file is `{name, src, item?}`, `item` its index
there -- a Wavetable's bank, a PM-6's (was `preset`), and a sample set's,
which can now reach past item 0.  Audio carried inline is `audio: {ext,
data}`, base64, in a wavetable set as in a sample set (a wavetable set's was
`wav`).  Dropped on the grid, any set is a bank per item.  Each reader still
takes its older forms -- a lone `{wt: 1, frames}`, `{samp: 2, ...}`, `{pm6:
1, presets}`, a lone NES preset or `{presets}`, `{seq: 1, patterns}` -- and
the shipped media was rewritten into the new shape.

```js
{wt: 3, items: [
  {name, src, item?},             // a reference: a .skwerl-wt or a .wav table
  {name, frames},                 // a document, in place
  {name, audio: {ext, data}},     // a .wav table's own bytes
]}

{samp: 4, items: [
  {name, src, item?},             // a reference: audio, or a .skwerl-samp
  {src, regions, ...},            // a document over a file
  {audio, regions, ...},          // ...or over the audio it carries
]}
```

**When the data goes in** (his call): a choice on save -- **Include the
data** in the banks dialog's Save and the wave editor's.  Off, references
are written as the component holds them; on, every referenced item's data
goes into the file and it stands alone.  **Carried audio** is the referenced
file's own bytes, as they are (WAV, FLAC, MP3...), base64 with its type:
exact, nothing re-encoded, decoded as the file itself would be.

**His picks, 2026-11-01 (second half of step 3):**

 - **Carried audio, opened, goes into the library**: written once as its own
   file in your library (`Samples/<the file's name>/<item>`), and the bank
   refers to it -- a project still carries a pointer, not the audio.
 - **A Wavetable bank refers INTO a set**: `{src, item}`, as a PM-6 bank
   does; the pencil edits that item and its save writes it back into the
   set.
 - **A `.wav` table carried in a set is its own bytes**, read exactly as the
   file would be -- the same rule as audio (`audio: {ext, data}` since
   2026-11-07).

What reads ONE -- a Curve, a lane's clip, the wave editor -- takes a set's
first item; what holds banks takes them all.

**ONE reader a format** (his rule, 2026-11-01): there are not several
readers of these files.  Each format has one module that reads it -- a file
or a uri in, its items out, references resolved and carried data decoded
the same way for everyone -- and one that writes it, and every user of the
data goes through them: the components, their faces and panels, the lanes,
the wave editor, the previews, the drops, Export / Transcode.  Today's
scattered reads (`loadDoc`, `wtWave`, `mediaPreview`'s, `sampleBag`'s,
`openPagedClip`'s, `MediaResolve`'s, the lane kinds') are found first and
folded into them before the formats change, so the change is made once.


## The dialog

`components/BanksDialog.vue`, opened from a new button on every panel's
bank tools (`BankTools`).  It holds nothing: the banks, and every change to
them, are the host's (`banks.js`), each change one undo step in the panel's
own history.

 - **Tiles**: every bank, numbered and named, drawn as the media browser
   draws that kind -- by its file where the bank is a reference, from its
   data where it is inline -- and the one playing marked.
 - **Pick**: click, Ctrl and Shift click, Ctrl-A, the arrows -- the
   browser's own (`pickList`).  A pick is heard (above).
 - **Add**: from the library, several files at once (a banks file brings
   all of its); blank; a copy of each picked.  After the last.
 - **Delete** the picked, asking where it is more than one.
 - **Reorder** by dragging tiles.
 - **Rename** the one picked.
 - **Save** the picked, or all of them, as one banks file of the kind, by
   the browser's own save dialog.

Each component brings a small adapter -- what a bank is drawn from, how its
banks are read from and written to its file -- beside the `newBank` it has
already.

**What it needs from elsewhere**: `MediaPreview` draws a library item by
its uri; an inline bank has none, so it learns to draw from data it is
handed (an NES preset, a curve document's preview, a pattern as a clip).
PM-6's preview draws a file's first preset; it learns to draw the one a
bank names.


## Order

1. `MediaPreview` from data; the dialog; BankTools' button; NES's adapter
   (its file exists).
2. Piano Roll and Beat Seq (files exist), Distortion (the multi-document
   `.skwerl-wt`).
3. One reader and one writer for `.skwerl-wt` and for `.skwerl-samp`:
   every existing read of either found and moved onto them first, behaviour
   unchanged and tested; then sets and carried data added there, once;
   then Wavetable's, Sampler's and Convolution Reverb's adapters.
4. PM-6: its banks resolved into a `.skwerl-pm6`.
5. Help, tests: every adapter's banks through its file and back.


## Noticed on the way

`docs/Media_Library.md` still describes a Type dropdown in the save dialog;
it went 2026-09-27 (see `engine/mediaFormats.js`).


## Log

**2026-11-01, step 1.**  `components/BanksDialog.vue`, opened by BankTools'
▦ where the host passes `managed`; NES's adapter in `ui/nesBank.js`
(`bankView`, `readBanks`, `banksComp`).  The edits are `ui/banks.js`'s, new
and shared: `insertBanks` (with `fill`, a lone blank bank taken -- what a load
does), `deleteBanks` (which `delBank` and `clearBanks` now are), `orderBanks`,
`renameBank` (the NES panel's rename is it).  A pick is a worker preview of
`bank`; Close commits it with `setBank`, Cancel previews the committed one
back, and so does the dialog torn down with its host.  `MediaPreview` takes
`given: {data, clip}` for what has no file.  `nesFile` writes a list of one as
the plain preset.  `pickList.pickOnly` takes 0 now (index keys).  Tested:
test/banks.js (each edit and its inverse); in the browser: picks, Copy, Delete
asking, drag to the end, rename, Close, undo, Escape.

**2026-11-01, his additions.**  The dialog orders and draws as the media
browser does, by shared code: `components/viewOrder.js` (orders, direction,
tiles or list, kept in localStorage; `columns()` for the arrows),
`components/ViewBar.vue` (its bar, own help `ui/ViewBar`) and
`components/mediaGrid.styl` (tiles and rows), the gallery moved onto all
three.  Banks order by Bank, Name or Size -- a VIEW, his pick: numbers stay,
and a drag reorders only in Bank order, first to last.  Size is what a file of
that bank alone would be (`savableFor(...).data`).  The footer's buttons have
icons.

**2026-11-01, step 2: Piano Roll and Beat Seq.**  The adapter is the note
editor's, once for both (`clipUI` and `loadDesc` options; SeqEditor's own
`mediaComp` and `loadMedia` folded in): `patternsIn(uri)` is the editor's one
reader of its file -- a MIDI file's tracks or a `.skwerl-seq`'s sequences --
used by Open and by the dialog's Add; `bankView` draws a pattern as its clip;
`banksComp` is Save's document with the list as its patterns.  A pattern from
a file keeps a name of its own (`SeqKind.clean` now keeps `name`); MIDI holds
none, so its tracks come back named for the file.  Round trips checked in the
browser, three banks each way.

**Distortion moves to step 3**: its banks file is a `.skwerl-wt` SET, and by
his one-reader rule the format changes only after its reads are folded into
one module.

**2026-11-01, step 3, first half: one reader a format.**  Nothing new in the
formats yet; every read moved, behaviour unchanged.

 - `engine/wavetableFile.js` is the one reader of a wavetable file, either
   format: `wavetableOf(path, bytes)` (pure, so Node and the media server use
   it) and `readWavetable(uri, at)` give items as the file holds them --
   `{name, frames}` or a table's `{name, data, size}` -- and `tableDoc`,
   `tableSamples` and `readTableDoc` give each user what it took before.
   Moved onto it: `MediaResolve` (the oscillator), `XferView` (Distortion's
   Open), WaveDocEditor, App's History, `mediaSave.wavetableAs`, both
   previews, and the media server's preview.  Gone: `wtWave.loadDoc`,
   `wtWave.docFromWav`, `WaveTable.fromWav`, `framesFromWav`, `encodeWav`;
   `WaveTable.framesOf` is the resampling they shared.
 - Why items and not documents: a `.wav` as a document is re-rendered at
   2048 a frame, while the oscillator plays it at the file's own size.
 - `engine/sampleFile.js` is the one reader of a sample document
   (`sampsOf`, `readSamps`), apart from `sampleDoc.js`, which the worker
   imports.  Moved onto it: `sampleBag.sampleFields` (Sampler, Reverb, lane
   clips, both sample editors) and the preview.
 - Checked: the old code from HEAD against the new on all 2060 shipped tables
   -- document, oscillator samples, preview: identical -- and on synthetic
   tables of 256, 600, 1000 and 3000 a frame for the resampling no shipped
   table needs.  test/tablefile.js; test/frames.js reads through the reader.
   In the browser: both previews and the server's, the oscillator on both
   formats, Distortion's Open on both, a sample document opened and
   previewed.
 - Left: `mediaImport.wavKind` looks at a disk file's `clm ` chunk to file
   it under a kind, and reads no table.  Noticed: App's History reads every
   non-project file as a wavetable, so a PM-6 or NES file's versions fail to
   open (as before).

**2026-11-01, step 3, second half: sets, carried data, four adapters.**

 - `.skwerl-wt` sets (`{wt: 2, items}`): `itemsOf` (as written), `tableOf`
   (a carried `.wav`'s bytes as its table), `readWavetable` (references
   followed, four deep at most), `wavetableFile` (one document stays the
   plain document), `carryTable`, `writeItem` (one item put back).  `WaveDoc`
   saves `{items}` too.  Export/Transcode of a set: a `.skwerl-wt` of every
   item, or a `.wav` an item (`mediaSave.MANY`, shared with NES).
 - A Wavetable bank `{src, item}`: `MediaResolve` plays the item and keys it
   `src@item`; relink drops `item`; the face draws it (`mediaPreview(uri,
   item)`, MediaPreview's `index`); the pencil session opens the item and a
   save over its own file writes that item back (`writeItem`), anything else
   writes a plain document as before.
 - `.skwerl-samp` sets (`{samp: 3, items}`): `sampsOf`, `readSamps`
   (references to documents followed, carried audio LANDED in your library
   at `<file's name>/<item><ext>` once -- the same bytes found there are used
   again), `sampsFile` (one document plain, carrying `audio` or not),
   `carrySamp`.  `sampleItems` is a file's items as holder fields;
   `sampleFields` its first.  The preview draws a set's first item and says
   how many.
 - `banks.openBanks(uris, one)`: what Open and a drop do on every banked
   holder now -- one bank's worth the host's own way, several after the last
   (NES's `loadAll` became it; its undo says "open bank").
 - Adapters: `ui/xferBank.js` (Distortion's view and panel), `ui/tableBank.js`
   (Wavetable's face and panel), `ui/kinds/sample/sampleBanks.js` (Sampler's
   face, Reverb's panel).  The dialog: reference tiles by `{uri, index}`,
   sizes measured as banks change (a reference's is its file's), and
   **Include the data** on Save where the host holds references; the wave
   editor's Save of a document has it too.
 - SampleFace loads the dialog lazily: an import cycle through MediaPreview's
   clip kinds came back to it.
 - Checked in the browser: each adapter's Open of a set and of one file, its
   dialog, Save as references and carried, read back; a bank inside a set
   played and drawn; `writeItem`; carried audio landed and found again;
   Transcode of a set.  test/tablefile.js covers both formats' sets.
 - Left: a Sampler bank that is a document is drawn as its whole file, not
   its regions; an old bag's `params` with no regions saves as a plain
   reference.  BankTools' `managed` stays until PM-6 has its adapter.

**2026-11-01, step 4: PM-6.**  `ui/pm6Bank.js` is its adapter: a bank's tile
is its preset's algorithm (`mediaPreview(uri, item)` for pm6 too), and Save
resolves every reference and writes the presets themselves (`PM6Bank`), each
file read once.  Open goes through `banks.openBanks` (`loadFiles`, face and
panel), so a dump or several files ADD after the last bank instead of
replacing them all; and a file of several presets names each bank as its
preset is named (`pm6File.banksOf`; test/pm6file.js says so now).  With every
holder adapted, BankTools' `managed` is gone: the ▦ button is on every bank
bar.  Checked in the browser: one file, several, Save, read back, preview by
preset, the dialog.

**2026-11-01, step 5: tests.**  test/bankfiles.js takes every adapter's banks
through its own file and back -- NES, Piano Roll, Beat Seq and Distortion
inline; Wavetable, Sampler and PM-6 by reference, with carried data for the
first two -- on hosts made of the mixins' computeds and methods.  Two pieces
of test harness came with it: `test/lib/memStore.js`, the in-memory user
store test/versions.js had to itself, and `test/lib/vueScript.mjs`, a Node
loader hook that loads the `.vue` files a test names as their `<script>`
blocks and any other as an empty component (NoteEditor.vue holds the note
editors' adapter).  The Reverb shares the Sampler's adapter and is covered by
it.  Help was written as each step went.

**2026-11-01, his changes after trying it.**  New and Copy left the footer,
and so did the name field; what can be done with the picked is a right-click
menu with keys -- Rename… F2, Copy Ctrl-D, Save… Ctrl-S, Delete Delete (and
Backspace) -- the SAME code as the media browser's (`components/itemMenu.js`:
the right-click that picks, the entries that carry their action and their
key, the key that does one, a prompt holding the keyboard), the browser's
menu moved onto it with F2 and Delete.  A left-drag from empty space draws a
band and picks what it touches, Ctrl or Shift adding, in both
(`components/bandPick.js`; on the scroller, since the grid is only as tall
as its rows).  ▶ now marks the bank HEARD, which moves as you pick, not the
one Cancel puts back -- which he read as audition not working.
