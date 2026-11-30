// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import SampleWindow from '../algo/SampleWindow.js'
import SampleFeed    from './SampleFeed.js'
import PageStore     from './PageStore.js'
import CacheWriter   from './CacheWriter.js'
import RingBuffer    from './RingBuffer.js'
import {idbPages}    from './idbPages.js'

// The worker a Sampler's window is served from: a SampleFeed per component and
// the messages that drive it.  All the work is in the feed, so that it can be
// run outside a worker (see SampleFeed, test/window.js) -- what is here is the
// wiring.
//
// One worker serves every Sampler in the project, keyed by component id: the
// work is a page read and a page write, so a thread each would buy nothing.
//
// Messages in:  {open}, {take}, {prime}, {primed}, {stop}, {close}
// Messages out: {took} when a take is on disk, {error} with what failed

// How often the windows are looked at.  A page read is milliseconds and the
// Sampler asks a second ahead, so this only has to be well inside that.
const TICK = 10

const feeds = new Map()      // component id, or `id#bank` -> SampleFeed
let timer   = null
let keys    = new Map()      // ...and the take store each is writing


async function tick() {
  for (const [cid, feed] of feeds) {
    try {
      const store = await feed.tick()
      if (!store) continue

      // A take reached the end of its ring and has been finished
      const key = keys.get(cid)

      keys.delete(cid)

      self.postMessage({took: {cid, key, length: store.length, rate: store.rate,
        channels: store.channels, gaps: feed.gaps}})

    } catch (e) {
      self.postMessage({error: `${cid}: ${e.message}`})
    }
  }
}


// Messages are handled ONE AT A TIME.  An async handler that awaits -- opening
// a store, writing what a take appends to -- yields, and the next message would
// start in the middle of it: the priming audio that follows a `take` would
// arrive before there was anything to prime.
let queue = Promise.resolve()

self.onmessage = e => queue = queue.then(() => handle(e.data))
  .catch(err => self.postMessage({error: err.message}))


async function handle(msg) {
  timer ??= setInterval(tick, TICK)

  try {
    // A window over a sample's cache: what to fill, and where from
    if (msg.open) {
      const {cid, key, window, length} = msg.open
      const win = new SampleWindow(window)

      win.length = length ?? 0

      const store = await PageStore.open(idbPages(key))
      if (!store) return self.postMessage({error: `no cache for ${cid}`})

      feeds.set(cid, new SampleFeed({win, store}))
    }

    // A take: a store of its own -- the master, so float32 (see samplePage.js) --
    // and the ring the audio thread pushes it down
    if (msg.take) {
      const {cid, key, ring, rate, channels, page, window, run} = msg.take
      const win = new SampleWindow(window)
      const out = new CacheWriter(idbPages(key), {rate, channels, page,
        bits: 32})

      keys.set(cid, key)
      await out.open()

      // The store being written is also where monitoring reads from, once the
      // take is over and the window may be filled again
      feeds.set(cid, new SampleFeed({win, store: out.store, out,
        ring: new RingBuffer(ring, Float32Array), run}))
    }

    // What the component was holding when recording started, which is the audio
    // the take appends to
    if (msg.prime)
      await feeds.get(msg.prime.cid)?.prime(msg.prime.chans, msg.prime.len)

    if (msg.primed) {
      const feed = feeds.get(msg.primed.cid)

      if (feed) feed.priming = false
    }

    // The take is over.  What is left in the ring is drained first -- the last
    // block is flagged, and finishing on anything else would truncate it.
    if (msg.stop) {
      const feed = feeds.get(msg.stop.cid)

      if (feed) feed.priming = false
      await tick()
    }

    if (msg.close) {
      const cid = msg.close.cid

      keys.delete(cid)
      for (const id of feeds.keys())
        if (id == cid || id.startsWith(`${cid}#`)) feeds.delete(id)

      if (!feeds.size) {
        clearInterval(timer)
        timer = null
      }

      return
    }

  } catch (err) {
    self.postMessage({error: err.message})
  }

  tick()
}
