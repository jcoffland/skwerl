import {HEAD, BLOCK, blockLen} from './sampleBlock.js'
import PieceList, {SILENCE}    from '../algo/PieceList.js'

// Playback for a clip that is on disk rather than in memory.
//
// The audio thread cannot read a page: IndexedDB is asynchronous and a worklet
// that waits is a worklet that has already missed its deadline.  So this reads
// ahead of the playhead, off the audio thread, and leaves the result in a ring
// the worklet pops from -- the same shape the engine itself uses (see
// AudioEngine, RingBuffer).
//
// It only ever keeps the ring full.  There is no play or stop here: the
// worklet holds the transport, because it is the side that can fade sample
// accurately (see SamplePreview), so a run that starts where the last one
// stopped begins with its audio already read.
//
// Nothing here knows about workers either -- it is given a store and a ring,
// so the same object runs in one and in a test (see test/feed.js).

// Pages kept in hand.  Playback walks forward, so this is only about not
// re-reading the page a block boundary landed in the middle of.
const KEEP = 8


export default class PagedFeed {
  constructor(store, ring, pieces = null) {
    this.store = store
    this.ring  = ring
    this.chans = store.channels
    this.block = new Float32Array(blockLen(this.chans))
    this.pages = new Map()

    // What is played is the clip as EDITED, which is a list of extents over
    // the pages and not the pages in order (see PieceList).  Nothing on disk
    // moves when a cut lands here -- the list is re-sent and the next block is
    // already reading somewhere else.
    this.list  = new PieceList(pieces ?? [{src: 'base', at: 0,
      len: store.length, gain: 1, invert: false, reverse: false}])

    this.run   = 0
    this.pos   = 0
    this.start = 0
    this.end   = this.list.length
    this.loop  = false
    this.ended = false
    this.busy  = false
  }


  // A new list, and where the transport should be in it.  The region is
  // re-sent with it, so all this has to do is not leave the end past what the
  // clip now runs to.
  edited(pieces, at, run) {
    this.list = new PieceList(pieces)
    this.end  = Math.min(this.end, this.list.length)
    this.seek(at, run)
  }


  async page(i) {
    const hit = this.pages.get(i)
    if (hit) return hit

    const got = await this.store.page(i)
    if (!got) return null

    this.pages.set(i, got)

    for (const key of this.pages.keys()) {
      if (this.pages.size <= KEEP) break
      if (key != i) this.pages.delete(key)
    }

    return got
  }


  // Somewhere new to read from.  The run number comes from the editor, which
  // hands the same one to the worklet -- so the worklet knows what to drop
  // before the first block of the new run arrives, rather than after.
  seek(at, run = this.run) {
    this.run   = run
    this.pos   = Math.max(this.start, Math.min(at, this.end))
    this.ended = false
  }


  // Clamped, and the run left alone.  What is already in the ring is audio
  // from inside the region as it was, which is what the in-memory transport
  // does too: moving a loop's end takes effect on the next block asked for and
  // does not interrupt what is sounding.
  region(start, end) {
    this.start = Math.max(0, start)
    this.end   = Math.max(this.start, Math.min(end, this.list.length))
    this.pos   = Math.max(this.start, Math.min(this.pos, this.end))
  }


  // One stretch of the clip into the block being built.  A run of a source is
  // read page by page, and backwards where the piece says so -- which walks
  // the pages down instead of up, one page's worth at a time either way.
  async run1(span, into, run) {
    const ch = this.chans
    let done = 0

    if (span.src == SILENCE) {
      this.block.fill(0, HEAD + into * ch, HEAD + (into + span.len) * ch)

      return true
    }

    while (done < span.len) {
      const back = span.reverse
      const at   = back ? span.at + span.len - 1 - done : span.at + done
      const i    = this.store.pageOf(at)
      const got  = await this.page(i)
      if (this.run != run) return false     // seeked out from under it
      if (!got) return false                // a hole in the cache

      const off = at - this.store.pageAt(i)
      const n   = Math.min(span.len - done, back ? off + 1 : got[0].length - off)
      const g   = span.invert ? -span.gain : span.gain

      for (let c = 0; c < ch; c++) {
        const src = got[c] ?? got[0]

        for (let k = 0; k < n; k++)
          this.block[HEAD + (into + done + k) * ch + c] =
            src[back ? off - k : off + k] * g
      }

      done += n
    }

    return true
  }


  // One block into the ring, or false when there is nothing left to make.  A
  // run that ends while a page is being read is abandoned rather than pushed:
  // its samples are from where the transport used to be.
  async produce() {
    const run   = this.run
    const block = this.block
    const ch    = this.chans
    if (this.ended) return false

    if (this.end <= this.pos) {
      if (!this.loop) return this.finish(run)

      this.pos = this.start
    }

    const take = Math.min(BLOCK, Math.max(0, this.end - this.pos))

    for (const span of this.list.spans(this.pos, this.pos + take))
      if (!await this.run1(span, span.from - this.pos, run))
        return this.run != run          // seeked: start over, do not push

    block.fill(0, HEAD + take * ch)
    block[0] = run
    block[1] = take
    block[2] = this.pos
    block[3] = 0

    this.ring.push(block, block.length)
    this.pos += take

    return true
  }


  // The one that says the clip ran out, so the worklet stops rather than
  // waiting on a read that is never coming
  finish(run) {
    this.block.fill(0)
    this.block[0] = run
    this.block[3] = 1
    this.ring.push(this.block, this.block.length)
    this.ended = true

    return false
  }


  // Top the ring up.  Re-entrant calls fall through: a read is outstanding and
  // it is the one that will carry on.
  async fill() {
    if (this.busy) return
    this.busy = true

    try {
      while (this.block.length <= this.ring.space())
        if (!await this.produce()) break

    } finally {this.busy = false}
  }
}
