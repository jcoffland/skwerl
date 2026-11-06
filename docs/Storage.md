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
<source>:<kind>/<path>          shipped, and old references to the user's own
asset:<kind>/<id>               the user's own, wherever it is now

disk:wavetable/cymatics/Bass/Growl 01.wav
asset:curve/3f2a9c1e-...
```

`parse()` reads an `asset:` uri back as the item's source, kind and CURRENT
path, through an index the store keeps in memory; `format()` turns a path of
the user's own into its `asset:` uri.  So the hundred-odd places that take a
uri apart or make one never see an id, and every listing hands out asset uris.
An id the library does not have parses as `missing`.

**The project stores the uri, the samples are a cache** (`MediaResolve.js`).  A
1.4MB table in an undo entry is stored twice, with its inverse.  A bare path in
an old project means `disk:wavetable/<path>`.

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

One IndexedDB database, `skwerl-library` (`AssetStore.js`):

```
assets    id          -> {id, kind, path, hash, size, mtime, meta, done,
                          writing, versions, held, holder}
blobs     hash        -> {hash, data, size}
data      [data, seq] -> chunk
previews  hash        -> data
```

An asset's id never changes: an overwrite keeps it, a move is its `path`
field.  Bytes are a blob named by their chunked SHA-256 (`blobHash.js`), held
once however many assets or versions hold them; `held` (multi-entry, the head
and every version) is what decides a blob is garbage.  A preview is keyed by
the bytes it is of, so it survives a move and is never stale.

Written in chunks so a recording is stored as it arrives: memory stays flat and
a take survives the tab dying.  It is chunks under a data id of its own
(`writing`) until it is finished, then hashed -- and dropped for the blob
already there if those bytes are held.  `done: false` is a write in progress;
recovery closes out orphans on load.

**Versions** are entries in the asset's own record, `{stamp, hash, size,
meta}`, read at the dotted path `.<name>~<stamp>` beside the file as they
always were, so History… did not change.  Keeping one copies nothing: it is
the blob the file already held.  A version of what is not a file -- a library
entry, which lives in its library -- is kept on a **holder**, a record with
versions and nothing else.

`skwerl-media`, the path-keyed store before this, is moved over once on the
first load that finds it and then deleted (`migrateMedia.js`).

A folder is part of a path.  An empty one is a marker item `<folder>/.dir`,
hidden by its dot.  A dotted basename is hidden from every listing, which is
what keeps the autosaved session (`project/.session`) and folder markers out of
sight -- and the `.part-*` takes from before takes were saved by name, until
they are moved into `takes/` (see `projectParts.js`).  Settings and panel sizes stay in localStorage.

**Recordings.**  Automatic takes go into `recent`, which is the whole of what
the ten-take limit and the quota guard act on (`RecordingStore`,
`AutoRecorder`).  Moving a take anywhere else keeps it.  The guard acts on free
space against the take's own byte rate, not a fraction of the quota: the quota
is shared with the whole library.  Song renders go into `renders`, which
nothing prunes.

**The page cache.**  `idbPages` holds the float32 pages of a clip too long to
decode whole -- rebuildable, so it is a cache and not media, in a database of
its own (`skwerl-cache`, `ChunkStore.js`): gigabytes of pages must never follow
the library onto a network.  It is keyed by the source's uri, mtime and
size; a cache whose source is removed, moved or rewritten is dropped, and the
caches together are held to half the origin's quota.

**Workspace** Import/Export is a zip of the whole store plus settings, always
to disk: a backup of a store cannot go through one (`Workspace.js`).  It
carries each asset's id, which an import keeps, and each version at its dotted
path, which an import puts back into its file's record.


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
asset:<kind>/<uuid>          the asset's newest version
asset:<kind>/<uuid>@<hash>   exactly that version
blob:<hash>                  bytes nothing else names
```

