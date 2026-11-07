# Storage

Where Skwerl's data lives, how it is addressed, and how it gets to a server.

The first half is what is built: sources behind one registry.  The second half
is the plan: media as blobs named by their hash, everything else JSON that is
copied rather than referenced, a library that maps paths to them, scratch for
what is being worked on, and a server -- JmpAPI for accounts and documents,
S3-compatible storage for the blobs -- for several users.

What the user sees of all this -- the tree, the gallery, Open and Save, drag and
drop -- is [Media_Library.md](Media_Library.md).  Undo and saved versions are
[Undo_and_Versions.md](Undo_and_Versions.md).


# Part 1 -- what is built

## Kinds, sources, uris

Two axes:

```
kind   = project | library | sample | midi | wavetable | curve | seq | eq
         | recording | ...                      (mediaKinds.js, in shown order)
source = disk | user
```

 - `disk` -- shipped with Skwerl, read-only.  Files under the media root.
 - `user` -- the user's own, in this browser's IndexedDB.

The app names an item by uri:

```
<source>:<kind>/<path>          shipped
asset:<kind>/<id>               the user's own, wherever it is now

disk:wavetable/cymatics/Bass/Growl 01.wav
asset:curve/3f2a9c1e-...
```

`parse()` reads an `asset:` uri back as the item's source, kind and CURRENT
path, through an index the store keeps in memory; `format()` turns a path of
the user's own into its `asset:` uri.  So the hundred-odd places that take a
uri apart or make one never see an id, and every listing hands out asset uris.
An id the library does not have parses as `missing`.  A DOCUMENT holds
neither: what enters it is carried -- audio as `blob:<hash>`, a document
copied into what uses it (see Part 2).

**The project stores the uri, the samples are a cache** (`MediaResolve.js`).  A
1.4MB table in an undo entry is stored twice, with its inverse.

What a path still breaks: a reference saved before ids (`user:<kind>/<path>`)
until it is converted, and anything shipped, which has no id yet.

## The store seam

`MediaRegistry` routes every call by source, and nothing above it names a
store.  A store implements what the app actually does with storage -- chunked
writes for a recording, chunked reads for a paged clip, cached previews,
folders:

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

`disk` (`MediaLibrary.js`) implements `carries`, the reading half and
`writable: false`; the refusal is the registry's (`writeStore()`), so a
read-only store implements no writes rather than a dozen that throw.
`onChange` and `putPreview` are optional, called through `?.`.  `user`
(`UserMedia.js`) implements all of it.

A plain write goes to `registry.defaultSource`, read per call (`registry.store()`)
-- a recording is written over minutes and the store under it is not the
caller's to pin.

**Two doors.**  `put()` is a write the user asked for, so it is the one place
the overwrite question is asked.  `write()` is one nothing asked for -- the
session autosave, a library persisting itself, a project installing its own
media.  Chunked writers go to `registry.store()` directly: there is no Blob to
hand either door.

**Moving is a write too.**  `move()` asks the overwrite question as `put()`
does and returns null when declined; the store refuses an occupied path, so
what stood there is dropped after the answer, never before.  `moveDir()`
re-keys everything under a prefix and asks about collisions once, for the
folder.

**Which kinds a source has** is `store.carries(kind)`, asked through
`registry.carries(source, kind)` and nowhere else.  `KINDS` lives in
`mediaKinds.js` and the path rules (`DIR`, `isDir`, `hidden`) in
`mediaPath.js`, because the registry reads each store as it evaluates and a
store importing them back from the registry would find nothing.

## The disk source

`SKWERL_MEDIA`, default `<project>/media`, one subdirectory per kind; nothing
outside it is reachable.  Every `.skwerl-lib` under `media/libraries` loads as
a built-in library.  Audio never goes in git; small text kinds do.

Dev serves it live through `server/MediaServer.js` (a Vite plugin, previews
generated into `.cache/media`).  A build emits a static tree into `dist/media`
(`server/BuildMedia.js`): `index.json` per kind, the files, pre-generated
previews.  What ships is `media/shipped.json`, globs per directory -- a build
must not copy the 1.9GB of third-party tables a developer has locally.

Dev-server writes -- a shipped library or a class face written back into
`media/` -- are for developing Skwerl and stay outside the seam.

## The user source

One IndexedDB database an account, `skwerl-library-<uid>`, and one signed out,
`skwerl-library-local` (`LibraryStore.js`):

```
library   id          -> {id, kind, path, hash | head, size, mtime, meta, done,
                          writing, holder, dirty, rev, up}  or a tombstone
                          {id, kind, gone, deleted, dirty}
versions  id          -> {id, entry, saved, json, meta, blobs, push, up,
                          share}  or a tombstone {id, entry, saved, deleted}
scratch   id          -> {id, entry, json, blobs, touched, push, up}  or a
                          tombstone {id, deleted}
blobs     hash        -> {hash, data, size, up}
chunks    [data, seq] -> chunk
previews  hash | head -> data
```

An entry's id never changes: an overwrite keeps it, a move is its `path`
field.  It holds a **document** -- text, or anything written to a `.skwerl*`
path, its saves rows of `versions`, the head the latest -- or a **blob**,
bytes named by their chunked SHA-256 (`blobHash.js`), held once however many
hold them.  A blob is kept while an entry holds it or a version or a scratch
lists it in its table (`blobs`, multi-entry).  A preview is keyed by what it
is of -- a blob's hash, a document's head -- so it survives a move and is
never stale.

Written in chunks so a recording is stored as it arrives: memory stays flat and
a take survives the tab dying.  It is chunks under a data id of its own
(`writing`) until it is finished, then hashed -- and dropped for the blob
already there if those bytes are held.  `done: false` is a write in progress;
recovery closes out orphans on load.

**One tombstone rule** (Joseph, 2026-11-07): deleting what the account has
-- `up`, set when it is sent, or a `rev` from a pull -- leaves a tombstone,
`deleted` the time, until the account has heard; what it never had goes
outright.  The same for an entry, a version and a scratch.  An entry's
keeps the path it had as `gone`, a path being unique among the rest.  The
server keeps a tombstone only of an entry, `deleted`, which is how the other
devices hear of it; versions, scratch and shares it deletes.  The blobs'
`unheld` and `uploaded` clocks are not tombstones: they time letting bytes go
(see Garbage collection).

**Versions** are a document's saves before its head, read at the dotted path
`.<name>~<stamp>` beside it as they always were, so History… did not change.
A save keeps what it replaces where the kind has versions and the path is not
hidden, and the store thins them, signed in or out.
A version of what is not a file -- a library entry, which lives in its
library -- is kept on a **holder**, an entry with versions and no head.

A folder is part of a path.  An empty one is a marker item `<folder>/.dir`,
hidden by its dot.  A dotted basename is hidden from every listing, which is
what keeps folder markers out of sight.  Settings and panel sizes stay in
localStorage.

**Recordings.**  Automatic takes go into `recent`, which is the whole of what
the ten-take limit and the quota guard act on (`RecordingStore`,
`AutoRecorder`).  Moving a take anywhere else keeps it.  The guard acts on free
space against the take's own byte rate, not a fraction of the quota: the quota
is shared with the whole library.  Song renders go into `renders`, which
nothing prunes.

