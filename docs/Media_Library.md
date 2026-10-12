# Media Library

One browser for every kind of data Skwerl holds: wavetables, samples, curves,
MIDI, projects, component libraries and recordings.  Today each of these has its
own storage and its own (or no) UI.  This unifies them behind one registry, one
tree in the left panel, one gallery dialog, and one drag-and-drop payload.

## Model

Two axes, **kind** and **source**:

```
kind   = wavetable | sample | curve | midi | project | library | recording
source = disk | user | cloud
```

 - `disk` — shipped with Skwerl, read-only.  Files under the media root.
 - `user` — created and managed by the user, in the browser.
 - `cloud` — a third source, later.  See `Cloud_Library.md`.

An item is `{kind, source, path, name, size, mtime}`.  `path` is relative to its
kind's root, so `cymatics/Bass/Growl 01.wav` under `disk/wavetable`.

### URIs

A project references media by URI, never by content:

```
<source>:<kind>/<path>

disk:wavetable/cymatics/Bass/Growl 01.wav
user:curve/Slow Rise
cloud:sample/9f3a1c2e
```

Kind is explicit even though the consuming element usually implies it: a Sampler
takes either a `sample` or a `recording`, and the cloud will address the two
differently.

The rule from `MediaResolve.js` holds throughout: **the project stores the URI,
the samples are a cache.**  A 1.4MB table in an undo entry is stored twice, with
its inverse, and blows the storage quota on the next autosave.

Existing projects store a bare path meaning `disk:wavetable/<path>`; the
resolver keeps that reading so the checked-in `.skwerl` files still load.

## Stores

Every source implements the same interface, and `MediaRegistry` fans out by
source.  **The interface, and the rule that nothing above the registry names a
store, are in [File_Access.md](File_Access.md)** — the sketch that was here was
five methods and the app needs twenty.

```js
registry.list(filter)  // filter: {kind, source, text, dirs}
registry.raw(uri)      // ...and bytes/text/json over it
registry.preview(uri)
registry.put(kind, path, data, meta, source)
```

`MediaLibrary.js` is the disk store, `UserMedia.js` the browser's own, and
`cloud` is the third (see `Cloud_Library.md`).  Which one a plain write goes to
is `registry.defaultSource`, and moving it is the whole of swapping the storage
medium.

## Disk source

`SKWERL_MEDIA` defaults to `<project>/media` instead of the working directory.
Each kind is one subdirectory; nothing outside it is reachable.

```
media/wavetables/   .wav
media/samples/      .wav
media/curves/       .skwerl-curve
media/midi/         .mid
media/projects/     .skwerl
media/libraries/    .skwerl-lib
```

Moving the existing tree is `mv wavetables media/wavetables`.

Every `.skwerl-lib` under `media/libraries` is loaded as a built-in library, so
the shipped default is not a special case any more -- dropping a library file in
adds it, exactly as dropping a `.wav` in adds a wavetable.

### In git

Audio never goes in git.  Small text kinds do, so a default set of curves ships
with the source:

```gitignore
/media/wavetables
/media/samples
```

`scripts/MakeDefaultTables.js` writes `media/wavetables/skwerl/Default.wav`, which
stays generated and ignored.

### Serving

Dev is unchanged in shape: `src/server/MediaServer.js` stays a Vite plugin, walking
the media root live and generating previews on demand into `.cache/media`.

A build has no backend, so `src/server/BuildMedia.js` emits a static tree into
`dist/media`: `index.json` per kind, the files themselves, and pre-generated
previews under the same names the dev server uses.  The disk provider cannot
tell the two apart.

Which files ship is an explicit list, `media/shipped.json` (in git): globs keyed
by the directory they live in — a `npm run build` must not copy the 1.9GB of
third-party wavetables a developer has locally.  A directory with no entry ships
nothing, and an unrecognised key is reported rather than silently ignored.

## User source

One IndexedDB database, `skwerl-media`, holding every user-owned kind.  There is
no migration path: localStorage `libraries` and `project`, and the
`skwerl-recordings` database, are replaced outright.

```
items   {kind, path}  -> {kind, path, name, size, mtime, meta, done}
blobs   [kind, path, seq] -> Blob
```

The chunked `blobs` store is what `RecordingStore` already does and why: a clip
is written as it arrives, so memory stays flat however long the engine runs and
a recording survives the tab dying.  Every other kind writes one chunk.
`done: false` marks a write still in progress; recovery closes out orphans on
load exactly as it does now.

Session state that is not media — settings, panel sizes, the open breadcrumb —
stays in localStorage.

### Folders

A folder is part of a path, so one with anything in it needs nothing to exist.
An empty one is a marker item, `<folder>/.dir`: dotted, so it is hidden like
the autosaved session, and turned back into a folder by `tree()`.  Being an
item is also what carries a folder through a workspace export.

