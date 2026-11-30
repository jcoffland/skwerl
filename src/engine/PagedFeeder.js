// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PageStore  from './PageStore.js'
import PagedFeed  from './PagedFeed.js'
import DocFeed    from './DocFeed.js'
import RingBuffer from './RingBuffer.js'
import {idbPages} from './idbPages.js'

// The worker the wave editor plays out of: a feed and the messages that drive
// it -- a PagedFeed for a clip on disk, a DocFeed for a sample document.  All
// the work is in the feed, so that it can be run outside a worker (see
// RingFeed, test/feed.js) -- what is here is the wiring.
//
// Messages in: {open}, {pieces} or {doc}, {region}, {loop}, {seek}, {close}.
// An {open} with a `win` is a document over that window, and one with a `key`
// the cache of that name.  Opening again replaces the feed.
// Messages out: {open} once the cache is read, {error} if there is none.

// How often the ring is topped up.  Well under the depth it holds, so a read
// that takes its time is absorbed rather than heard.
const TICK = 10

let feed  = null
let timer = null
let queue = Promise.resolve()


// One at a time, in order.  Opening a paged clip waits on IndexedDB, and the
// browser does not wait for a handler to finish before delivering the next
// message -- so the seek a first play posts straight after its open found no
// feed yet and was dropped, and the play played nothing.  The fill is not
// waited on: it is what keeps going between messages, not one of them.
self.onmessage = e => {
  queue = queue.then(() => handle(e.data))
    .catch(err => self.postMessage({error: err.message}))
}


async function handle(msg) {
  if (msg.open?.win) {
    const {win, rate, ring, doc, frozen} = msg.open

    feed  = new DocFeed(win, rate, new RingBuffer(ring, Float32Array), doc,
      frozen)
    timer ??= setInterval(() => feed?.fill(), TICK)

  } else if (msg.open) {
    const store = await PageStore.open(idbPages(msg.open.key))
    if (!store) return self.postMessage({error: 'no cache'})

    feed  = new PagedFeed(store, new RingBuffer(msg.open.ring, Float32Array),
      msg.open.pieces)
    timer ??= setInterval(() => feed?.fill(), TICK)

    self.postMessage({open: {channels: store.channels, rate: store.rate,
      length: store.length}})
  }

  if (!feed) return

  // An edit lands as a new list and somewhere to pick up in it: the run goes
  // with it, so whatever is already in the ring -- audio from a clip that no
  // longer reads that way -- is dropped rather than heard
  if (msg.doc) feed.edited(msg.doc, msg.frozen, msg.seek, msg.run)
  else if (msg.pieces) feed.edited(msg.pieces, msg.seek ?? feed.pos, msg.run)
  else if (msg.seek != undefined) feed.seek(msg.seek, msg.run ?? feed.run)

  if (msg.region) feed.region(msg.region[0], msg.region[1])
  if (msg.loop != undefined) feed.loop = msg.loop

  if (msg.close) {
    clearInterval(timer)
    timer = null
    feed  = null

    return
  }

  feed.fill()
}
