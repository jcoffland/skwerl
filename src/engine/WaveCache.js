import PageStore, {PAGE, PEAK_CHUNK, COARSE_MAX} from './PageStore.js'
import {idbPages, cacheKey, sweep} from './idbPages.js'
import {PeakSink, BUCKET} from '../algo/peaks.js'
import openSource from './audioSource.js'
import registry, {parse} from './MediaRegistry.js'
import user       from './UserMedia.js'

// Turning a clip too long to hold into one that can be worked on.
//
// It is decoded once, in order, and written away as it goes: pages of samples
// to read back from, an envelope to draw, and an index of places the source
// can be picked up again.  Nothing is ever all in memory -- not the compressed
// file, not the decoded audio, not even the peaks (see PeakSink).
//
// The index is the part worth understanding.  What a Sampler plays has to be
// the real thing at full resolution, and the pages are not that -- they are
// int16, a cache for drawing and monitoring (see wavePage.js).  So a region
// that is saved or exported is decoded AGAIN from the source, and the index is
// what makes that affordable: an entry every few seconds says where in the
// container to start reading and which sample that lands on, so exporting ten
// seconds out of the middle of twelve hours decodes ten seconds and not twelve
// hours.  The spacing is also the pre-roll -- a decoder started mid-stream
// takes a few frames to come right, and what is between the entry and the
// wanted audio is thrown away, which is far more than any codec needs.

// Seconds between index entries.  Every one costs a few dozen bytes and buys
// that much less decoding on a seek.
const INDEX_EVERY = 5


// Where a clip is cached, and whether it still matches what it was built from
export async function cacheOf(uri) {
  const {kind, path} = parse(uri)
  const item  = await user.get(kind, path)
  const key   = cacheKey(uri, item)

  return {key, store: await PageStore.open(idbPages(key))}
}


// The blob a uri names, whatever the provider hands back
export async function blobOf(uri) {
  const raw = await registry.raw(uri)

  return raw instanceof Blob ? raw : new Blob([raw])
}


// Decode the whole of `uri` into pages.  Long: twelve hours is twelve hours of
// audio to decode and eight gigabytes to write, so it reports progress and can
// be given up on.
export async function buildCache(uri, {onProgress, signal} = {}) {
  const {key} = await cacheOf(uri)
  const back  = idbPages(key)

  await back.clear()
  await sweep(key)

  const src = await openSource(await blobOf(uri))

  return writeCache(back, src, {onProgress, signal, source: {uri,
    kind: src.kind}})
}


// The whole of the import, over a backend and a source and nothing else: what
// makes this the part worth testing is that a wav needs no decoder, so the
// pages, the envelope and the index can all be checked against the samples
// they were built from (see test/cache.js).
export async function writeCache(back, src, {onProgress, signal, source} = {}) {
  const {rate, channels} = src
  const store = new PageStore(back, {rate, channels, length: 0,
    bucket: BUCKET, page: PAGE, chunk: PEAK_CHUNK})

  await back.setMeta(store.meta)

  const index = []
  const jobs  = []
  const peaks = new PeakSink(channels, {bucket: BUCKET, chunk: PEAK_CHUNK,
    max: COARSE_MAX,
    onChunk: (i, level, n) => jobs.push(store.putPeaks(i, level, 0, n))})

  // The page being filled, and what has gone into it
  const page  = Array.from({length: channels}, () => new Float32Array(PAGE))
  let held    = 0        // samples in `page`
  let at      = 0        // ...and where the page starts in the clip
  let n       = 0        // ...and which page that is
  let bytes   = 0
  let marked  = -Infinity
  let token   = null

  const flush = async () => {
    if (!held) return

    await store.putPage(n++, page, held)
    bytes += 4 * channels + 2 * channels * held
    at    += held
    held   = 0
  }

  for await (const block of src.blocks()) {
    if (signal?.aborted) throw new Error('Cancelled')

    // One entry every few seconds, naming where this block came from.  Taken
    // at the START of the block that carries a new token, which is exactly
    // where resuming from that token begins (see audioSource).
    if (block.token != token) {
      token = block.token

      if (INDEX_EVERY * rate <= at + held - marked) {
        marked = at + held
        index.push({at: marked, token})
      }
    }

    peaks.push(block.chans, block.len)

    for (let done = 0; done < block.len;) {
      const take = Math.min(PAGE - held, block.len - done)

      for (let c = 0; c < channels; c++)
        page[c].set(
          (block.chans[c] ?? block.chans[0]).subarray(done, done + take), held)

      held += take
      done += take

      if (held == PAGE) await flush()
    }

    // A decoded length is only known once it is decoded, so what is reported
    // is against the container's estimate and only ever an estimate itself
    onProgress?.(src.length ? Math.min(1, (at + held) / src.length) : 0,
      (at + held) / rate)

    await Promise.all(jobs.splice(0))
  }

  await flush()

  const coarse = peaks.finish()

  await Promise.all(jobs.splice(0))
  await store.putCoarse(coarse)

  store.meta.length = at
  await store.finish({length: at, coarseSpp: coarse.spp, pages: store.pages,
    index, source, bytes})

  return store
}


// The cache for `uri`, built if it is not there or no longer matches
export async function cacheFor(uri, opts) {
  const {store} = await cacheOf(uri)

  return store ?? buildCache(uri, opts)
}


// --- Reading the source again ------------------------------------------------
// A region at full resolution comes from waveStream.js: it walks the piece
// list, decodes each stretch again from the file and hands out blocks, so that
// an export of twelve hours never assembles twelve hours.  What lives here is
// the index it steers by (see the note at the top).
