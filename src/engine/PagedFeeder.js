import PageStore  from './PageStore.js'
import PagedFeed   from './PagedFeed.js'
import RingBuffer from './RingBuffer.js'
import {idbPages} from './idbPages.js'

// The worker a paged clip is played out of: a PagedFeed and the messages that
// drive it.  All the work is in the feed, so that it can be run outside a
// worker (see PagedFeed, test/feed.js) -- what is here is the wiring.
//
// Messages in: {open}, {region}, {loop}, {seek}, {close}.
// Messages out: {open} once the cache is read, {error} if there is none.

// How often the ring is topped up.  Well under the depth it holds, so a read
// that takes its time is absorbed rather than heard.
const TICK = 10

let feed  = null
let timer = null


self.onmessage = async e => {
  const msg = e.data

  if (msg.open) {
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
  if (msg.pieces) feed.edited(msg.pieces, msg.seek ?? feed.pos, msg.run)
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
