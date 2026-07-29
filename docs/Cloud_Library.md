# Cloud Library

A third media source, plus the things a server makes possible that a browser
cannot: accounts, storage that outlives a cache eviction, sharing a project by
URL, and the social layer on top of that — likes, comments, remixing.

This is a separate project.  What follows is the outline, not a specification.
Read `Media_Library.md` first: the provider interface it defines is the seam the
cloud plugs into, and nothing here should require changing it.

## Principle

The cloud is a source, not a special case.  `registry` gains a third provider
and the tree gains a third top-level node.  Everything above the registry — the
tree, the gallery, the preview box, drag and drop, `MediaResolve` — stays as it
is.  What the cloud provider adds beyond `list/load/preview/put/remove` is
authentication, quota, and the social endpoints, which are not media operations
and do not belong on that interface.

## Accounts

OAuth against GitHub and Google to start; no password storage.  A session
cookie, `SameSite=Lax`, HTTP-only.  Anonymous use stays fully functional against
`disk` and `user` — signing in adds a source, it does not gate the app.

Per account: display name, handle (used in URLs), avatar, quota, created date.

## Storage

 - **Blobs** — object storage (S3-compatible), content-addressed by SHA-256.
   Two users uploading the same Cymatics table store one copy; a remix that
   changes one component re-uses every asset of its parent.
 - **Metadata** — Postgres.  Assets, projects, versions, shares, and the social
   graph.

Rough shape:

```
users     (id, handle, name, avatar, quota_bytes, created)
assets    (id, owner, kind, name, path, sha256, size, created)
projects  (id, owner, name, created, updated, parent_version)
versions  (id, project, seq, sha256, created, message)     -- immutable
refs      (version, asset)                                 -- what a version needs
shares    (code, version, visibility, created)
likes     (user, project, created)
comments  (id, user, project, parent, body, created)
```

Quota counts distinct blob bytes an account owns, so deduplication is visible to
the user as free space.  Over quota blocks writes, never reads.

## Publishing and short URLs

A shared project must be self-contained, and the interesting part is that a
project references media by URI:

 - `disk:` refs resolve against the server's own built-in set, which is
   versioned with the release — the share records which one.
 - `user:` refs exist only in the sharer's browser.  Publishing walks the graph,
   collects them, and uploads what the server does not already have by hash.
   This is the one step that can be slow, and needs progress and a size warning
   before it starts.
 - `cloud:` refs are already there.

The result is an immutable version row and a short code:

```
skwerl.app/p/<base62>
```

Opening one loads the version read-only for an anonymous visitor.  Signed in,
Remix forks it: a new project whose `parent_version` points at the original, so
the lineage is a graph the UI can walk in both directions.

Visibility is per share, not per project: unlisted (anyone with the link) or
public (listed, indexed, likeable).  Private is the absence of a share.

## Social

Likes and comments hang off the project, not the version, so they survive the
author publishing a new take.  Comments are flat with one level of reply
(`parent`), threaded deeper than that is a moderation problem nobody asked for.

A remix graph is the interesting artefact: "derived from" and "derivatives of"
both come out of `parent_version` with no extra bookkeeping.

## API

Media operations map onto the provider interface; the rest are their own thing.

```
GET    /api/media?kind=&q=          list
GET    /api/media/:id               load
GET    /api/media/:id/preview       preview
POST   /api/media                   put (multipart, or presigned PUT by hash)
DELETE /api/media/:id               remove

POST   /api/projects/:id/publish    -> {code}
GET    /api/p/:code                 version + manifest
POST   /api/projects/:id/remix      -> new project

POST   /api/projects/:id/like
GET    /api/projects/:id/comments
POST   /api/projects/:id/comments
```

Uploads go straight to object storage by presigned URL once the server has
confirmed the hash is new and the account is under quota — a 30MB sample should
not be proxied.

## Offline and sync

The cloud provider caches into the same `skwerl-media` store the user source
uses, tagged by origin, so a cached cloud asset resolves with no network.
Assets are immutable once written, so a cache never goes stale.  Projects are
mutable and last-write-wins per project; versions, being immutable, never
conflict.

## Abuse

Uploads are user-supplied binaries served back to other users.  Everything is
served from a separate origin with `Content-Disposition: attachment` and a strict
CSP, never from the app origin.  Rate limits on publish, upload and comment.
Report on shares and comments, with takedown by code.

## Phases

1. Accounts and the cloud provider — list, load, put, remove.  No sharing.
2. Publish, short URLs, read-only viewing of a shared link.
3. Remix and lineage.
4. Likes, comments, a public gallery.
5. Moderation and reporting.

Phase 1 is worth building only once the local media library is in place: it is
the same tree, the same gallery, and the same drag and drop, with a network
behind one provider.