**The page cache.**  `idbPages` holds the float32 pages of a clip too long to
decode whole -- rebuildable, so it is a cache and not media, in a database of
its own (`skwerl-pages`, two stores: `caches` and `pages`): gigabytes of
pages must never follow the library onto a network.  It is keyed by the
source's uri, mtime and size; a cache whose source is removed, moved or
rewritten is dropped, and the caches together are held to half the origin's
quota.

**Workspace** Import/Export is a zip of the whole store plus settings, always
to disk: a backup of a store cannot go through one (`Workspace.js`).  It
carries each asset's id, which an import keeps, and each version at its dotted
path, which an import puts back into its file's record.


# Part 2 -- the plan

**Revised 2026-11-06, twice.**  Phases 2 to 4 below were built on mutable
asset records -- a UUID whose head moves, references following it, refs and
manifests for sharing -- and it kept needing patches.  A model of immutable
versions referring to each other replaced it on paper, and was in turn judged
too fragile: a reference graph whose garbage collection deletes data if any
reference is missed.  What is here is the simple one (Joseph, 2026-11-06).
Blobs, uploads, verification, dedup, the quota and the sweep carry over.  The
step plan is phase 5.

## Why

 - **References break on a move.**  An address that is a path cannot survive a
   rename.  Projects, banks, Lanes clips and sample documents all hold them.
 - **A song must not change under its author** (Joseph, 2026-11-06).  Editing a
   sample, or the app changing a shipped component, must not reach a song that
   used it -- unless its author upgrades it.
 - **One browser is not a library.**  Quota is the browser's to give (2GiB on
   one of Joseph's machines), eviction is the browser's to decide, and nothing
   reaches a second device or a second person.
 - **Several users**, signed in, each with their own library, sharing projects
   by link.
 - **Simple, fast and robust** (Joseph, 2026-11-06): only what is big enough to
   matter is shared; the rest is copied.

## The model

**Big bytes are referenced by hash; everything else is copied** (Joseph,
2026-11-06).  **Everything else has a UUID** (Joseph, 2026-11-06): a
document, each of its versions, a library entry, a scratch.  A path is a
field, never a key -- keying anything by it would bring back the orphaning
this plan exists to end.

 - **Blob** -- audio: samples, recordings, a wavetable's `.wav`.  Immutable,
   named by its hash, stored once however many use it.  The hash is the
   version: editing a sample makes a new blob.
 - **Document** -- everything else, and **always JSON** (Joseph, 2026-11-06): a
   project, a curve, a preset, a sample document, a wavetable set, a library
   component.  `.syx`, `.fti`, `.ftm` and the like are import and export only,
   read into Skwerl's own JSON and written back out from it -- never kept as
   they are.  A `.skwerl-wt` item carrying a `.wav` inline (base64) carries a
   `blob:<hash>` instead.  Small, so **copied, never referenced**: a
   project carries copies of what it uses and needs nothing else to open.
   Nothing it holds can be deleted from under it.
 - **Library** -- a user's map from a path to a document, with its saved
   versions, or to a blob.  A path is only where something is kept; nothing
   refers to one, so moving or renaming never breaks anything.
 - **Scratch** -- a project being worked on, with its undo history and
   whatever its editors hold (see Scratch).

**Ownership is only of bytes.**  Documents are copies, each its owner's, so
nobody writes anyone else's.  Who **holds** a blob pays for it (the quota);
bytes nobody holds are swept.

## The blob table

**A document lists the blobs it uses in one place** (Joseph, 2026-11-06), and
the rest of it refers to that list, **keyed by hash** (Joseph, 2026-11-06):

```json
{
  "blobs": {
    "9f2c...": {"kind": "sample", "name": "kick.wav", "meta": {...}},
    "41ad...": {"kind": "wavetable", "name": "Growl 01.wav"}
  },
  "components": {
    "s1": {"type": "Sampler", "data": {"banks": [{"src": "blob:9f2c..."}]}}
  }
}
```

**One table, at the top** (Joseph, 2026-11-06): the copies a document
carries -- a compound, a sample document, a wavetable set -- have none of
their own; theirs is the top one.  Copied out (Save to Library), one gets a
table written for it.

Keyed by hash, two tables merge as a union -- a component copied into a
project brings its entries, and nothing in it is renamed or rewritten.
Replacing a sample is an edit of the components that use it.

 - **What a document costs is its table.**  Its keys are what a save tells
   the server it uses, to check and to count holds; garbage collection scans
   tables and nothing else.
 - **A reference is found by walking, not by a list** (Joseph, 2026-11-07):
   any string that is exactly `blob:<hash>`, anywhere but the table and `_`
   keys, is one -- an undo patch's included.  What
   comes in is carried from a `src` at any depth (see carry.js).
 - **Failure is on the safe side.**  A `blob:<hash>` with no entry cannot
   resolve, and a save refuses it.  An entry nothing uses any more costs
   space, not data: it is dropped at save, and one not dropped keeps a blob
   rather than losing one.
 - **One place to change**: relinking or replacing a sample is one entry, and
   its name and meta are said once.
 - **A copy brings its entries**: a component copied in from a library, a
   project copied by a remix -- the entries come with it, so a project's
   table is always the whole of what it uses.

**One rule keeps reading safe: a document may list only blobs its owner
holds.**  An account holds a blob by uploading it (dedup never shows) or by
copying a document that lists it out of a share it can read -- a remix, an
import.  A save listing anything else is refused.  Reading a blob is then
holding it, or a share listing it.

## Copies and Upgrade

A component a project uses from a library -- and an entry using another
entry -- is a **copy that records where it came from**: `from: {id,
version}`, the entry's id and a hash of what it was, the same shape a carried
document's `from` has -- so moving or renaming the entry does not lose its
upgrades.  A library link, `ref`, is only ever a request for a copy (the
palette, Upgrade, an old file) and never saved; one whose entry is nowhere
becomes an empty compound named `Missing: <lib>/<name>` (Joseph,
2026-11-07).  **Upgrade** replaces the copy with what that entry is now
(Joseph, 2026-11-06):

 - **Upgrade all**: every component and compound of the project.
 - **Upgrade selected**: the ones picked.

Upgrade reaches only the project's own components and compounds -- **not
what those were copied from, nor anything inside what they refer to**.  An
entry deleted since leaves nothing to upgrade to; the copy plays on.  Each is
one undoable edit, saved like any other.

**A document a holder uses is copied INTO the holder** (Joseph, 2026-11-06,
and inline, 2026-11-07): a Wavetable's bank holds the frames, a PM-6's the
preset, a Sampler's the sample document, an NES Instrument's and a
Distortion's theirs as they always did -- each with `from: {id, version}`
where it came from your library (see carry.js).  So
[Wavetable_Refs.md](Wavetable_Refs.md) is reversed: editing the library's
entry no longer reaches the players using it.  Editing the copy -- a
Wavetable's or a PM-6's pencil -- is editing the project: a visit in its
history, undone with it.  Upgrade brings the newer entry; the pencil's Save
writes the copy to your library and remembers it in `from`.  Only
`blob:<hash>` stays a reference.

What a library component used to be -- a live link, a black box holding only
its face -- becomes this copy.  A project grows by the internals it carries:
kilobytes, beside the megabytes of its audio.

