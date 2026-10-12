# File Access

One way to open a file and one way to save one, whatever is holding the bytes.

`Media_Library.md` built the library: the registry, the tree, the gallery and
the drag-and-drop payload.  What it did not settle is how the rest of the app
reaches them.  An editor's Save was a one-line name prompt, the grid's Save a
different dialog, the wave editor's a third, and Ctrl-S wrote a file to the
download folder.  Four ways to do one thing.

This settles it, and finishes the seam the cloud plugs into.  All of it is
built; what follows is what is there.


## Principle

**Save and Open mean the library.**  Both are the gallery, opened where the
thing being saved or opened belongs.  No editor owns a file dialog and nothing
outside the gallery writes to disk.

**Import and Export mean disk.**  They are in the gallery's footer and nowhere
else.  Getting a file in or out of Skwerl is one operation on the library, not
a second save path bolted to whatever editor happens to be open.

Three exceptions, all deliberate:

 - **Workspace Import/Export** is always disk.  It is a backup of the whole
   store, so a store is the one thing it cannot go through.
 - **Project Import/Export** on the main menu is disk too: the project that is
   loaded, in or out, without going through the library (Joseph, 2026-09-27).
   An imported project has no slot, so its first Save asks for one.
 - **Dev-server writes** -- a shipped library or a class face written back into
   `media/` -- are for developing Skwerl, not for using it (see
   `server/MediaServer.js`, `Libraries.store`).  They stay as they are.


## The store seam

`MediaRegistry` fanned out by source, but only for reading.  Every write went
straight to `user`: `put` took no source at all, and `exists`, `remove`, `move`,
`mkdir`, `removeDir` and `onChange` named the module directly.  Ten more modules
skipped the registry entirely and imported `UserMedia` -- the session autosave,
the library store, the export sink, the recorder, the preview cache.  Swapping
in a cloud store would have meant finding all of them.

So: every call goes through `store(source)`, and a store implements all of what
the app actually does with storage.  The five methods in `Media_Library.md` were
never enough -- a recording is written in chunks, a paged clip is read in chunks,
previews are cached beside the item, and folders are items too.

```js
carries(kind)                   // does this source have this kind at all
list(kind)                      // -> {kind, files: [{path, size, mtime, meta}]}
all(kind)                       // ...half-written and hidden ones too
get(kind, path)                 // -> the item record, or null
load(kind, path)                // -> ArrayBuffer | string | Blob
chunk(kind, path, seq)          // one chunk of a paged item
preview(kind, path)             // what it has ready, or null

put(kind, path, data, meta)     // one complete item
create(kind, path, meta)        // ...or one written as it arrives
append(kind, path, seq, chunk)
update(kind, path, fields)      // `done: true` finishes it
putPreview(kind, path, data)

remove(kind, path)
clear(kind)
move(kind, path, dest)
mkdir(kind, path)
removeDir(kind, path)

onChange(fn)                    // -> unsubscribe
usage()                         // -> {usage, quota}
persist()
writable                        // false for a source that only ships things
```

`disk` implements `carries`, the reading half and `writable: false`.  The
refusal is the registry's -- `writeStore()` is the one place that says built-in
media is read-only -- so a read-only source implements no writes at all rather
than a dozen methods that throw.  `onChange` and `putPreview` are optional the
same way: a source with nothing to announce and nothing to cache has neither,
and the registry calls both through `?.`.

`user` implements all of it, which it already did.  `cloud` implements all of it
over a network with a local cache (see `Cloud_Library.md`), and nothing above
the registry knows the difference.

Where a plain write goes is `registry.defaultSource` -- `user` today, the signed
in account later.  That is the whole of what "swap the storage component" has to
mean: a caller that does not name a source gets the default, and the default
moves.

`registry.store()` is that store, read per call rather than held: a recording is
written over minutes and a workspace transferred over minutes, and neither is
the caller's to pin.

### Two doors, not one

