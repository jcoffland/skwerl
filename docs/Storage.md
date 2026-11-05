# Storage

Where Skwerl's data lives, how it is addressed, and how it gets to a server.

The first half is what is built: three sources behind one registry, addressed by
path.  The second half is the plan that replaces the path with an identity, so
a move no longer breaks a reference, and adds a server -- JmpAPI for accounts
and metadata, S3-compatible storage for the bytes -- for several users.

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

A project references media by uri, never by content:

```
<source>:<kind>/<path>

disk:wavetable/cymatics/Bass/Growl 01.wav
user:curve/Slow Rise
```

**The project stores the uri, the samples are a cache** (`MediaResolve.js`).  A
1.4MB table in an undo entry is stored twice, with its inverse.  A bare path in
an old project means `disk:wavetable/<path>`.

The weakness this whole document is about: the path is the address, so moving
or renaming an item breaks every project using it until Locate… on the error
panel points it somewhere again (`canMove` in `mediaRename.js` accepts that).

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

One IndexedDB database, `skwerl-media`:

```
items     [kind, path]      -> {kind, path, size, mtime, meta, done}
data      [kind, path, seq] -> chunk
previews  [kind, path]      -> {mtime, data}
```

Written in chunks so a recording is stored as it arrives: memory stays flat and
a take survives the tab dying.  Everything else writes one chunk.  `done: false`
is a write in progress; recovery closes out orphans on load.

A folder is part of a path.  An empty one is a marker item `<folder>/.dir`,
hidden by its dot.  A dotted basename is hidden from every listing, which is
what keeps the autosaved session (`project/.session`), a project's own parts
(`.part-*`, see `projectParts.js`) and saved versions (`.<name>~<stamp>`) out of
sight.  Settings and panel sizes stay in localStorage.

**Recordings.**  Automatic takes go into `recent`, which is the whole of what
the ten-take limit and the quota guard act on (`RecordingStore`,
`AutoRecorder`).  Moving a take anywhere else keeps it.  The guard acts on free
space against the take's own byte rate, not a fraction of the quota: the quota
is shared with the whole library.  Song renders go into `renders`, which
nothing prunes.

**The page cache.**  `idbPages` holds the float32 pages of a clip too long to
decode whole -- rebuildable, so it is a cache and not media, and the one module
that names the local store on purpose: gigabytes of pages must never follow the
default source onto a network.  It is keyed by the source's uri, mtime and
size; a cache whose source is removed, moved or rewritten is dropped, and the
caches together are held to half the origin's quota.

**Workspace** Import/Export is a zip of the whole store plus settings, always
to disk: a backup of a store cannot go through one (`Workspace.js`).


# Part 2 -- the plan

## Why

 - **References break on a move.**  An address that is a path cannot survive a
   rename.  Projects, banks, Lanes clips and sample documents all hold them.
 - **One browser is not a library.**  Quota is the browser's to give (2GiB on
   one of Joseph's machines), eviction is the browser's to decide, and nothing
   reaches a second device or a second person.
 - **Several users**, signed in, each with their own library, sharing projects
   by link.

## The model

Identity and content are separate things, so they get separate names:

 - **Blob** -- immutable bytes, named by their hash.  Never edited, so never
   stale: cached forever, anywhere.  Identical bytes are one blob.
 - **Asset** -- a UUID, minted when the thing is first saved and never changed.
   Its record holds what can change: kind, name, folder, owner, and the list of
   **versions**, each a blob hash with when and from where, newest last.
 - **Reference** -- what a project stores:

```
asset:<uuid>               the asset's newest version
asset:<uuid>@<hash>        exactly that version
blob:<hash>                bytes nothing else names
```

Moving or renaming changes the asset record and nothing that points at it.  A
save appends a version; every reference following the asset hears it, as a
saved wavetable reaches every player today.  A folder is a view over the
records: the tree is built from them, not addressed by them.

`blob:` is for what a project owns rather than references -- a Sampler's
recorded take.  It needs no identity and no name, so the hidden `.part-*`
items go: the take is a blob and the project points at it.

Why not let a hash be the identity, with a history behind it?  Then the first
version's hash IS the identity -- a UUID derived from content -- and two people
saving the same file get one identity that has to hold two histories, two
names and two owners.  A random UUID costs nothing and means one thing.

**Versions** replace the dotted `.<name>~<stamp>` records: they are the asset's
own list.  The thinning in `engine/versions.js` stays (all of the last hour,
hourly for a day, daily for a month, monthly after), and a blob no version
holds any more is garbage.  Undo stays per document and in memory, as now.

## References follow; a share pins

**Default: follow the newest** (Joseph, 2026-11-05).  Editing a sample reaches
every song that uses it, which is how the library behaves today.  **Publishing
pins**: every `asset:` reference in a shared project is rewritten to
`asset:<uuid>@<hash>` in the shared copy, so a song a listener opens never
changes under them.  Remixing a shared project starts from the pinned refs; the
remixer can unpin to follow.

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

A blob under 8MiB is one chunk, so the rule has no special case.