## Versions, thinning and Compact

**Saving a document makes a version**; a version is immutable, and a
document's versions are its history.  Old ones are thinned: all of the last
hour, hourly for the day before that, daily for the month before that,
monthly after -- **measured back from the last save, not from now**
(Joseph, 2026-11-06) -- and the newest few and the head always.  A document
nobody touches never thins: back from a month's break, the last session's
saves are all there.  Versions are copies, not referred to, so thinning can
never strand anything; it only frees the blobs their tables alone listed.

**Where it runs: the app** (Joseph, 2026-11-07, reversing "the server
thins"): which versions a document keeps is the app's to say, so the server
has no version policy.  The browser thins at each save (`engine/versions.js`)
and what goes is sent as a deletion; the next pull tells the other browsers.

**Compact** (Joseph, 2026-11-06): a project's undo history and every version
of it but the head and what a share was made from, deleted on request.

## Garbage collection

**Only blobs are collected, and only by reading blob tables** (Joseph,
2026-11-06).  A blob is kept while any table lists it: a version of a
document, a library entry, a scratch, its undo history, a share.  An account
holds what its tables list -- kept up to date at each save, corrected by the
sweep -- and pays for that.  A blob no table lists is let go by the sweep
after its grace (`blobs.unheld`, `api/sweep.js`).

## Scratch

What is being worked on (Joseph, 2026-11-06):

 - **One a project open, in this browser**, kept here and backed up to the
   server, so work is never lost.  Its undo history is part of it, and keeps
   what it refers to: an undo cannot bring back something swept.
 - **No concurrent editing** (Joseph, 2026-11-06): to edit a project in
   another browser, save it first and open the saved version there.  Each
   browser's scratch is its own; two saves of one document from two browsers
   are two versions, the later the head and the other in its history.
 - **Save is explicit**, and makes a version.
 - **In one browser, a project is open in one tab** (Web Locks; Joseph,
   2026-11-06): a second tab opening it is told where it is.  Different
   projects in different tabs each have their own scratch, so neither writes
   over the other -- today's single `.session`, written by every tab, does.
 - Scratch nobody has open is listed under Open > Recover, and dropped after
   30 days untouched.  Signed in, so is the account's this browser has not
   got -- another browser's, or this one's before its site data went --
   by the name it was sent with; picked, it is copied here under an id of
   its own, since the browser it came from may still be writing it.  The
   server keeps its own 30 days for its copies (`api/sweep.js`): a second
   policy, not a second copy of one constant.

## Hashing

SHA-256, in **fixed 8MiB chunks**: each chunk is hashed on its own and the
blob's hash is the hash of the list of chunk hashes.  Not one hash over the
whole file, for three reasons:

 - `crypto.subtle.digest` takes one buffer and cannot be fed incrementally, so
   a whole-file hash of 8GB would need a WASM hasher.  Per chunk it is the
   browser's own native SHA-256, spread over workers.
 - Chunks are what is already written -- a recording lands five seconds at a
   time, a paged clip a page at a time.  Hashing each as it is written means a
   finished take already has its hash; nothing is read back.
 - A chunk is an upload part: resumable uploads, and each part verified on
   arrival (see the server below).

A blob under 8MiB is one chunk, so the rule has no special case.  An empty
blob is one empty chunk.

**Written down once, as test vectors** (`api/hash-vectors.json`): byte
patterns across the chunk edges with their chunk hashes and names.  Each side
implements the rule on its own and checks it against them -- the browser's
`blobHash.js` and the media server's `blobIndex.hashFile` in
`test/blobhash.js`, the server's in `api/test.mjs` -- rather than sharing
code: the server imports nothing of the app's.

**Nothing waits on a long hash.**  A take is hashed a chunk at a time as it
is written, so a finished one already has its name.  The large audio is
also the thing least often rewritten: a sample document is an edit list over a
file that does not change.  What is re-versioned often is small JSON.

Measured (2026-11-05, Chromium, `blobHash.js`): 650MB/s through a Blob, read
included, four pieces in flight.  A twelve hour float32 clip is about 13
seconds, once, when it is finished -- and nothing waits on it.

## One library, offline first

The browser store is **a copy of the same model**, not a second source
(Joseph, 2026-11-05).  Signed out, it is the whole library.  Signed in, it is
a cache of the account's, written first and synced after -- the app never
waits on the network to save.  **One store per account, and one signed out**
(Joseph, 2026-11-06): a browser two people sign in to keeps their libraries
apart, and never pushes one person's work into the other's account.

```
library   id           -> {id, path, kind, doc | hash, meta, gone, rev, dirty}
docs      id           -> {id, kind, head}
versions  id           -> {id, doc, saved, json}       a document's history
scratch   id           -> {id, doc, json, undo, saved}
blobs     hash         -> {hash, size, here, used}
chunks    [hash, seq]  -> bytes
previews  [hash]       -> data
```

`path` is indexed, for the tree, and never a key.

A blob without its bytes `here` is fetched the first time something reads it,
and evicted least recently used when room is short -- never while unsynced.

## The app's own content

What ships is the same two things.  **Its media is blobs**, published into the
store with every release -- an update adds blobs and never removes one, so a
song listing last year's table still reads it.  **Its documents** -- library
components, presets, curves -- are copied into a project when used, like the
user's own, so an update never reaches a project unless it is upgraded.

## The server

**JmpAPI** for accounts and documents, **S3-compatible storage** for blobs,
which never pass through JmpAPI (Joseph, 2026-11-05): **Cloudflare R2** in
production, MinIO in dev (Joseph, 2026-11-06), one S3 object a blob.
Native, no containers; `api/` in this repo, deployed onto a stock JmpAPI (see
api/README.md).

**Documents live in the database** -- small JSON, which the server can read --
and blobs in S3.

```
blobs         (hash PK, size, s3key, created, unheld)
library       (id PK, uid, path, kind, hash, meta, deleted, rev)
versions      (id PK, entry, saved, json)      -- a document's history
scratch       (id PK, uid, entry, json, touched)   -- a backup, undo in json
shares        (code PK, uid, name, json, created)  -- a copy
uploads       (id PK, uid, hash, size, pieces, s3key, created)
uploaded      (uid, hash, created)             -- held until listed
version_blobs (version, uid, hash)             -- what its save listed
scratch_blobs (scratch, uid, hash)
share_blobs   (share, uid, hash)
holds         view: the union of the five above
```

Every key a UUID or a hash; `path` a column.  **A library entry is a
document or a blob** (Joseph, 2026-11-06): a document's versions hang off
it, a blob's `hash` is on it -- a document is a copy, so it has one entry and
needs no table of its own.

**Holds are rows written with what lists them** (Joseph, 2026-11-06): a
version, a scratch or a share is written in one transaction with a row per
hash its write lists, `blobs`, and deleted with it by its foreign key.  An
upload is held for the grace, until something lists it.  So the quota is
exact at once, and nothing has to remember to let go -- deleting the source
is all.  **The server reads no document** (Joseph, 2026-11-07): the app says
which blobs each write uses -- its table's hashes -- and which version is
current; `json` is kept and handed back, never opened.

```
GET    /api/library?since=<rev>         {rev, entries, versions}: changed
                                        entries, and each changed document's
                                        version ids -- one missing was dropped
PUT    /api/library/{id}                {path, kind, hash?, meta, deleted}
POST   /api/library/{id}/versions       {version, saved, json, blobs, share?}
GET    /api/versions/{id}               {json}, read when wanted
POST   /api/blobs                       {hash, size, pieces} -> part URLs,
                                        or {held} if held
POST   /api/uploads/{id}/done           verify, hold the blob
GET    /api/blobs/{hash}                -> {url}, if held
PUT    /api/scratch/{id}                {entry?, json, blobs, share?} backup
GET    /api/scratch                     the account's, for Recover
GET    /api/scratch/{id}                {json}
DELETE /api/scratch/{id}
POST   /api/shares                      {name, json, blobs} -> {code}
GET    /api/shares                      the account's
GET    /api/shares/{code}               anyone: the copy
GET    /api/shares/{code}/blobs/{hash}  anyone: -> {url}, if it lists it
DELETE /api/shares/{code}
GET    /api/usage                       {quota, used}
```

A save or a scratch naming a `share` may list what that share lists: what it
was not holding it now holds, room permitting -- a remix, or a share opened
and worked on.

### Uploads, verified without touching the bytes

A blob arrives as a hash and a list of chunk hashes.  The server presigns one
**S3 multipart part per chunk, with that chunk's SHA-256 signed in as its
`x-amz-content-sha256`**, so the storage rejects a part whose bytes do not
match (R2 and MinIO, tested 2026-11-06; `S3_PAYLOAD` in `api/sign.js`).
When the parts are in, `done` checks each is there at its size and the list
hashes to the claimed hash, and the blob is real.  A client cannot claim a
blob it does not have.

### Deduplication: global, never visible

One copy per hash across all accounts (Joseph, 2026-11-05).  But a client is
never told the server already has a hash: **an account adding a blob it does
not hold yet always uploads it**.  Every upload goes to a key of its own
(`u/<upload>`), never one named by the hash -- a URL saying whether the hash
was new would say the same thing -- and is verified; the first verified
upload of a hash is that blob (its key in `blobs`), and a later one is
dropped as a duplicate.  Telling the
client "already have it" would let anyone test whether a given file exists in
anyone's library.  An account re-adding a blob it already holds -- a version it
reverted to, the same sample in two folders -- uploads nothing; that leaks only
the account's own data to itself.

**Quota** counts the distinct blob bytes an account holds (`holds`), so its own
deduplication is free space it can see, and another account's is not.  Over
quota blocks writes, never reads.

### Sync

**What is refused.**  Not ownership: everything pushed is the account's own
copy, under UUIDs its own store minted -- an import and a remix are copies
with new ids, and one store per account never pushes another's.  Blobs go up
before the documents listing them, skipped where a blob's `up` says the
account holds it.  That is only what this browser last heard: a hold goes
with what held it, so a write refused as "not held" sends its blobs again
and is tried once more (2026-11-07).  What is left is **over quota** (Joseph, 2026-11-06): what
fits goes up; a blob that does not, and every version listing it, stays in this
browser unsynced and never evicted, and the user is told.  A push never stops
at one refusal.

Blobs and versions are immutable and never conflict.  A library entry is
what can: the last write wins, field by field.  A document's head is its
latest version saved, which the browser works out -- the other stays in its
history; a holder says it has none in its `meta`.  A deletion syncs as
a tombstone.  Scratch is a browser's own backup and is never merged.

## Sharing

**Private by default; shared by link** (Joseph, 2026-11-05).

**A share is a copy of the project** (Joseph, 2026-11-06): its JSON as it is
when shared, with its blob table, kept apart from the project and deletable.
The blobs it lists are readable by anyone with the link, and held by its
owner while it exists.

```
skwerl.app/p/<base62>
```

**Opening a share** loads the copy into scratch, signed in or not: play it,
turn its knobs, edit it.  **A remix** saves it into the remixer's library: a
copy of their own, which lists the same blobs -- the remixer now holds them,
so a remix needs room for them and both pay.  Deleting the share, the
project, or any of the sharer's samples leaves the remix whole.  `from` on
the copy records where it came from, which is the remix graph.

**Export and import** are the same copy through a file: the project's JSON and
its blobs.  Importing uploads the blobs -- their names are their hashes, so
nothing can collide -- and saves the JSON into the library.

Unlisted (anyone with the link) for now; public, listed shares come later.

### Later

Likes and comments hang off a share.  Comments are flat with one level of
reply.  The remix graph comes out of `from` with no extra bookkeeping.

### Abuse

Uploads are user-supplied binaries served back to other users.  Blobs are
served from a separate origin, `Content-Disposition: attachment`, strict CSP,
never from the app's origin.  Rate limits on upload, publish and comment;
report and takedown by share code.

## What stays on the device

 - Settings, panel sizes, remembered places -- localStorage.
 - **Scratch**, kept here as well as on the server, so work goes on offline.
 - The page cache, keyed by blob hash, held to its budget.
 - Recordings until they are kept: a take in `recent` stays here; one saved
   by name is a blob like any sample, and syncs (Joseph, 2026-11-06).

## Migration

**One pass, then the old code goes** (Joseph, 2026-11-06).  **The server's
data is not kept** -- nobody uses it -- so its tables and endpoints are
replaced outright, and the pass reads only Joseph's browser store, which
phase 2 converted to asset records (`skwerl-library`):

1. Every media item becomes a library entry for its blob; every JSON item a
   document, its versions its history.
2. Every reference to media -- `asset:`, `user:`, `disk:`, bare wavetable
   paths -- in a project or document becomes a `blob:<hash>` with an entry in
   that document's table.
3. Linked library components become copies, `from` their entry.
4. The app's own media is published as blobs.

## Phases

1. ~~**Hashing**, measured~~ -- done as part of 2.1 (`blobHash.js`).
2. **Identity, locally.**  No server.  Moves stop breaking references here.
   In steps, each tested before the next:
   1. ~~**The store**~~ (2026-11-05): `skwerl-library` behind the `(kind,
      path)` interface, chunked SHA-256, one copy per hash, a move a field
      write.  The page cache in a database of its own.  `test/assets.js` on
      `fake-indexeddb`.
   2. ~~**Migration**~~ (2026-11-05) from `skwerl-media`, then deleted;
      workspaces carry ids.  `test/migrate.js`.
   3. ~~**Identity in uris**~~ (2026-11-05): the in-memory index,
      `parse()`/`format()` translating, listings handing out asset uris;
      versions folded into their file's record, holders for library entries,
      the `held` index.  `test/versions.js` on the real store.
   4. ~~**References**~~ (2026-11-05): the named fields in `mediaRefs.js`
      (`fixRefs` in `upgradeConfig` on load, App's `serializeJSON` turns any
      `src` by path into its id on save, the two document readers convert
      theirs); a project export carries the assets it and its documents
      refer to (`mediaCarry.js`, `assets/` + `assets.json` in the
      container), installed by id on open, beside anything at the same path;
      tombstones on delete, read back as "kick.wav was deleted".
      `test/refs.js`.  (The libraries of linked compounds came with 4.1.)
   5. ~~**The shipped manifest**~~ (2026-11-05): `server/assetIds.js`
      gives every file under the media root an id -- what ships in
      `media/assets.json` (git), the rest in `.cache/media/assets.json`
      (this machine) -- found again after a rename by a short content hash,
      or by its name where it was edited since.  Served at `/media/ids`,
      emitted into a build (shipped only); `MediaLibrary.open` reads it, and
      `parse()`/`format()`/`idRef` cover `disk:` and old bare wavetable
      paths.  The first run hashes the whole tree once.
      `test/assetids.js`.
   6. ~~**The rest**~~ (2026-11-05):
      - **Library entry ids**: an entry's `id` in the library file, kept by
        a publish over its slot; refs are `{lib, name, id}`, found by id,
        their names brought up to date in `expandRefs`.  A shipped library is
        written back in dev with its ids (and the upgrades load applies).
        `test/libids.js`.
      - **Library export carries assets**: a `.skwerl-lib` referring to the
        user's own media exports as the container (`library.json` +
        `assets/`), read by the one `unpackLibrary`.
      - **Page cache by hash**: `blob-<hash>` for the user's own.
      - **Takes saved or lost**, not parts (above).  `test/refs.js`.
