// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import EditStack from './EditStack.js'

// A clip described rather than held.
//
// SampleBuffer rewrites the samples: a cut allocates a new buffer and copies what is
// left into it.  At half an hour that is a third of a gigabyte moved per edit,
// and at twelve hours there is no buffer to move at all -- the audio is on
// disk, in int16 pages, and the thing that must not be written to is the very
// thing an edit would write to (see PageStore).
//
// So an edit here is bookkeeping.  The clip is a list of PIECES, each a stretch
// of some source read under a gain, a phase flip, or backwards:
//
//   {src, at, len, gain, invert, reverse}
//
// A cut is list surgery.  A reverse is the pieces in a range put in the other
// order with their own flag flipped.  A gain is a number on each of them.  None
// of it reads a sample, none of it writes one, and undo carries pieces rather
// than audio -- so taking back a cut through the middle of twelve hours costs
// the forty bytes the piece was written in.
//
// There is one mutator, `splice`, and every op is expressed as one.  A splice
// hands back the splice that undoes it, carrying the pieces it removed; that is
// the whole of the undo model (see EditStack).
//
// Nothing here knows what a source IS.  `src` is a name, and who resolves it
// decides: the pages for drawing and monitoring, the original file for an
// export at full resolution, an array in memory for something pasted in (see
// PagedDoc, sampleStream).

export const SILENCE = 'silence'


export const piece = (src, at, len, rest = {}) =>
  ({src, at, len, gain: 1, invert: false, reverse: false, ...rest})


// Two pieces that were one, if nothing was done to either since: this is what
// keeps a list from growing a piece per edit forever
const joins = (a, b) =>
  a && b && a.src == b.src && a.gain == b.gain && a.invert == b.invert &&
  a.reverse == b.reverse &&
  (a.reverse ? a.at == b.at + b.len : a.at + a.len == b.at)


export default class PieceList extends EditStack {
  constructor(pieces = [], params = null) {
    super()
    this.pieces = pieces.filter(p => 0 < p.len)
    this.params = params
  }


  // One source, whole: what a clip is before anything is done to it
  static over(src, len, params = null) {
    return new PieceList(len ? [piece(src, 0, len)] : [], params)
  }


  get length() {
    let n = 0
    for (const p of this.pieces) n += p.len

    return n
  }


  // --- Reading the list ------------------------------------------------------
  // Which piece a position lands in, and how far into it.  Past the end is the
  // end: an insert at `length` appends.
  locate(pos) {
    let at = 0

    for (let i = 0; i < this.pieces.length; i++) {
      const len = this.pieces[i].len

      if (pos < at + len) return {i, into: pos - at, at}
      at += len
    }

    return {i: this.pieces.length, into: 0, at}
  }


  // A piece cut in two at `into`, as [head, tail].  Reversed pieces read from
  // the far end, so the head is the one at the HIGH offsets.
  static split(p, into) {
    if (into <= 0) return [null, p]
    if (p.len <= into) return [p, null]

    return p.reverse
      ? [{...p, at: p.at + p.len - into, len: into},
        {...p, len: p.len - into}]
      : [{...p, len: into},
        {...p, at: p.at + into, len: p.len - into}]
  }


  // The pieces covering [at, at + len), cut to fit.  What a copy holds, and
  // what an op rebuilds from.
  slice(at, len) {
    const out = []
    let pos   = 0

    at  = Math.max(0, Math.min(at, this.length))
    len = Math.max(0, Math.min(len, this.length - at))

    for (const p of this.pieces) {
      const from = Math.max(at, pos)
      const to   = Math.min(at + len, pos + p.len)

      if (from < to) {
        const [, tail] = PieceList.split(p, from - pos)
        const [head]   = PieceList.split(tail, to - from)

        out.push(head)
      }

      pos += p.len
    }

    return out
  }


  // What lies under [from, to) of the clip, as runs of one source each.  This
  // is what everything that actually reads samples walks: the view's peaks, the
  // transport, an export.  `flip` says the run is read backwards, so the base
  // range is the same range and the samples come out of it the other way.
  spans(from, to) {
    const out = []
    let pos   = 0

    for (const p of this.pieces) {
      const a = Math.max(from, pos)
      const b = Math.min(to, pos + p.len)

      if (a < b) {
        const into = a - pos
        const off  = p.reverse ? p.at + p.len - into - (b - a) : p.at + into

        out.push({from: a, to: b, src: p.src, at: off, len: b - a,
          gain: p.gain, invert: p.invert, reverse: p.reverse})
      }

      pos += p.len
      if (to <= pos) break
    }

    return out
  }


  // --- Editing ---------------------------------------------------------------
  apply(op) {
    switch (op.op) {
    case 'splice': return this.splice(op.at, op.del, op.pieces)
    case 'params': return this.setParams(op.params)
    }

    throw new Error(`Unknown piece op: ${op.op}`)
  }


  // Replace [at, at + del) with `pieces`.  The one mutator: a cut is this with
  // nothing to put back, a paste is this with nothing removed, and a gain is
  // this with the same stretch handed back carrying a number.
  splice(at, del, pieces = []) {
    at  = Math.max(0, Math.min(Math.round(at), this.length))
    del = Math.max(0, Math.min(Math.round(del), this.length - at))

    const removed = this.slice(at, del)
    const head    = this.slice(0, at)
    const tail    = this.slice(at + del, this.length - at - del)

    this.pieces = PieceList.tidy(
      [...head, ...(pieces ?? []).filter(p => 0 < p.len), ...tail])

    return {op: 'splice', at, del: pieces?.reduce((n, p) => n + p.len, 0) ?? 0,
      pieces: removed}
  }


  // Neighbours that were one piece put back together.  Without it every cut
  // leaves a seam that never heals, and a long session ends up walking
  // thousands of pieces to draw one column.
  static tidy(list) {
    const out = []

    for (const p of list) {
      const last = out[out.length - 1]

      if (joins(last, p)) {
        if (last.reverse) last.at = p.at
        last.len += p.len

      } else out.push({...p})
    }

    return out
  }


  setParams(params) {
    const was = this.params

    this.params = params

    return {op: 'params', params: was}
  }
}