The kind is in the uri (Joseph, 2026-11-05): it never changes for an asset,
and code that dispatches on it -- a drop, a place, a Sampler taking a sample
or a recording -- knows it even for an asset this device does not have.  It
also fits today's `<source>:<kind>/<path>` shape.

**No path hint** (Joseph, 2026-11-05).  A ref is the uri and nothing else, so
two refs to one asset are the same string however it moved, and every cache
keyed by uri goes on working.  The case a hint would cover -- a project opened
where its assets are not -- is closed at the source instead: **an export
carries what it references.**  Project and library export bundle the user's
assets they point at, records and blobs; import adds the ones not already
there, by id.  A workspace carries everything.  With a server, an id this
device lacks is fetched.

**Deleting leaves a tombstone** (Joseph, 2026-11-05): the record stays -- kind,
name, folder, `deleted` -- and its data and versions go.  It is hidden from
listings; a ref to it reports what was deleted rather than an unknown id.

Moving or renaming changes the asset record and nothing that points at it.  A
save appends a version; every reference following the asset hears it, as a
saved wavetable reaches every player today.  A folder is a view over the
records: the tree is built from them, not addressed by them.

`blob:` was to be for what a project owns rather than references -- a
Sampler's recorded take -- and is not needed: a take is **saved by name or
lost** (Joseph, 2026-11-05).  Releasing record opens the save dialog on
`takes/`; Cancel drops the take and puts the Sampler back on what it had
(`SampleFace.keepTake`, `MediaResolve.staleComp`).  A saved take is a sample
like any other.  The hidden `.part-*` samples that kept takes before are moved
into `takes/` on start (`projectParts.partsToTakes`); a project file that
carries them under `parts/` still opens.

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

Measured (2026-11-05, Chromium, `blobHash.js`): 650MB/s through a Blob, read
included, four pieces in flight.  A twelve hour float32 clip is about 13
seconds, once, when it is finished -- and nothing waits on it.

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

Every file under the media root has an id (`server/assetIds.js`), in one of two
manifests of one shape (Joseph, 2026-11-05):

```
{"<id>": ["<kind>", "<path>", "<hash>"], ...}       one entry a line, sorted
```

 - `media/assets.json`, in git: what `shipped.json` ships, so every checkout
   and every build agrees on it.
 - `.cache/media/assets.json`, this machine's: everything else -- third-party
   packs kept locally -- whose ids mean something here only, as their paths
   did.

The dev server assigns an id the first time it sees a file and writes the
manifest back (a dev-server write, outside the seam).  A file with no entry is
new or renamed: it takes the id of a vanished entry with the same content
hash -- a 16-hex prefix of its blob hash -- or, failing that, the one vanished
entry of its kind with its name, since a file edited after its id was given
(a generated table) no longer matches its hash.  A vanished entry stays.  A file
that starts or stops shipping moves between the manifests and keeps its id.

`/media/ids` serves them; `BuildMedia.js` emits the shipped one with the static
tree, so a build with no backend resolves the same ids.  `MediaLibrary.open`
reads it before anything is parsed (`registry.ready()`).

Pinning a shipped asset for a share needs its full hash, taken when each
release uploads its shipped blobs to the server, so a song pinned to last
year's table still finds it.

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
it to the session's own user.  It has no object-storage handler, so S3 URLs are
signed by a small Node script run as an `exec` step -- JSON in, URLs out, no
JmpAPI rebuild (Joseph, 2026-11-05).  MinIO on our own disks keeps the whole
thing self-hosted; S3 or R2 are the same API.

**Where it lives:** `api/` in this repo -- the endpoint YAML, `schema.sql`,
`procedures.sql` and the signer -- deployed onto a stock JmpAPI, so one change
moves both sides (Joseph, 2026-11-05).

**One origin.**  JmpAPI serves the built app (`http-root`) beside `/api`, so
the session cookie is the page's own; in dev, Vite proxies `/api` to a local
JmpAPI for the same reason.

