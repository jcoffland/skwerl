// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import SampleWindow from '../algo/SampleWindow.js'
import RingBuffer   from './RingBuffer.js'
import PageStore    from './PageStore.js'
import {idbPages, keep} from './idbPages.js'
import {cacheOf, buildCache} from './SampleCache.js'
import {TAKE_PAGE}  from '../audio/Sampler.js'

// The main thread's half of a Sampler's audio: what it is given to read, and
// where what it records goes.
//
// Two things arrive here.  A sample too long to hold becomes a WINDOW over its
// page cache -- the same cache the wave editor builds, keyed by uri, so
// opening a clip in one leaves the other's already made (see SampleCache).  And
// a Sampler that starts recording announces a TAKE: it allocates the window
// itself so the first sample after the button is kept, and this attaches a
// store and a ring to flush it into (see Sampler.startTake).
//
// The audio the take appends to is written from HERE, because this is the side
// that still has it: the component's own samples, which it was handed in the
// first place.  Nothing is copied out of the audio thread.

// How long a sample may be and still be held whole.  Five minutes is 57MB of
// float32 stereo, which is worth what it buys: every read resident, no cache
// to build, no worker, and every mode the component has.  Above it the paged
// path takes over -- which for a sample this side of it would cost more than
// it saved (see MediaResolve.decode).
export const HOLD_SECONDS = 5 * 60

// ...and how long the wave editor will hold one, decoded for itself alone: a
// half hour is 700MB of float32 stereo, once (see sampleBag.sampleBuf).  Past
// it the editor pages the clip to disk and edits a list of pieces over it (see
// SampleEditor.openPaged).
export const EDIT_SECONDS = 30 * 60

// How much of a longer one is resident.  A window this big holds 87 seconds of
// a clip at 48k, and only a clip past HOLD_SECONDS ever allocates one -- one
// short enough is held whole and costs its own length (see SampleWindow.hold).
export const WINDOW_BYTES = 32 << 20

// The take's ring: 5.5 seconds of stereo at 48k.  Deep enough that a slow write
// is absorbed rather than truncating the take.
const TAKE_RING = 1 << 19

// Priming a take is done in chunks so a long sample does not go through the
// port in one message
const PRIME = 1 << 16

let worker = null
const takes = new Map()      // component id -> the take being recorded


// A path-safe name for a take's store, which is a cache like any other except
// that nothing could rebuild it (see idbPages.keep)
const takeKey = (cid, at) =>
  `take-${String(cid).replace(/[^\w-]/g, '_')}-${at}`


// The worker is named here rather than imported as a url, so that this module
// can be loaded outside Vite -- the test harness reaches it through
// MediaResolve (see test/build.sh)
export function server() {
  if (worker) return worker

  worker = new Worker(new URL('./SampleServer.js', import.meta.url),
    {type: 'module'})
  worker.onmessage = e => {
    const {took, error} = e.data

    if (error) console.log(`Sample server: ${error}`)
    if (took) {
      const take = takes.get(took.cid)

      if (take) {
        take.done = took
        take.resolve(took)
      }
    }
  }

  return worker
}


// A window over `uri`'s cache, built if there is none.  Long: twelve hours is
// twelve hours to decode, so the progress goes somewhere the UI can show it.
//
// `serve` opens a session on the page worker to keep it filled, which is what
// the playing engine needs.  An offline render does not: it is not realtime, so
// it owns its own feed and waits for the pages between blocks -- and a second
// filler writing into the same slots would be racing it (see RenderWorker).
export async function openPaged(uri, cid, {onProgress, serve = true} = {}) {
  const {key, store} = await cacheOf(uri)
  const held = store ?? await buildCache(uri, {onProgress})
  const page = held.pageSize
  const slots = Math.max(4, 1 << Math.floor(Math.log2(
    WINDOW_BYTES / (4 * held.channels * page))))

  const window = SampleWindow.allocate(held.channels,
    {length: held.length, pageSamples: page, slots, shared: true})

  window.length = held.length

  if (serve)
    server().postMessage({open: {cid, key, window, length: held.length}})

  return {...window, rate: held.rate, channels: held.channels,
    length: held.length, key}
}


// A component gone: its feed, and each of its banks' (see
// MediaResolve.decodeBanks)
export function closeSample(cid) {
  if (worker) worker.postMessage({close: {cid}})
  drop(cid)
}


// --- Takes -------------------------------------------------------------------
// A take is spared the cache sweep for as long as its Sampler holds it: there
// is no source to build it again from.  Here and not in the worker that writes
// it, which has a `keep` of its own the sweep never sees.
function drop(cid) {
  keep.delete(takes.get(cid)?.key)
  takes.delete(cid)
}


// The Sampler announced one.  What comes back is what it needs to start
// flushing: the ring, and how much of the take is already on disk.
export async function openTake(cid, desc, {rate, channels, samples}) {
  const key  = takeKey(cid, Date.now())
  const ring = RingBuffer.allocate(TAKE_RING, Float32Array)
  const run  = 1
  const from = desc.length ?? 0
  const take = {key, from, rate, channels, done: null}

  take.ready = new Promise(r => take.resolve = r)
  drop(cid)
  takes.set(cid, take)
  keep.add(key)

  server().postMessage({take: {cid, key, ring, rate, channels, page: TAKE_PAGE,
    window: desc, run}})

  // The audio the take appends to, from the side that still has it.  It has to
  // reach the store before the first block off the ring does, so the ring is
  // left alone until this is through (see SampleFeed.prime).
  for (let at = 0; at < from; at += PRIME) {
    const len = Math.min(PRIME, from - at)
    const chans = Array.from({length: channels}, (_, c) =>
      (samples?.[c] ?? samples?.[0])?.slice(at, at + len) ??
        new Float32Array(len))

    server().postMessage({prime: {cid, chans, len}}, chans.map(c => c.buffer))
  }

  server().postMessage({primed: {cid}})

  return {ring, from, run}
}


// Recording stopped.  The store is finished once the worker has drained what is
// left in the ring, which is what `ready` waits for.
export function endTake(cid) {
  if (!takes.has(cid)) return null

  server().postMessage({stop: {cid}})

  return takes.get(cid)
}


// The take a component recorded, once it is all on disk
export function takeOf(cid) {return takes.get(cid) ?? null}


// ...as a store to read it back out of, for saving it.  Waits for the flush:
// what is in the ring when recording stops is the end of the take, and a wav
// written before it landed would be missing it.
export async function takeStore(cid) {
  const take = takes.get(cid)
  const done = take && (take.done ?? await take.ready)
  if (!done?.length) return null

  return PageStore.open(idbPages(done.key))
}