Moving an item is `UserMedia.move`, which re-keys the record, its chunks and
its preview in one transaction — a chunk at a time, since a twelve hour
recording is thousands of them.  The store refuses to move onto an occupied
path; deciding what an overwrite means is `registry.move`'s, which asks the same
question a save does and drops what stood there only once it has an answer.

The uri changes either way, so a project referencing what moved no longer finds
it, and the error panel's Locate… is what puts it back.  Moving and renaming
were projects only from 2026-09-19 to avoid that; since 2026-10-12 any of the
user's own items can be reorganised and the broken reference is accepted
(`canMove` in `mediaRename.js`).

New Folder, Rename…, Rename Folder…, Move… and Delete Folder are on the tree's
context menu, and an item dragged onto one of the user's folders moves there —
the same mover either way (`LibraryTree.moveTo`).  Renaming a folder is
`registry.moveDir`, which re-keys everything under the prefix and asks about
collisions once rather than once per file.  The gallery's `folder` mode makes it
a folder picker (writable libraries only) and is what Move… opens.

### Recordings and `recent`

Automatic recordings are written into `recent`, and that folder is the whole of
what the ten-clip limit and the quota guard can see (`RecordingStore`).  Moving
a clip anywhere else is what keeping it means: nothing in the recorder can
reach it again.  The folder is created with the first take and outlives the
last one.  A song render is written into `renders` instead, which nothing
prunes (2026-10-12).

### The autosaved project

`storeProject()` currently writes synchronously to localStorage on every graph
command.  IndexedDB is async, so it becomes a debounced write to a reserved slot
(`user:project/.session`).  This is the fix for the 5MB quota that forces media
out of the undo history in the first place; the rule stays anyway, because an
undo entry holding samples is wasteful regardless of where it lands.

## UI

### Tree — left panel

`LibraryTree.vue` grows from component libraries to everything: source over kind
over folders over items.  A search box filters the whole tree by name, by kind,
or both:

```
growl              name match
kind:curve         all curves
kind:wavetable bass
```

Matching leaves are shown with their ancestors; non-matching branches collapse
out.  Selecting an item previews it in the box at the bottom.

Folders start closed and only what is open is rendered -- the tree runs to
thousands of files.  A search opens everything, having filtered it first.

A strip of kind icons under the search filters to one kind, and opens that
kind's own rows so one click shows something -- but not its folders, one of
which holds fifteen hundred tables.  An empty kind is left out entirely, unless
it is the one being filtered for: there it is the answer, and it is the branch a
file is dropped on to force its kind.

Component libraries are the one kind listed by what is *loaded* rather than by
its files: a library is a container the tree opens (library over category over
component, as the palette groups them), and only a loaded library has contents
to show.  Built-in libraries come from `media/libraries`, user libraries from
the store, so each still appears under the source it came from.

### Preview box

`MediaPreview.vue` dispatches on kind, reusing what already draws each thing:

| kind | preview |
|---|---|
| wavetable | `WaveTableView` 3D render |
| sample, recording | peak envelope, with transport |
| curve | `Curve` render |
| midi | mini piano roll |
| project | name, author, BPM, component count |
| library | component count |
| component (library entry) | `GridComponent`, as today |

Previews for user assets are generated in the browser and cached in the store,
the way the dev server caches disk previews on disk.

A sample or a recording can be played from here -- the button in the footer or
the waveform itself -- with a playhead over the wave while it runs.  That goes
through `mediaAudio.js`, a plain `AudioContext` rather than the engine: this is
a file being listened to, not part of the patch, and routing it through the
worklet graph would mean building a component to hold it first.  One thing plays
at a time, changing the selection stops it, and the decoded buffer is kept for
the session since a long clip costs seconds to decode.  Gallery tiles have no
transport -- four hundred play buttons is not a transport.

### Gallery — dialog

`MediaGallery.vue` is the same registry and the same tree, rendered as a gallery
of cards instead of rows.  There is one dialog; `WavetableBrowser.vue` and
`WavetableCard.vue` are gone.

It grew from a browser into **the** file dialog — three modes, a place to open
at, a name and a type to save under, and transcoding.  That is
[File_Access.md](File_Access.md), and it is where anything about opening or
saving belongs now.

Both views build their rows in `mediaTree.js`, and both draw a tile with
`MediaPreview`, so they cannot drift apart.  The gallery's tree holds folders
only (`dirsOnly`): it navigates, and the grid is where files are picked, so a
file row there would be a second and worse way to do it.  Tiles decode lazily as they scroll
into view -- a folder of 200 tables must not cost 200 decodes to open -- and a
node shows everything beneath it, capped, so selecting a kind is a useful thing
to do rather than an empty folder.

The existing behaviour is kept: arrow keys walk the gallery, selection
auditions, Enter or double-click commits, Escape is swallowed before it reaches
the app's own handler.

## Drag and drop

The palette sets `dataTransfer.setData('comp', type)`.  Media adds
`setData('media', uri)`.