3. **Accounts and sync.**  In steps, each tested before the next:
   1. **The server, native** (2026-11-06, waiting on the database and the
      OAuth apps): `api/` -- `skwerl.yaml` (JmpAPI on 127.0.0.1:7000),
      `auth.yaml` (session, `/api/login/<provider>`, `/api/logout`),
      `db.sh` (JmpAPI's account tables into the `skwerl` database,
      rewritten off the `jmpapi` name), `minio.sh`, `run.sh`, the secrets
      in gitignored `local.yaml` and `minio.env`; JmpAPI unpacked from its
      `.deb` into `~/.local/opt/jmpapi`, MinIO from `go install`.  Vite
      passes `/api` through.  `engine/account.js` and Sign In… / Sign Out
      on the main menu, shown only when a provider is configured.  Nothing
      syncs yet.
   2. ~~**Uploads**~~ (2026-11-06): `api/sign.js` (SigV4 by hand, no
      dependencies: begin, finish, get, drop, setup), `api/library.yaml`
      and `api/library.sql` (blobs, holds, assets, versions, uploads, revs,
      the `quota` config row).  A piece a part, each signed with its
      SHA-256 so S3 refuses other bytes; `finish` checks S3's per-part
      checksums, sizes and the list hash, completes, and drops a duplicate.
      Vite passes `/s3` to MinIO and URLs are signed for the browser's host.
      `node api/test.mjs`, with the services up: small and 8MiB-plus
      blobs, held bytes added without an upload, a second account
      deduplicated unseen, lying bytes and a lying name refused, another
      account's asset refused, quota.  Three JmpAPI 1.2.0 behaviours
      worked around (api/README.md).
   3. ~~**Push**~~ (2026-11-06): store v3 -- `dirty`, a count every write
      raises (indexed), `up` the stamps of saves already sent, `local` for
      what stays here; the upgrade marks everything dirty.  `engine/sync.js`
      sends each dirty record's versions and then its head (stamped with its
      mtime), bytes hashed again as they are read, and cleans it only if it
      is still at the count it read.  Not sent: unfinished writes, deletions
      (step 5), dotted items, takes in `recent` (the open question below,
      answered "not until kept" for now), and what was kept local.  `Sync`
      runs at sign-in, 5s after a change and every minute; `App.adopt`
      asks once per account whether to move this browser's library in or
      keep it here.  `test/sync.js` against a stand-in server; a real push
      in `node api/test.mjs`; the question and the push checked in Chromium
      with a throwaway account.  `rev` and `here` come with pull.
   4. ~~**Pull**~~ (2026-11-06): `GET /api/assets?since=<rev>` (rev,
      assets, every save); `AssetStore.merge` folds an asset in -- all the
      saves either side has, the latest the head and the rest versions,
      the account's marked sent; a path taken by another item here lands
      beside it as "name 2"; a local deletion or an unfinished write is
      left alone.  A save pulled without bytes is a blob with `data: null`;
      `load()` fetches it through the store's `remote` (set by `Sync`
      while signed in), checks it against its name and keeps it, once
      however many ask.  `Sync.run` pulls then pushes; the rev is kept per
      account in localStorage.  Holders are not pushed: a library entry's
      versions have no file elsewhere.  `test/sync.js` (two devices on a
      stand-in server: names first then bytes, refusing lying bytes, last
      write wins both ways, a path collision) and a second device in
      `node api/test.mjs`.
   5. ~~**Moves, renames, deletes**~~ (2026-11-06): `PUT /api/assets/{id}`
      `{path, deleted}` (`AssetSet`): a deletion drops the asset's saves and
      the account's hold on bytes nothing else of its uses; a save brings a
      deleted asset back.  Push sends each dirty record's path, or its
      tombstone, after its saves; a folder's marker leaves a tombstone too.
      Pulled, a deletion deletes here (`remove(.., pulled)`, not sent back)
      unless this device has saves the account has not seen; a tombstone
      already sent comes back when another device saves the asset.
      **Eviction**: a blob's last read is kept (hourly at most); past 70%
      of the origin's quota a sync lets bytes go, least recently read
      first, down to 50% -- only those whose every holder is sent and
      clean, never the session or what only this device has.  Names and
      previews stay; a read fetches again.  `test/sync.js`, and a move and a
      deletion across two devices in `node api/test.mjs`.

   Phase 3 is built.  (Bytes no account holds, and uploads never
   finished: the sweep, 4.5.1.)