`put()` is a write **the user asked for**, so it is where the overwrite question
gets asked and the only place it is asked.  `write()` is one nothing asked for
-- the session autosave, a library persisting itself, a project installing its
own media -- and there is no slot to defend.  Both land on the same store; the
difference is whether a dialog is owed.

Chunked writers -- a recording, a long export -- go to `registry.store()`
directly, because there is no Blob to hand to either of them.

### Moving is a write too

`move()` asks the overwrite question the same way `put()` does, and returns null
when it is declined -- so a caller can tell a move that happened from one that
did not.  The store refuses to move onto an occupied path rather than deciding
for itself what an overwrite means, so what stood there is dropped here, after
the answer and never before it.

Three things do one: **Rename…**, which is a new name in the same folder;
**dragging an item onto a folder**, which is the same name in a new one; and
**Move…**, the folder picker.  The first two go through `LibraryTree.moveTo`, so
they cannot come to differ.

**All three work on any of the user's own items** (Joseph, 2026-10-12).  They
were projects only from 2026-09-19: everything but a project is held BY a
project, by address, so moving one breaks whatever was using it until that
project is next loaded and Locate… puts it back.  That is now accepted;
`canMove` in `mediaRename.js` is the rule.

`moveDir()` renames a folder, which is not a rename at all -- a folder is a
prefix, so it re-keys every item under it, nested folders and the marker that
makes an empty one exist included.  It asks about collisions **once, for the
folder**, through a callback rather than the `confirm` hook: a folder-full of
separate dialogs is not a question, it is an obstacle.  With nobody to ask, a
collision refuses the whole rename rather than quietly writing over anything.

A media drag therefore means two things by where it lands -- copy into a
component on the grid, move into a folder in the library -- so `startMediaDrag`
allows `copyMove` and each target names its own effect.  Which kinds are in the
drag is the one thing readable during `dragover`; the uris are not.  So the kind
decides whether a branch takes the drop, and the drop itself filters to the
items it can actually move.

### Which kinds a source has

Not every source has every kind: nothing shipped is an EQ setting (those presets
are a module) and nothing shipped is a recording.  That used to be
`source != 'disk' || spec.disk`, written out in three places -- so adding a
third source meant finding all three and getting the same expression right each
time.

It is `store.carries(kind)` now, asked through `registry.carries(source, kind)`
and nowhere else.  The shipped store answers from the kind table it ships;
yours answers yes to everything.

`KINDS` moved to `mediaKinds.js` to make that possible: the registry reads each
store's default export as it evaluates, so a store importing the table back from
the registry would have found nothing there.  The same reason `mediaPath.js`
exists, and `MediaRegistry` re-exports both so nothing that reads them moved.

The other half of that cleanup is in `mediaPreview.tablePreview`, which asked
whether the source was `disk` to decide whether to use the preview it handed
back.  It asks the preview's **shape** instead -- a cached one carries `_v` --
so a store that both generates previews and caches them, which the cloud will,
answers both callers without either one naming it.

### The order they are shown in

`KINDS` is written in the order the app shows them -- Projects, Libraries,
Samples, MIDI, Wavetables, Curves, Sequences, EQ Settings, Recordings -- and the
tree, the gallery and the icon strip all walk it, so one edit moves all three.

The one thing that did not follow was the left panel's own library rows: they
list what is LOADED rather than files, so it builds them itself, and it used to
APPEND them.  That pinned Libraries last however the order read.
`LibraryTree.sourceRows` splices them in at `library`'s position now.

### What is not media

`idbPages` holds the page cache for a clip too long to decode: int16 pages, an
envelope and a resume index, all of it rebuildable from the source it came from.
It is the **one** module that names the local store on purpose, and it says so.
Eight gigabytes of rebuildable pages must never follow the default source onto a
network, and its `wavecache` key was never in `KINDS` -- it is using IndexedDB,
not the library.