`getData()` is unreadable during `dragover`, but `dataTransfer.types` is — so
the drag also sets an empty entry named `media/<kind>`.  A target that only
takes wavetables can then accept or reject before the drop, which is what drives
the highlight.

A drop target must cancel `dragenter` as well as `dragover` and name the effect;
see the comment on `Grid.acceptDrag` for what happens otherwise.

### Targets

| kind | onto the grid | onto an element |
|---|---|---|
| wavetable | new Wavetable at the drop point | `Wavetable3D` — sets `data.src` |
| curve | new Curve | `Curve` — replaces `data.points` |
| midi | new PianoRoll | `PianoRoll` — replaces the current bank |
| project | open it (confirm if modified) | — |
| sample, recording | new Sampler | Sampler waveform — loads the buffer |
| component | insert a reference, as today | — |

A kind with no target is not draggable at all: an item that can be picked up and
never put down is worse than one that cannot be picked up.  Libraries are not in
the table because every library file is loaded at startup — there is never one
sitting in the tree waiting to be dropped.

An element that declines a drop lets it through to the grid, where the ordinary
placement rules apply, so dropping a curve on a wavetable is a miss rather than
an error.

A media item has to be read before the component around it can be built.  The
grid reads the dragged items on the first dragover that brings them
(`Grid.carryMedia`, `App.mediaComps`).  It then carries what they build as a
palette drag is carried: previewed under the cursor, several stacked, parting
what is in the way (`DragGridAction`).  Over a component whose face takes one of
the kinds, the preview backs out and that face gets the drop.  This is judged by
the layout before any push.  A drop that beats the reads is placed by
`App.onMediaDrop`, as before (2026-09-27).

The browser's drag image is fixed when the drag starts, so it is hidden.
`mediaDrag.startMediaDrag` puts a box of the items' names under the pointer
instead.  A target drawing its own preview of the drop hides the box for that
dragover (`previewing()`): the grid, and a Lanes panel's ghost clips.  The URIs
are kept (`draggedURIs`), because `getData()` cannot read them until the drop.

Element drops are handled in `UIView.vue`, which already dispatches per element
type and knows the `compID`/`port` an edit needs; the element itself does the
work through an `onMediaDrop(uri)` method, since it owns what its data means.
Which kinds an element takes is declared by the component (`media` on the ui
entry) rather than implied by the element type: a waveform on a Sampler is
loadable, the same waveform on an Oscilloscope is a display.
Turning an item into component data is `mediaDrop.js`, shared by both ends.

Every drop is one undoable command.  A wavetable carries only its URI; a curve
and a MIDI pattern are small enough to store inline, which is how those
components already work.

## Getting things into the library

Two ways in, plus recordings, which arrive on their own.

**From the desktop** — drop files on the tree, or use Import.  The extension
names the kind, with one exception: a wavetable and a sample are both WAVs.  A
Serum-style table declares its frame size in a `clm ` chunk, so that is what
tells them apart when nothing else does.  Dropping onto a branch of Mine says
which kind you meant and wins, and dropping onto a folder imports into it.
Built-in is read-only, so a drop there is a drop on nothing.

Compressed audio comes in as itself — an MP3 is a sample like any other, and
turning one into a WAV is the browser's Transcode (see `File_Access.md`).

**From a component** — a component whose data is a library kind in its own
right offers Save to Library on its context menu: a Curve's shape, a piano
roll's patterns.  The project itself saves the same way, from the main menu.
Both go through the same browser as Open does, in save mode.  `mediaSave.js` is
the mirror of `mediaDrop.js`.

Anything that writes announces it (`registry.onChange`), so the tree refreshes
itself rather than being told by whoever did the writing.  A recording appears
when it is finalized, not on every chunk.

## New work, beyond plumbing

 - ~~**Sampler load.**~~ `MediaResolve` decodes by what the uri says the item
   is: a wavetable becomes a band-limited pyramid, a sample becomes plain
   channel data at the engine's rate (resampled if the file disagrees), and the
   Sampler takes it in `onEdit`.  A loaded sample survives the reset input --
   it is what the component is set to, not something recorded into it.
 - ~~**Curve and MIDI as assets.**~~ A `.skwerl-curve` format (points, as
   stored), and a Save to Library path from both editors.  `MIDIFile.js`
   already reads and writes `.mid`.
 - ~~**Multiple projects.**~~ Save to Library from the main menu, and a project
   in the tree opens when dropped on the grid.

## Phases

0. ~~Media root move, multi-kind media server, `BuildMedia.js`~~
1. ~~Registry, `UserMedia` store, unified tree, preview box~~
2. ~~`MediaGallery`, replacing `WavetableBrowser`~~
3. ~~Drag and drop to grid and to elements~~
4. ~~Saving user assets: curves, MIDI, projects, file import onto the tree~~
5. ~~Sampler load~~
6. ~~One dialog for every open and save — see `File_Access.md`~~
7. Cloud — see `Cloud_Library.md`