**Nothing waits on the hash.**  The asset's UUID exists from the first save,
and that is what everything points at.  The hash is what a version is stored
under, computed in the background before the version syncs.  The large audio is
also the thing least often rewritten: a sample document is an edit list over a
file that does not change.  What is re-versioned often is small JSON.

The speed is to be measured in phase 1, not assumed: SHA-256 with the CPU's
SHA extensions runs on the order of a gigabyte a second per core, which puts a
twelve hour clip at seconds across workers.

## One library, offline first

The browser store becomes **a copy of the same model**, not a second source
(Joseph, 2026-11-05).  Signed out, it is the whole library, exactly as `user`
is today.  Signed in, it is a cache of the account's library that is written
first and synced after -- so the app is never waiting on the network to save,
and works on a plane.

There is no Local/Cloud split in the tree.  An item shows whether its newest
version has synced; an item whose bytes are not on this device fetches them on
first use.

```
assets    uuid               -> {uuid, kind, name, folder, owner, versions,
                                 head, rev, synced}
blobs     hash               -> {hash, size, chunks, done, here}
chunks    [hash, seq]        -> bytes
previews  [hash]             -> data
```

`here` says whether the bytes are on this device; a record without them is a
promise to fetch.  An item being written -- a recording -- is chunks under a
provisional key until it finishes and gets its hash.

Local storage is finite, so blobs the device holds for an account that has
them on the server are a cache too: evicted least recently used when space is
needed, never while unsynced.

**The store seam changes key**: `(kind, path)` becomes the asset id for an
item's record and the hash for its bytes.  Listing by kind and folder stays --
that is what the tree asks -- but it is a query over records rather than an
address.  `registry.defaultSource` goes away with the second source.

## Shipped media

Shipped files get UUIDs in a **checked-in manifest**, `media/assets.json`:

```json
{"8c2f...": {"path": "wavetables/cymatics/Bass/Growl 01.wav", "hash": "..."}}
```

Renaming a shipped file in dev edits the manifest, not every project.  The dev
server assigns an id the first time it sees a file and writes the manifest back
(a dev-server write, outside the seam).  `BuildMedia.js` ships the manifest with
the static tree, so a build with no backend resolves the same ids.

The recorded hash is what lets a share pin a shipped asset.  Each release
uploads its shipped blobs to the server, so a song pinned to last year's table
still finds it.

## Resolving a reference

`asset:<uuid>` is looked up, in order, in the device store, the shipped
manifest, and the server.  `blob:<hash>` the same way by hash.  The first that
has it answers; none is an error naming the asset, and Locate… still exists for
the case where nothing has it.

The page cache (`idbPages`) is keyed by **blob hash**.  A cache can then never
be of the wrong bytes, and the source-tracking added in November 2026 to drop
stale ones goes: the budget is the only rule left.

## The server

**JmpAPI** for accounts and metadata, **S3-compatible storage** for the bytes,
which never pass through JmpAPI (Joseph, 2026-11-05).

JmpAPI builds the API from YAML: endpoints map to MariaDB stored procedures,
sessions are MariaDB-backed, and OAuth2 login (Google, GitHub, Facebook) is a
handler.  `allow:`/`deny:` on groups gates endpoints, and `=uid` on an arg pins
it to the session's own user.  It has no object-storage handler; presigning is
an `exec` or `bind` step (see Open).  MinIO on our own disks keeps the whole
thing self-hosted; S3 or R2 are the same API.

### Schema

```
blobs     (hash PK, size, chunks, created)
assets    (uuid PK, owner, kind, name, folder, head, rev, created, updated,
           deleted)
versions  (id PK, asset, hash, saved, device, meta)        -- immutable
holds     (owner, hash, bytes)                             -- what quota counts
shares    (code PK, asset, version, owner, visibility, created)
granted   (share, hash)                                    -- what a share reads
```

`head` is the version the asset resolves to; `rev` a per-account counter
bumped on every change, which is what sync reads from.  JmpAPI's own tables
hold users and sessions.

### Endpoints

```
GET    /api/assets?since=<rev>          changes since a rev -- the sync pull
GET    /api/assets/{uuid}               record and versions
PUT    /api/assets/{uuid}               create, rename, move, delete (flag)
POST   /api/assets/{uuid}/versions      {hash, size, chunks, saved, meta}
                                        -> part URLs to upload, or nothing
POST   /api/uploads/{id}/done           verify, publish the blob, add version
GET    /api/blobs/{hash}                -> presigned GET, if the caller holds it
                                           or a share grants it

POST   /api/shares                      {asset} -> {code}
GET    /api/s/{code}                    the pinned project and what it needs
```

### Uploads, verified without touching the bytes

A version arrives as a hash and a list of chunk hashes.  The server presigns one
**S3 multipart part per chunk, with that chunk's SHA-256 as the part's
checksum**, so the storage rejects a part whose bytes do not match.  When the
parts are in, `done` checks the list hashes to the claimed hash and the blob is
real.  A client cannot claim a blob it does not have.

### Deduplication: global, never visible