Its own mtime-and-size cache key does come off the library, through
`registry.item(uri)`, so a shipped file replaced in dev now invalidates the
cache built from it.  It used to ask the user store about a disk path, get
nothing, and key every shipped clip on `0-0`.

### Path rules

`DIR`, `isDir` and `hidden` were the local store's, and the registry imported
them from it -- so the seam depended on the thing behind it for rules that are
not its.  A cloud library hides a dotted name and marks an empty folder exactly
the same way.  They live in `mediaPath.js` now, with the name helpers, and
`MediaRegistry` re-exports them so nothing that reads them had to move.


## Places

**A place is a purpose, not a folder.**  A Distortion opening a wavetable should
land in the distortion tables, and it should still be one click from every
wavetable there is.  Neither a hard filter nor a bare kind gives that.

```js
// engine/mediaPlaces.js
export const PLACES = {
  distortion: {kinds: ['wavetable'], dir: 'distortion'},
  wavetable:  {kinds: ['wavetable']},
  sample:     {kinds: ['sample', 'recording']},
  impulse:    {kinds: ['sample', 'recording'], dir: 'reverbs/im'},
  ...
}
```

A call site names the place and nothing else.  The table is central so two
components wanting the same place cannot drift apart, and `dir` matches folders
that already exist on both sides -- `media/wavetables/distortion` ships one --
so nothing moves and no `disk:` uri in a saved project breaks.

`kinds` is the whole of what the browser offers -- that is the preselection,
and it is what keeps a curve out of a browser opened off a wavetable element.
The kind strip narrows *within* it and starts unset, so a place taking a sample
and a recording shows both until you say otherwise.  The strip is the one from
the left panel, extracted so both draw it (`MediaKinds.vue`), and it appears
only where the place takes more than one kind: a one-icon strip is a
decoration.

`dir` is where the gallery opens, falling back to the kind's root when that
folder holds nothing.  One folder, not a list: the tree is live, so the sibling
holding every other table of that kind is one row away.

### Memory

Where you were is remembered per place, falling back to per kind, so a
distortion browse and a plain wavetable browse do not drag each other around.
What is remembered is the selected node and the set of open folders, in
localStorage beside the panel's own.

The gallery opens at the first of these that resolves:

1. the `src` it was given -- the item already loaded
2. the remembered node for this place, folders and all
3. the place's `dir` -- yours first, then the shipped one
4. the remembered node for this place's first kind
5. the first branch of the library with anything in it

The `dir` comes ahead of the kind fallback, or a place used for the first time
would land wherever some other browser of the same kind happened to be and the
folder would never be reached.

Never the disk source first, which is what it used to do: `SOURCES` lists
`disk` before `user` and the gallery took the first row with anything in it, so
every Open in the app landed in shipped media.

Remembering happens on the way, not on close: a gallery is dismissed with
Escape as often as with a button, and one that only remembered on the button
would forget most of the time.


## The dialog

One `MediaGallery`, three modes -- `open`, `save` and `folder`.  `folder` is
the one an item is moved into: the writable library only, and the grid there
shows what is already in the folder under the cursor.

**Open** emits `pick` with every selected item.

**Save** adds a name field, a Type dropdown and New Folder to the footer, and
**emits a destination rather than writing one**:

```js
{source, kind, path, format}
```

The path already carries its extension -- the dialog put it there, from the same
Type the format is chosen by -- so nothing downstream re-derives it.

That is what lets the wave editor stream eight gigabytes into the place the
dialog chose, instead of handing the dialog a Blob it could not hold.  It also
puts the overwrite question where the answer already is: the dialog is looking
at the folder, so it asks there, and `registry.confirm` stays for the writes no
dialog is involved in -- an import, a drop, a recording.

### The footer slot

A caller may hand the footer controls of its own -- the wave editor's whole clip
or selection, say.  **The footer displays them; it does not own them.**  Their
state and their meaning belong to whoever passed them, which is what keeps one
kind's question out of every other kind's dialog.