4. **Sharing.**  In steps, each tested before the next:
   1. ~~**The walk**~~ (2026-11-06): `mediaRefs.linksOf` lists a graph's
      linked entries; `assetsOf` carries the user's own libraries they are
      in, whole, and what those refer to -- so a gallery Export of a stored
      project, whose linked components are references alone, carries them
      too.  Installed, a library is loaded (`Libraries.load`, which
      `restore` is now a loop of), under a name of its own where this
      library has one by that name, written back.  `test/refs.js`.
   2. ~~**Server: shares**~~ (2026-11-06): `shares` (an 8-letter base62
      code from `RANDOM_BYTES`, one per project), `snapshots` (each
      publish: the project's hash and the manifest, `[{id, kind, path,
      hash}]`) and `pins` (every hash any snapshot needs).
      `POST /api/shares {asset, hash, manifest}` refuses another account's
      project or a hash the account does not hold ("Not all of it is
      synced"); the same project keeps its code.  `GET /api/shares/{code}`
      and its `blobs/{hash}` need no sign-in, and read only what the share
      pins.  A pin keeps the publisher's hold -- and so its quota -- while
      the asset is deleted (`HoldsTidy`, shared with `AssetSet`); `DELETE`
      unpublishes and lets go.  `node api/test.mjs`.
   3. ~~**Publish**~~ (2026-11-06): `engine/share.js` -- `manifestOf` a
      stored project from the walk (`assetsOf(project, false)`: which, not
      their bytes -- only what can refer on is read), each at its record's
      hash; `publish` refuses, by name, what is not saved, not synced yet,
      or kept on this device only (a take in `recent`, what was kept local).
      **Publish...** on one of the user's own projects in the gallery while
      signed in (`App.shareProject`): the open project saved first, a sync
      waited for (`Sync.run` now answers when done), the link to copy; on
      one shared already, Copy Link / Publish Again / Unpublish.  The walk
      no longer takes the app's own media along -- it has ids too since 2.5,
      and an export carried it and installed it as the user's, shadowing
      the shipped file.  `test/share.js`; publish and unpublish checked in
      Chromium with a throwaway account.
   4. ~~**Viewing**~~ (2026-11-06): `engine/ShareSource.js`, a third
      source beside `disk` and `user` -- read-only, listing nothing, reached
      only by ids: `parse()` asks it after the other two.  Its `get()` names
      the save (`hash`, and the `size` and `meta` the manifest now carries),
      so a sample's pages are cached as `blob-<hash>`, as the user's own;
      bytes are fetched once a session through the share and checked
      against their name.  `share.openShare` loads the manifest, the
      libraries in it (`Libraries.share`: read-only, not listed, not in the
      palette, found by id ahead of a copy here, gone on `closeShare`) and
      the project.  `/p/<code>` opens it at startup instead of the session;
      it is never autosaved; anything else loaded leaves it and its address
      (`loadProject(project, share)`).  The menu bar says who shared it.
      Sign-in now always returns to the app's root, the address it left
      from kept across the trip and put back before the page decides what
      to open.  Save waits for Remix.  `test/share.js` (a stand-in server
      and S3); opened signed out in Chromium.  **A host other than Vite**
      has to serve the app for `/p/*`.
   5. **Remix** -- redesigned 2026-11-06, see Sharing.  In steps:
      1. ~~**The sweep**~~ (2026-11-06): holds are the exact count, a row an
         account a hash, kept by `HoldsTidy` as things change; the bytes
         they free go later, by `api/sweep.js` on a timer, never by the
         request that freed them -- S3 is outside the transaction, and an
         upload of the same bytes may be finishing.  `blobs.unheld` is the
         clock (started when nothing holds a blob, stopped when something
         does again); past the grace (a day) the row is deleted by a
         statement that looks again, then the object.  Uploads older than
         the grace are aborted.  Whether an upload's bytes were here
         already is now decided by `UploadDone` in a transaction, and its
         copy dropped after (`finish` no longer does it on a `known` read
         when the upload began).  `api/tools.mjs` shared by the sweep and
         the test.  `node api/test.mjs`.
      2. ~~**Refs and remix, server**~~ (2026-11-06): `refs (uid, project,
         asset, kind, path, hash)`.  `POST /api/shares/{code}/remix {path}`
         (`ShareRemix`, one transaction) makes the project too: a new id, its
         first version the snapshot's own hash with `{from: code}` in its
         meta -- nothing uploaded, and no ref without its project.  Room for
         every byte the account does not hold already is checked first
         (`QuotaCheck`, shared with `VersionBegin`).  A project deleted takes
         its refs (`AssetSet`); `HoldsTidy` keeps what an account `Uses()` --
         a save, a share's pin, a ref.  `GET /api/refs` (what the account's
         remixes read), `GET /api/usage` (`{quota, used, projects: [{project,
         path, size, frees}]}`, `frees` being what nothing else of the
         account's uses).  `node api/test.mjs`: over quota makes nothing; the
         fork, its ref, both paying; the owner deleting the asset, the
         project and the share leaves it readable; the remix deleted frees
         it.
      3. ~~**Remix, client**~~ (2026-11-06): Save or Save As on a link is
         **Remix** (`App.remixShare`, Save live on a link even unchanged):
         signed in only; a name; `POST remix`; a sync, which pulls the new
         project; the link left for it, and anything changed while looking
         is its first save.  `ShareSource` now holds whatever the open
         project uses of someone else's -- a link's manifest, read through
         the link, or the project's own refs (`openRefs`, on every
         `loadProject`), read through `/api/blobs` as anything the account
         holds; two owners' files of one name are told apart (`kick 2.wav`).
         The account's refs (`loadRefs`, after every sync through `Sync`'s
         new `onSynced`) are kept in localStorage with any library among
         them read ahead, so a remix opens -- linked compounds and all --
         without waiting on the server, across a reload; forgotten at sign
         out.  `test/share.js`; publish, view, remix and reload checked in
         Chromium with two throwaway accounts.  **Not yet:** a ref has no
         `meta` (the manifest's is not kept); a component copied out of a
         remix into another project reads nothing of someone else's -- the
         refs are the remix's.
      4. ~~**Copy on write**~~ (2026-11-06): already so, by construction --
         checked, not built.  What is someone else's is in a read-only
         source that lists nothing, so the media browser has no folder of
         it to save into: every save of an edit lands in the user's own,
         and the editors that hold a file by reference (WaveDocEditor,
         Pm6Editor) point their component at the new one, as they do for a
         shipped file.  A Sampler's edits are the component's and never
         write its file.  A linked entry of someone else's library is
         changed by Import, which says so (`Libraries.shared`); a write to
         the source says whose it is (`readOnly`).  `test/share.js`.
      5. ~~**Storage view**~~ (2026-11-06): **Storage…** in the avatar menu,
         `StorageDialog` on `GET /api/usage`: used against the quota, and
         each remix with what it uses and what deleting it frees; its bin
         deletes the project (after asking) and syncs, which drops its refs.
         `sizeText` says GB.  Checked in Chromium with two throwaway
         accounts.

   **Found doing it:** one record the server refuses stops the whole push,
   so nothing after it is sent (a tombstone of another account's asset did
   it in the check).  Open below.
5. **Blobs and copies** -- the model above, replacing the asset records of
   phases 2 to 4.  In steps, each tested before the next:
   1. ~~**Server**~~ -- **done 2026-11-06**: the old tables dropped, not
      migrated; `library` (document or blob), `versions`, `scratch`,
      `shares`, holds as rows written from each blob table
      (`version_blobs`, `scratch_blobs`, `share_blobs`, `uploaded`) under
      the `holds` view; `sign.js` signs `x-amz-content-sha256` (`S3_PAYLOAD`
      per store); the sweep thins with `engine/versions.js` (now measured
      from the last save, the newest `keep` always) and drops scratch after
      30 days.  `node api/test.mjs`, 73 checks.  A save or scratch naming a
      share holds what it takes from it, so a share opened and backed up
      pays as a remix does.
   2. ~~**The blob table**~~ -- **done 2026-11-06** as a pure module,
      `engine/blobTable.js`, wired in with the store (5.3): `holders` (moved
      from mediaRefs) and `slots` list where a `src` is kept -- a graph's
      components, compounds, copies carried on `doc`, a set's items, a lanes
      file's clips; `writeTable(doc, info)` keeps what is still used, asks
      `info(hash)` for what is new and refuses a reference with no entry;
      `readTable` refuses the same at load; `carryOut(doc, put)` makes a
      set's inline `audio`/`wav` blobs.  `test/blobtable.js`.  `.dmc` is a
      blob; `.mid` is import only, read into notes (Joseph, 2026-11-06).  A
      NES preset's DPCM bytes stay inline: 4KB at most.
   3. ~~**The store**~~ -- **done 2026-11-06**: `engine/LibraryStore.js`
      replaces AssetStore behind the same seam; `skwerl-library-<uid>` or
      `-local`, the account last known remembered (`account.lastAccount`)
      so it opens before the server answers, and a page reload when the
      server says another (a 401 is signed out; no answer changes nothing).
      An entry is a document (text, or a `.skwerl*` path; its saves rows in
      `versions`, the head the latest) or a blob; the store decides history
      (`KINDS.versions`, not hidden) and thins, so `registry.keep` went.  A
      blob is kept while an entry holds it or a version or scratch lists it.
      `migrateLibrary.js` copies the phase-2 `skwerl-library` in once, ids
      kept, documents' saves with them (a blob's dropped), and leaves it.
      AssetStore, the old sync, share.js, ShareSource and migrateMedia
      deleted; the Storage dialog shows used of quota only.
      `test/library.js`, `test/migratelib.js`.
   4. ~~**Copies**~~ -- **done 2026-11-06**.  `expandRefs` makes a COPY:
      `from: {lib, name, id, hash}` (the hash of the entry as it was), no
      `ref`, the documents the entry carries re-id'd into the project
      (`blobTable.reid`).  A placed ref is copied in `App.onGridCommand`
      before it is recorded, so a redo puts back that copy.  Upgrade (the
      component menu, what is selected) and Upgrade All (the main menu, the
      graph showing) are `Libraries.upgradeCommands`, one undoable step;
      saving an entry edit upgrades its copies in the project it was made
      from, as a step.  Save to Library gives the library its own copies.
      A `src` naming a document holds a carried copy: **a `docs` table at
      the top beside `blobs`** and `doc:<kind>/<id>` references (my call,
      over the copy inline on the holder: readers go on reading by uri, two
      holders can share one copy, the pencil edits it in place).  The
      registry has two in-memory sources for them (`Carried.js`): `blob` --
      bytes from this browser, else what ships (`/media/blobs`, the hash
      index, `server/blobIndex.js`), else the account -- and `doc`,
      writable, an edit there the project's change.  Every place a
      reference enters a component goes through `carry.js` (a drop, a bank
      opened, a sample loaded, a take kept, a relink).
   5. ~~**Scratch**~~ -- **done 2026-11-06**: `.session` became scratch rows
      in the store (`putScratch`), one a tab (`engine/scratch.js`:
      sessionStorage + a Web Lock); a reload comes back to it, a new tab or
      browser to the newest no tab holds; opening a project another tab has
      open is refused.  A scratch's JSON carries a `blobs` table of all of
      it, undo included (the one place a `blob:` is found by scanning: undo
      is commands).  Open > Recover lists what no tab holds; Compact wipes
      undo and every version but the head.  Scratch untouched 30 days and
      blobs nothing keeps go at startup (`LibraryStore.sweep`).
   6. ~~**Sync**~~ -- **done 2026-11-06**: `engine/sync.js` on
      `engine/server.js`.  Push: dirty entries (each blob uploaded first),
      unsent versions, scratch (a dropped one a tombstone until the server
      hears); a refusal does not stop the rest and the user is told.  Pull
      since a rev kept per store; `LibraryStore.merge` -- last write wins, a
      change here not yet sent stays; a version the server no longer lists
      is gone (thinned there), unless never sent.  Signed in, the browser
      does not thin.  Takes in `recent/` stay here.  Bytes pulled as names,
      fetched when read.  `api/test.mjs` "synced".
   7. ~~**The app's own media**~~ -- **done 2026-11-06, in the client**:
      shipped audio is read by hash through `/media/blobs`
      (`server/blobIndex.js`, every audio file under the media root hashed
      once, cached by path, size and time; a build emits it for what ships).
      What an account lists it uploads like its own, so shipped tables on
      the server are uploads, not a release step.  `media/assets.json` stays
      until the last pass below: the conversion reads old shipped ids by it.
   8. ~~**Sharing**~~ -- **done 2026-11-06**: `engine/share.js`.  Publish
      (the gallery's Publish…) syncs first, then posts the project as last
      saved; the Storage dialog lists the account's shares, Copy Link and
      Unpublish.  `/p/<code>` opens the copy as unsaved work, its blobs read
      through the link (`LibraryStore.sharing`, 2026-11-07: one fetch for
      the account and the link, `LibraryStore.fetch`); saving it is a remix --
      versions and scratch made while it is open carry its code, so the
      server lets the remixer hold what it lists.  Export is the JSON and
      `blobs/<hash>` (`projectFile.js`, `mediaCarry.js`); import keeps each
      by its hash, checked.  An old export (`assets/`) still opens, carried
      as it loads.  The registry writes a document's tables as it stores
      it, copies re-id'd where it is not already a container, and learns
      them as it reads one.
   9. ~~**Migration**~~ -- **done 2026-11-06 but for the deleting**:
      `migrateRefs.js`, two passes at startup, once a library: documents
      other than projects (and in dev the app's own libraries, written
      back), then, libraries loaded, projects -- every save of each, old
      sessions included -- through `carry.js`; links expand into copies.
      Tried on a migrated phase-2 store (`test/migratelib.js`, and in the
      browser on mine).
      **2026-11-07**: his browser ran it and synced (184 entries, 233
      versions, 71 blobs on the server).  Left: two library entries'
      versions -- a lone component config, which `slots` did not walk --
      and undo histories in projects saved before undo left files.  Pass 2
      (`PASS` in migrateRefs.js): `slots` walks a lone config, a project's
      dead `history` goes, `carry` leaves a reference it cannot read rather
      than failing the document, and a document unchanged keeps its text.
      A rewritten version the server has becomes a new version and the old
      one is buried; a version dropped when it was sent (Compact, History,
      a rewrite) leaves a tombstone until `DELETE /api/versions/{id}` --
      before this, Compact signed in came back on the next pull.
      **Pass 3, same day**: the server gives every document a head, so a
      pulled holder of an entry's versions came back a library file, and
      Libraries.restore wrote empty libraries named `undefined…` over them
      (and crashed on the one named `undefined`).  Now a holder says so in
      its meta (sync.js, LibraryStore.merge), Libraries.load refuses what is
      not a library, only JSON text is a document, and the pass makes those
      holders again (`unhead`, the bogus head buried) and a non-JSON
      "document" bytes.  `api/sweep.js --only <pattern>`: the test's sweeps
      had thinned Joseph's account (233 -> 212 versions, by the schedule).
      **Pass 4**: pass 3 had run in his tab before the non-JSON repair was
      in it (Vite reloads his open tab as files change), so it got a pass of
      its own; a pass is marked done only once both halves ran in one load.
      The old `.session` was kept as bytes: adopted, it is read as text,
      carried, and its blobs listed.
      **One link shape, 2026-11-07** (docs/Data_Structures.html, item 1):
      a copy's `from` is `{id, version}` (was `{lib, name, id, hash}`, read
      so by expandRefs); `ref` is never saved -- library entries hold copies
      too, settled once all libraries are loaded (Libraries.settle; shipped
      drums 408KB -> 1.56MB), a dangling one becomes `Missing: lib/name`.
      Gone with the linked black box: refConfig in saves, `_missing`,
      importCommands, sameRef, faceOnly, MediaResolve.harvestMedia, the
      linked branches in App/CompoundMap/GridComponent.  A bare path no
      longer parses as a disk wavetable.  Fixed on the way: a palette drop
      stayed a black-box `ref` until reload (expandRefs skipped a ref with
      `data`).
      **The server reads no document, 2026-11-07** (item 2): each write
      sends `blobs`, the hashes it uses (`BlobsListed` takes the list, not
      `$.blobs`); `library.head` dropped -- the browser takes the latest save,
      a holder says so in its meta; thinning is the app's, signed in too
      (`sweep.js` no longer imports `src/`, `--check` and the `keep` row
      gone).  A replaced head of a kind without history is buried, not
      deleted, so the server lets it go too.  The scratch's blob table is
      learned again on reopen, for what only its undo uses.
      **Old readers dropped, 2026-11-07** (next step 4), after checking his
      217 versions, his scratch and the 5846 shipped files: a Wavetable bank's
      base64 `table` (and `WaveTable`'s base64 helpers), `inner`
      (`applyInner`), `config.data.history` (`dropHistory`); and once he
      resaved the two projects whose head still had one, `carry.inlineDocs`
      with the `docs` key of the blob walk and PM-6's `preset` index -- their
      older versions open with those banks missing, accepted.  The startup
      `deleteDatabase` of `skwerl-library` and `skwerl-cache`, and the
      store's version 2 and 3 upgrades of what was there, gone too.
      **What a save keeps, 2026-11-08** (next step 7): a class component
      only its own -- type, name, layout, data, flags, and each input's
      owned keys (values at their default too) -- since the rest is laid on
      from its class as it loads and was never read back (`saved.js`; undo's
      `kept` the same rule).  `withClass` lays the class back under a stored
      compound with no worker between: a library's entries, a version, a
      copy placed.  No upgrade; files shrink as saved (his 71 projects
      10.5MB to 7.4MB).  But an entry's hash is of what a save keeps, so
      every copy stamped before was out of date with its entry:
      `Libraries.restamp`, as a project loads, gives one current under the
      old rule the new hash -- upgrade code, until his projects are saved.
      **The contract finished, 2026-11-08** (next step 6): the hash rule as
      vectors (`api/hash-vectors.json`) checked by each side's own code
      (`test/blobhash.js`, `api/test.mjs`); one `isDocPath` (mediaPath.js)
      for the store, carry and the media server, which takes `PIECE` from
      `blobHash.js`.  `api/test.mjs` imports nothing of `src/`: its
      "synced" part is `test/sync-server.mjs`, helpers in
      `api/testlib.mjs`.  Server scratch is read: a `name` column (sent
      by sync, opaque), and Recover lists the account's this browser has
      not got and copies one in under a new id.
      **One page cache, 2026-11-07** (atlas item 7): `idbPages` owns its
      database (`skwerl-pages`: `caches` by key, `pages` by key and number);
      `ChunkStore.js` and `skwerl-cache` gone (App deletes it at startup --
      that line goes after his next load; long clips page again).  Not in
      LibraryStore: that is one an account and syncs, and the workers know
      no account.  MediaResolve: a load in flight is `PENDING` in the worker's
      own `held`, so one for the engine no longer stops the offline render's
      (`inflight` was shared); `forgetComp` (dead) gone; a sentinel no longer
      throws in `forgetUri`.
      **Copies inline, 2026-11-07** (atlas item 6): a document a holder uses
      is copied INTO it with `from` -- a Wavetable bank is `{name, frames}`
      or `{name, src: blob:}`, a PM-6 bank IS its preset -- so the `docs`
      table, `doc:` references, Carried.Docs and `blobTable.reid` are gone.
      `carry` is audio only; `copyOf`/`copiesOf` read a library item into a
      holder.  The Wavetable and PM-6 pencils edit the project (a visit, as
      the Distortion's always did); their Save writes a library file and
      sets `from`.  WaveDocEditor and Pm6Editor lost their private sessions
      (WaveDocEditor keeps the media tab's).  `carry.inlineDocs` copies a
      `docs` table entry into what names it as a project or scratch loads
      -- upgrade code, for the PM-6 banks saved on 2026-11-06/07 (gone
      2026-11-07, see below).
      **One tombstone rule, 2026-11-07** (item 5): `deleted` the one marker
      (versions and scratch had `dropped: true`), a tombstone only where the
      account has the row (`up`, new, set when sent, or `rev`), each gone
      once heard -- an entry's too, so "kick.wav was deleted" is gone with
      `gone` in the id index.  IndexedDB version 3 marks what was sent.
      Fixed on the way: a scratch sent and then dropped signed out left the
      server's copy to the 30-day expiry; an entry deleted between its push
      and the next pull came back.
      **One walker, 2026-11-07** (item 3): references found by walking every
      value (`blobTable.objects`/`refs`), not the `holders`/`slots` list
      (reverses "listed, not walked", 2026-11-05); the scratch's list comes
      from `reach` over it, undo and all, not a regex.  The `parts/` of a
      project file from before takes were named is gone, reading included
      (`projectParts.js`, the move into `takes/` at startup).
      **Deleted, 2026-11-07**, his browser through pass 4 and the server
      checked (no non-JSON version, no old reference outside dead undo in
      two songs' old versions): `migrateLibrary.js`, `migrateRefs.js`,
      `mediaRefs.js` (`fixRefs`), `idRef`, `installAssets` and the
      `assets/` reading of old exports, `server/assetIds.js`, `/media/ids`
      and `media/assets.json` (shipped ids: what ships is reached by path
      and carried by hash), `LibraryStore.rewrite`/`unhead`, the old
      session's adoption, and the `skwerl-library` database (App deletes it
      at startup -- that line goes after his next load).  `asset:` stays:
      it is how the app names an item of the user's own.
6. **Social, moderation**, groups.

## Open

 - **R2: verified uploads work, signed differently** (tested 2026-11-06,
   a throwaway script against an R2 bucket and MinIO).  R2 does not do
   `x-amz-checksum-sha256` -- UploadPart answers 501 (hiloopai/covalence PR
   26), and ListParts and HeadObject return no checksum -- so `api/sign.js`
   as written does not work there.  What does: sign each piece's SHA-256 into
   the presigned URL as the `x-amz-content-sha256` header, and the store
   refuses other bytes (400 `XAmzContentSHA256Mismatch`), single PUT and
   UploadPart alike.  The two stores differ in the signature only: **MinIO**
   signs the header's value as the payload hash, **R2** signs
   `UNSIGNED-PAYLOAD` and still checks the body against the header; each
   refuses the other's form (403).  A query-parameter `X-Amz-Content-Sha256`
   R2 ignores.  So: one setting in `sign.js`, the payload line per store.
   With that, a part the store accepted IS its piece -- `finish` checks only
   that each part is there at its size and that the pieces hash to the
   name; no checksums read back.  Still to check: the bucket's CORS letting
   the browser send `x-amz-content-sha256`.
 - **Groups**: JmpAPI has them; what a shared library for a band or a class
   needs on top is not designed.
 - **Not built: eviction.**  A browser signed in keeps every blob's bytes it
   has; dropping the least recently read when room is short (never one not
   yet sent) is not written.  Bytes pulled come as names and are fetched
   when read, so a second browser holds only what it has played.
 - **Signed out, then in**: the signed-out library stays in its own store;
   nothing moves it into the account.  Export and import do, by hand.
