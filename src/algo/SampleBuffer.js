// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

// A buffer being edited, and what was done to it.
//
// Every edit is one splice: hand back a different stretch of samples for the
// stretch that was there.  Cut, paste, silence, fade, a time stretch -- all of
// them come to that, so there is one mutator to get right and one shape of undo
// entry.  The entry carries the samples it REPLACED and nothing else, which is
// the edited region and not the buffer: undoing a fade over half a second costs
// half a second, whatever the clip runs to.
//
// Gain and a phase flip are the exceptions, and earn it: each is its own
// inverse -- at -db, or by flipping again -- and each stores a number where a
// splice would store a copy of everything.
//
// Nothing here knows about the engine, a component or the library: it is a
// document with an undo stack, so the same one serves the media panel's editor
// and a Sampler's own buffer.

import EditStack from './EditStack.js'

const gainOf = db => Math.pow(10, db / 20)

// Channel arrays are allocated on shared memory where the page has it, so the
// worklet can read the document itself instead of a copy of it: a clip is
// hundreds of megabytes and it was being copied once to play and once more per
// edit (see SampleEditor.sendClip).  Without cross-origin isolation there is no
// sharing to do and these are ordinary arrays, as they always were.
export const SHARED = typeof SharedArrayBuffer != 'undefined'

export const alloc = n =>
  new Float32Array(SHARED ? new SharedArrayBuffer(n * 4) : n)

export const isShared = a => SHARED && a?.buffer instanceof SharedArrayBuffer

export function copyOf(a) {
  const out = alloc(a.length)
  out.set(a)

  return out
}


export default class SampleBuffer extends EditStack {
  // `chans` is one Float32Array per channel, taken as-is -- the caller has
  // already copied them out of whatever decoded them.
  //
  // `params` is whatever the caller wants carried alongside the samples -- the
  // values a sample is set to (see algo/sampleParams.js).  Opaque here on
  // purpose: what it means is the caller's business, but it belongs on the undo
  // stack, because moving a fade is an edit you expect Ctrl-Z to take back.
  constructor(chans, rate, params = null) {
    super()
    this.chans  = chans
    this.rate   = rate
    this.params = params
  }


  static empty(channels, rate, length = 0) {
    return new SampleBuffer(
      Array.from({length: channels}, () => alloc(length)), rate)
  }


  get length()   {return this.chans[0]?.length ?? 0}
  get channels() {return this.chans.length}

  data(ch) {return this.chans[ch]}


  // A copy of [at, at + len), for a clipboard or an op that reprocesses it
  slice(at, len) {
    at  = Math.max(0, Math.min(at, this.length))
    len = Math.max(0, Math.min(len, this.length - at))

    return this.chans.map(ch => ch.slice(at, at + len))
  }


  // --- Editing --------------------------------------------------------------
  // Apply without recording, returning what puts it back
  apply(op) {
    switch (op.op) {
    case 'splice': return this.splice(op.at, op.del, op.audio)
    case 'gain':   return this.gain(op.at, op.len, op.db)
    case 'params': return this.setParams(op.params)
    case 'invert': return this.invert(op.at, op.len)
    }

    throw new Error(`Unknown wave op: ${op.op}`)
  }


  // Replace [at, at + del) with `audio` -- one Float32Array per channel, or
  // null to remove without putting anything back.  Returns the splice that
  // undoes it, carrying what was taken out.
  splice(at, del, audio) {
    const len = this.length
    at  = Math.max(0, Math.min(at, len))
    del = Math.max(0, Math.min(del, len - at))

    const ins     = audio?.[0]?.length ?? 0
    const removed = del ? this.slice(at, del) : null
    const tail    = at + del

    if (del != ins || !del) {
      this.chans = this.chans.map((ch, i) => {
        const out = alloc(len - del + ins)

        out.set(ch.subarray(0, at))
        if (ins) out.set(audio[i] ?? audio[0], at)
        out.set(ch.subarray(tail), at + ins)

        return out
      })

    } else this.chans.forEach((ch, i) => ch.set(audio[i] ?? audio[0], at))

    return {op: 'splice', at, del: ins, audio: removed}
  }


  // The whole set at once, so it replaces rather than merges: these are values
  // the sample is at, and half of one is not a state it was ever in
  setParams(params) {
    const was = this.params

    this.params = params

    return {op: 'params', params: was}
  }


  // Its own inverse, and a number rather than a copy of the samples: turning
  // a range upside down twice is where it started
  invert(at, len) {
    const to = Math.min(at + len, this.length)

    for (const ch of this.chans)
      for (let i = Math.max(0, at); i < to; i++) ch[i] = -ch[i]

    return {op: 'invert', at, len}
  }


  gain(at, len, db) {
    const g = gainOf(db)
    const to = Math.min(at + len, this.length)

    for (const ch of this.chans)
      for (let i = Math.max(0, at); i < to; i++) ch[i] *= g

    return {op: 'gain', at, len, db: -db}
  }
}