### Type

A kind with more than one on-disk form gets a dropdown, and that is the only
place the choice lives.  A wavetable saves as a `.skwerl-wt` document or a
Serum-style `.wav` table; that second one used to be an Export button on two
different panels that wrote into the library, which is not what Export means
anywhere else.  The button went and the dropdown replaced it.

What a kind can be written as is `mediaFormats.saveFormats(kind)`.  Audio is
asked of the browser rather than listed -- which codecs a machine can encode is
the machine's own answer, and it depends on the rate.


## Transcoding

Audio arrives compressed and leaves compressed, and neither is an editor's
business.

 - **Import** takes every format the app can decode -- `flac`, `mp3`, `m4a`,
   `mp4`, `ogg`, `oga` and `webm` alongside `wav`.  The decode side already
   worked: `mediaAudio` falls back to `decodeAudioData` for short files and
   `audioSource` demuxes the containers for long ones.  All it needed was the
   extensions on `KINDS.sample`; the `clm ` chunk test needed no change, since
   it only runs where two kinds claim an extension and that is `.wav` alone
   (see `mediaImport.fileKind`).  A `flac` is not one of the demuxed ones --
   it is read here, like a wav (see [FLAC](#flac) below).
 - **Export** gets the same Type dropdown and encodes on the way out, through
   the encoder that already exists (`encode.formats`, `encodeStream`), with a
   progress bar and a cancel.  Exporting an item as what it already is encodes
   nothing -- those bytes are copied.
 - **Transcode** on a library item is that same encode written back as a new
   item instead of out to a file.  **Beside the original**, which is what a
   transcode means: the same audio in another form, not somewhere else.
   Somewhere else is a Save.

Neither holds the audio.  `mediaTranscode.js` walks the container into packets,
decodes a few at a time and hands them straight to the encoder, so a twelve
hour clip transcodes in the memory a five second one does.  A transcode into
the library streams into a chunked item; an export streams into the file the
user picked where `showSaveFilePicker` exists, and holds the compressed result
where it does not -- Firefox and Safari give no other option, which is why the
sink says which kind it is.

The picker is offered for a single item only.  It needs transient activation
and there is one click, so a batch would put up one dialog and then throw for
every file after it.

The wave editor's `showSaveFilePicker`, its format list and its remembered
format are all gone with it.  It saves to the library, in whatever format the
dialog's Type says, and the library is where anything else is made of it.


### FLAC

A flac loads anywhere a wav does, and it is read here rather than handed to
the browser: `algo/FlacFile.js` decodes it, `algo/audioFile.js` picks the
reader by the file's magic for the whole-file path, and `audioSource.openFLAC`
walks it a frame at a time for the paged one.  Writing is not offered -- the
app has no encoder for it, and the Type dropdown only lists what the machine
can encode.

Doing it here rather than through WebCodecs is not a preference.  A FLAC frame
carries no length, so FINDING one is already most of decoding it; having done
that much, a frame's byte offset is an exact resume token -- no pre-roll, and
the header's own CRC says an offset out of an old index really is a frame
(compare `demux.js`, where a token is a container's own idea of a restart
point and the samples between it and the wanted audio are thrown away).  It
also means the import pipeline is testable in Node, where there are no codecs,
against the wav each file was encoded from: FLAC is lossless, so "the same
samples" is the check (see `test/flac.js`, `test/cache.js`).


## The project

A project is media, and Save means what it means everywhere else.

`projectURI` is tracked beside `project`, and stored with the autosaved session
so a reload goes on saving where it left off.  Then:

 - **Save** writes to that slot.  No dialog, no name, no overwrite prompt -- it
   is the file you are working on.  With no slot yet it falls through to Save
   As, which is the only time it asks anything.  The menu entry is dead while
   nothing has changed; the guard is in `App.saveProject` and NOT in
   `saveProjectNow`, since Save As on an untouched project still has a copy to
   make and goes through the latter.
 - **Save As…** is the gallery in save mode.
 - **Open** is the gallery in open mode.  It was a file input, which is why
   opening a project used to be the one thing in the app that could not see the
   library it was stored in.
 - Getting a `.skwerl` on or off the disk is Import/Export, like anything else
   -- and the main menu's Import/Export Project does it for the loaded one.
 - **Revert** reopens the project's slot, dropping what changed since the last
   save.  Dead while nothing has changed or there is no slot.


## What moved

| site | was | is |
|---|---|---|
| 8 editor toolbars, EQ / Wavetable panels — Save | `$root.prompt` one-liner | gallery, save mode |
| grid context menu — Save to Library | `SaveMediaDialog` | gallery, save mode |
| Distortion, Wavetable panels — Export .wav | button writing into the library | the Type dropdown |
| WaveEditor — Save | `ExportDialog` | gallery, plus a range control in the footer slot |
| WaveEditor — disk export | `showSaveFilePicker` | gallery Export |
| App — Save (Ctrl-S) | `downloadFile` | writes to the project's slot |
| App — Open (Ctrl-O) | `<input type=file>` | gallery, open mode |
| LibraryTree — Open Library… | `<input type=file>` | gallery, open mode |
| LibraryTree — Save Library… | `downloadFile` | gallery, save mode |
| Workspace Import/Export | disk | unchanged |
| dev-server face and library writes | `MediaLibrary.save` | unchanged |

`SaveMediaDialog.vue` and `ExportDialog.vue` are deleted -- with the range in
the footer slot and the format in the dropdown, the second one had nothing left
to ask.  Two more went with them, both unreachable even before this:
`engine/AudioLoader.js`, which nothing imported, and `LaneView.onSave`/`onLoad`,
the last writer of the `.curve.json` format.

Every holder renders the same line, so the eight editors cannot drift apart:

```pug
MediaGallery(v-if="browsing", :mode="browsing", :place="mediaPlace",
  :name="mediaName", @pick="onPickMedia", @save="onSaveMedia",
  @audition="onAuditionMedia", @close="onCloseBrowser")
```

`browsing` is the MODE while the dialog is up, or null: Open and Save are the
same dialog and only one of them is ever on screen.

Which SAVABLE a Type writes is `savableFor(type, formatID)` -- the wavetable is
the only kind with two, and its second is what those Export buttons used to
write.  The path comes back from the dialog with its extension already on it,
from the same Type the form is chosen by, so nothing downstream re-derives it.

### Asking, twice over

Acting on the dialog's answer can open the dialog again: opening a project with
unsaved work in it asks to save, and a project with no slot yet asks where.  So
`App.openBrowser` resolves with **the answer, not the outcome** -- the first
browser is finished with before the second one starts.  Resolving on the outcome
left the two sharing one pending promise, and the outer one never settled.


## Phases

1. ~~**The seam.**  The store interface, the registry routing every call by
   source, and the direct `UserMedia` importers pulled back through it.  No UI
   change.~~
2. ~~**The dialog.**  Save mode, the destination it emits, the footer slot, the
   Type dropdown.  Places and the memory that goes with them.  The kind strip
   extracted from the left panel.~~
3. ~~**Transcoding.**  Compressed import, export with a format, transcode in
   place.~~
4. ~~**Re-pointing.**  Every site in the table above.~~
5. ~~**The project.**  `projectURI`, Save, Save As, Open.~~
6. ~~**Cleanup.**  The dead code, this document folded back into
   `Media_Library.md` where it overlaps, and the help pages.~~

Phase 1 stood alone.  2 through 4 went together: the dialog and its callers are
one change.

`Media_Library.md` still describes the library itself -- the kinds, the uris,
the store, the tree, the previews, drag and drop.  This describes reaching it.
Where the two met -- the store interface, what the gallery is, how a component
saves -- that one points here.
