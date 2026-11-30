// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {HEAD}       from './sampleBlock.js'
import RingFeed     from './RingFeed.js'
import SampleSource from './SampleSource.js'
import SampleWindow from '../algo/SampleWindow.js'

// Playback for a sample DOCUMENT in the wave editor: its regions read over the
// file as the playhead gets to them, a block at a time.
//
// The document was rendered whole instead, into a mix the worklet was handed --
// on every edit, every undo, and every few frames of a drag while it played.
// That is a read per frame per channel of the whole document: 0.7s for five
// minutes, 4.2s for thirty, and a copy of the audio to hold it in (Joseph,
// 2026-10-12).  An edit here is a new document and a seek, and what it costs to
// hear is the block being read.
//
// The file is the editor's own window, on shared memory, so nothing is copied
// to get it here (see sampleBag.sampleBuf); and the regions rendered for a
// vocoder are windows of their own (see engine/freeze.js).
//
// SHALLOW, where a paged clip's ring is a second deep: a read here is memory
// and not a disk, and what is queued is what an edit is heard late by.  So an
// edit swaps the document under the run that is playing and the position goes
// on -- no seek, which would drop the ring and leave a gap until the next fill.

// Blocks kept queued, many times the worker's tick: so an edit is heard within
// four of them, these and the one playing -- 170ms at 48k
const AHEAD = 3

// ...and how far ahead a window over PAGES is asked to be filled: a second, as
// a Sampler asks (see Sampler.LEAD).  A long clip is read through the window
// its regions play over, and the page worker fills only what is wanted (see
// samplePages.openPaged, SampleWindow.want).
const LEAD = 1

export default class DocFeed extends RingFeed {
  // `win` a window descriptor, `doc` the document as the editor holds it
  constructor(win, rate, ring, doc, frozen = null) {
    super(ring, win.chans, 0)

    this.most = AHEAD * this.block.length
    this.win  = new SampleWindow(win)
    this.rate = rate
    this.set(doc, frozen)
    this.end  = this.src.length         // until the editor sends its region
  }


  // From the document's own zero: the editor's timeline is the document's, not
  // its play region's (see SampleEditor.region)
  set(doc, frozen) {
    this.src = new SampleSource({...doc, play: {from: 0, bars: 1}}, this.win,
      this.rate, frozen)
  }


  // Everything the region may ask for: a document plays silence past its last
  // region, which is how a loop comes to be longer than its audio
  get length() {return Infinity}


  // A new document, read from the next block on.  A seek only where one is
  // asked for.
  edited(doc, frozen, at = null, run = this.run) {
    this.set(doc, frozen)
    if (at != null) this.seek(at, run)
  }


  read(pos, take) {
    const ch = this.chans
    if (!this.win.held) this.src.want(pos, pos + take + LEAD * this.rate)

    for (let i = 0; i < take; i++)
      for (let c = 0; c < ch; c++)
        this.block[HEAD + i * ch + c] = this.src.sample(c, pos + i)

    return true
  }
}