**Native, no containers** (Joseph, 2026-11-05): MariaDB from the distribution,
JmpAPI from its `.deb` (built against cbang), MinIO as its single binary under
systemd.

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
GET    /api/blobs/{hash}                -> {url}, a presigned GET, if the
                                           caller holds it or a share grants it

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

Pull: `GET /api/assets?since=<rev>`, applied to the device store.  Push: each
unsynced version, oldest first, through the upload above.  Blobs are immutable
and versions append-only, so neither ever conflicts.  What can conflict is the
head: two devices saving the same asset offline.

**Last write wins, and the loser is kept** (Joseph, 2026-11-05).  The version
saved latest becomes the head; the other is an ordinary version in the
history, which History… already shows and opens.  A rename or move is a field
on the record and resolves the same way, field by field.

**On the device** (`engine/sync.js`, beside `AssetStore`):

 - A record carries the server `rev` it was last seen at and whether it has
   changed here since (`dirty`); a blob, whether its bytes are `here`.  A
   write marks the record dirty; a sync clears it.
 - Push is what is dirty, oldest first: each version not on the server, then
   the record's fields (path, deletion).  A tombstone syncs as `deleted`.
 - Pull is everything past the last `rev`: a new record arrives without its
   bytes, which `load()` fetches the first time something reads it (presigned
   GET, then kept).  Listings, ids and versions are there at once; audio comes
   when it is played.
 - It runs at sign-in, after every write (debounced), and on an interval.
   Offline, writes queue as dirty records and go when the server answers.

**First sign-in** on a browser that already has a library offers, once, to
move it into the account -- uploaded under the ids it has, so every project
still resolves -- or to keep it local and start the account empty (Joseph,
2026-11-05).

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

Joseph is the only user, so conversion is kept explicit and short-lived: it
goes when his own files have been through it.

1. One pass on first load of the new store, with progress: every `user` item
   becomes an asset with a fresh UUID, its path its folder and name, its bytes
   a blob, its `.<name>~<stamp>` records its older versions.  The old database
   is kept until the pass finishes.
2. `.part-*` items become blobs, and the projects pointing at them `blob:`
   references.
3. References are found by **named fields** (`refsOf`): `data.src`, banks,
   Lanes clips, sample documents, wavetable sets, linked library entries --
   each listed, not found by walking strings (Joseph, 2026-11-05).  A
   `user:<kind>/<path>` ref becomes an asset uri **on load** (`upgrade.js`) and
   is written as one **on save**.  `disk:` paths and bare wavetable paths go
   through the shipped manifest.  A ref neither knows stays as it is, for
   Locate….
4. Library entries are referenced by library and entry NAME today
   (`Libraries.get`), which a rename breaks.  The library becomes an asset and
   each entry gets an id of its own inside it.

An old `.skwerlspace` imports through the same pass.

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
      `test/refs.js`.  **Not yet:** a stored project's linked compounds,
      whose internals are not in the file, carry nothing on a gallery
      Export (the main menu's Export, from the loaded project, does).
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

   Phase 3 is built.  **Not yet:** bytes no account holds any more stay in
   S3 -- a sweep of `blobs` without `holds` (and their objects) is to do;
   and an upload never finished leaves its row and object behind.
4. **Sharing.**  Publish, pinned refs, short links, read-only viewing, remix.
5. **Social, moderation**, groups.

Phase 2 is worth doing on its own: it fixes the broken references and makes
the server an addition rather than a rewrite.

## Open

 - **R2's support for per-part SHA-256 checksums** needs checking.  S3 and
   MinIO have it.
 - **One object per blob or per chunk.**  Per blob (multipart, range GETs for
   paging) is fewer objects; per chunk deduplicates partly-equal files, which
   fixed-size chunks rarely find.  Per blob unless measuring says otherwise.
 - **Which recordings sync** -- a setting, as above, or never until kept.
   For now, never until kept: a take in `recent` stays on the device.
 - **Groups**: JmpAPI has them; what a shared library for a band or a class
   needs on top is not designed.