One copy per hash across all accounts (Joseph, 2026-11-05).  But a client is
never told the server already has a hash: **an account adding a blob it does
not hold yet always uploads it**.  The upload goes to a staging key, is
verified, and is then either published or dropped as a duplicate.  Telling the
client "already have it" would let anyone test whether a given file exists in
anyone's library.  An account re-adding a blob it already holds -- a version it
reverted to, the same sample in two folders -- uploads nothing; that leaks only
the account's own data to itself.

**Quota** counts the distinct blob bytes an account holds (`holds`), so its own
deduplication is free space it can see, and another account's is not.  Over
quota blocks writes, never reads.

### Sync

Pull: `GET /api/assets?since=<rev>`, applied to the device store.  Push: each
unsynced version, oldest first, through the upload above.  Blobs are immutable
and versions append-only, so neither ever conflicts.  What can conflict is the
head: two devices saving the same asset offline.

**Last write wins, and the loser is kept** (Joseph, 2026-11-05).  The version
saved latest becomes the head; the other is an ordinary version in the
history, which History… already shows and opens.  A rename or move is a field
on the record and resolves the same way, field by field.

## Sharing

**Private by default; shared by link** (Joseph, 2026-11-05).  Groups come
later, on JmpAPI's own.

Publishing a project:

1. Walk it for every reference -- a component's `data.src`, banks, Lanes clips,
   sample documents, linked library entries, nested compounds.  This is one
   function (`refsOf`), which `partsOf` in `projectParts.js` is the start of.
2. Pin each `asset:` reference to its head's hash.
3. Sync anything the server does not have from this account.
4. Store the pinned project as a blob, and a share row granting read on every
   hash it needs.

```
skwerl.app/p/<base62>
```

Opening a share loads it read-only, signed in or not.  **Remix** copies it into
the remixer's library as new assets pointing at the same blobs -- which is what
makes a remix cost nothing -- with the share it came from recorded, so lineage
is a graph walkable both ways.

Visibility is per share: unlisted (anyone with the link) or public (listed).
Private is the absence of one.

### Later

Likes and comments hang off the project, not the version, so they survive a
new take.  Comments are flat with one level of reply.  The remix graph comes
out of the recorded parent with no extra bookkeeping.

### Abuse

Uploads are user-supplied binaries served back to other users.  Blobs are
served from a separate origin, `Content-Disposition: attachment`, strict CSP,
never from the app's origin.  Rate limits on upload, publish and comment;
report and takedown by share code.

## What stays on the device

 - Settings, panel sizes, remembered places -- localStorage.
 - The session autosave.  It is the device's own state, not a version of
   anything.  A saved project is an asset like any other.
 - The page cache, keyed by blob hash, held to its budget.
 - Recordings until they are kept: `recent` is a folder like any other, and
   whether it syncs is a setting (an hour of Opus is tens of megabytes; an hour
   of WAV is not).

## Migration

One pass on first load of the new store, with progress, before anything else
runs:

1. Every `user` item becomes an asset with a fresh UUID; its path becomes its
   folder and name.  Its bytes become a blob, hashed in the background; its
   `.<name>~<stamp>` records become its older versions.  The old database is
   kept until the pass finishes.
2. `.part-*` items become blobs, and the projects pointing at them `blob:`
   references.
3. `engine/upgrade.js` -- the one place a loaded file is upgraded -- maps
   `user:<kind>/<path>` through the table the pass built, and `disk:` paths and
   bare wavetable paths through the shipped manifest.  A reference neither
   knows stays as it is, and Locate… finds it as it does today.
4. Library entries are referenced by library and entry NAME today
   (`Libraries.get`), which a rename breaks.  The library becomes an asset and
   each entry gets an id of its own inside it.

Workspace files keep working: an old `.skwerlspace` imports through the same
pass.

## Phases

1. **Hashing**, measured: chunked SHA-256 in workers over the existing store,
   recordings hashed as they land.  No model change.
2. **Identity, locally.**  The new device store, the migration, `asset:`/`blob:`
   references, `refsOf`, the shipped manifest.  No server.  Moves stop breaking
   references here.
3. **Accounts and sync.**  JmpAPI with OAuth, the schema, MinIO, verified
   uploads, pull and push.
4. **Sharing.**  Publish, pinned refs, short links, read-only viewing, remix.
5. **Social, moderation**, groups.

Phase 2 is worth doing on its own: it fixes the broken references and makes
the server an addition rather than a rewrite.

## Open

 - **Presigning in JmpAPI**: an `exec` step calling a small signer, or a `bind`
   C++ handler.  `bind` is faster and keeps the S3 key out of a process
   boundary; `exec` needs no rebuild.
 - **R2's support for per-part SHA-256 checksums** needs checking.  S3 and
   MinIO have it.
 - **One object per blob or per chunk.**  Per blob (multipart, range GETs for
   paging) is fewer objects; per chunk deduplicates partly-equal files, which
   fixed-size chunks rarely find.  Per blob unless measuring says otherwise.
 - **Which recordings sync** -- a setting, as above, or never until kept.
 - **Groups**: JmpAPI has them; what a shared library for a band or a class
   needs on top is not designed.
