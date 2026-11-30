// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PageStore   from './PageStore.js'
import CacheWriter from './CacheWriter.js'
import {idbPages, cacheKey, sweep, forget} from './idbPages.js'
import openSource from './audioSource.js'
import registry, {format} from './MediaRegistry.js'

// Turning a clip too long to hold into one that can be worked on.
//
// It is decoded once, in order, and written away as it goes: pages of samples
// to read back from, an envelope to draw, and an index of places the source
// can be picked up again.  Nothing is ever all in memory -- not the compressed
// file, not the decoded audio, not even the peaks (see PeakSink).
//
// The index is the part worth understanding.  What a Sampler plays has to be
// the real thing at full resolution, and the pages are not that -- they are
// int16, a cache for drawing and monitoring (see samplePage.js).  So a region
// that is saved or exported is decoded AGAIN from the source, and the index is
// what makes that affordable: an entry every few seconds says where in the
// container to start reading and which sample that lands on, so exporting ten
// seconds out of the middle of twelve hours decodes ten seconds and not twelve
// hours.  The spacing is also the pre-roll -- a decoder started mid-stream
// takes a few frames to come right, and what is between the entry and the
// wanted audio is thrown away, which is far more than any codec needs.
//
// A Sampler now plays these pages too, where the sample is longer than it can
// hold (see algo/SampleWindow.js).  That does not change the argument above: a
// region SAVED still comes from the source, and what a paged sample is played
// through is a monitor path with a pinned window in front of it.


// Where a clip is cached, and whether it still matches what it was built from
export async function cacheOf(uri) {
  const item = await registry.item(uri)
  const key  = cacheKey(uri, item)

  return {key, store: await PageStore.open(idbPages(key))}
}


// Whether the cache at `key` is no longer of what `uri` names.  A source that
// cannot be reached is not gone: its cache stays.  Two copies of the same
// bytes share one cache (see cacheKey), which goes with the one it was built
// from; the other builds it again.
async function stale(uri, key) {
  try {return cacheKey(uri, await registry.item(uri)) != key}
  catch (e) {return false}
}


// Every cache whose source has gone from under it, for a page coming up after
// whatever happened while it was closed
export const forgetStale = () => forget(stale)


// ...and as it happens: removed, moved or written again
registry.onChange((source, kind, path) => {
  const changed = kind && format(source, kind, path)

  forget((uri, key) => (!changed || uri == changed) && stale(uri, key))
    .catch(e => console.log('Sample cache:', e.message))
})


// The blob a uri names, whatever the provider hands back
export async function blobOf(uri) {
  const raw = await registry.raw(uri)

  return raw instanceof Blob ? raw : new Blob([raw])
}


// How long a clip really is, read off the container.  What the library recorded
// is not good enough to decide anything on: a recording knows its own length
// and a sample file does not say, and being wrong is either a needless import
// or a tab that runs out of memory.  A container nothing here can read answers
// zero, and so gets decoded.
export async function clipSeconds(uri) {
  try {
    const src = await openSource(await blobOf(uri))

    return src.length / src.rate

  } catch (e) {return 0}
}


// Decode the whole of `uri` into pages.  Long: twelve hours is twelve hours of
// audio to decode and eight gigabytes to write, so it reports progress and can
// be given up on.
export async function buildCache(uri, {onProgress, signal} = {}) {
  const {key} = await cacheOf(uri)
  const back  = idbPages(key)

  await back.clear()

  // Float32 pages, so what it will take is known before a page is written
  const src = await openSource(await blobOf(uri))
  await sweep(key, src.length * src.channels * 4)

  return writeCache(back, src, {onProgress, signal, source: {uri,
    kind: src.kind}})
}


// The whole of the import, over a backend and a source and nothing else: what
// makes this the part worth testing is that a wav needs no decoder, so the
// pages, the envelope and the index can all be checked against the samples
// they were built from (see test/cache.js).
//
// The writing itself is CacheWriter, which a live recording pushes into as well
// (see SampleServer).  What is here is the decode loop and the index's token.
export async function writeCache(back, src, {onProgress, signal, source} = {}) {
  const {rate, channels} = src
  // FLOAT32, so what a component PLAYS out of these pages is the resolution it
  // decoded at.  They were int16 while they were only a picture to draw and
  // something to monitor -- the real audio came from decoding the source again
  // -- but a sample is played through its pages now, whatever its length, so
  // the cache is the master (Joseph, 2026-09-22: see docs/Sample_Clips.md).
  // Twice the disk for a twelve hour recording; `idbPages.sweep` already prunes
  // what nothing references.
  //
  // An int16 cache already on disk goes on reading correctly: a store carries
  // its own `bits` (see PageStore.bits).
  const out = new CacheWriter(back, {rate, channels, bits: 32})
  let token = null

  await out.open()

  for await (const block of src.blocks()) {
    if (signal?.aborted) throw new Error('Cancelled')

    // Marked at the START of the block that carries a new token, which is
    // exactly where resuming from that token begins (see audioSource)
    if (block.token != token) {
      token = block.token
      out.mark(token)
    }

    await out.push(block.chans, block.len)

    // A decoded length is only known once it is decoded, so what is reported
    // is against the container's estimate and only ever an estimate itself
    onProgress?.(src.length ? Math.min(1, out.length / src.length) : 0,
      out.length / rate)
  }

  return out.finish(source)
}


// The cache for `uri`, built if it is not there or no longer matches
export async function cacheFor(uri, opts) {
  const {store} = await cacheOf(uri)

  return store ?? buildCache(uri, opts)
}


// --- Reading the source again ------------------------------------------------
// A region at full resolution comes from sampleStream.js: it walks the piece
// list, decodes each stretch again from the file and hands out blocks, so that
// an export of twelve hours never assembles twelve hours.  What lives here is
// the index it steers by (see the note at the top).
