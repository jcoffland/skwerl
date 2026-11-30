// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import PieceList, {piece} from '../algo/PieceList.js'

// The document for a clip that lives on disk: a piece list over the pages, and
// the values the clip is set to.
//
// It is the same shape as SampleBuffer from the editor's side -- a length, an undo
// stack, `params` on it so that moving a fade is something Ctrl-Z takes back --
// and holds no samples at all.  What edits it is pieceEdit.js; what reads it is
// whatever needs to make a sound (see PagedSource, PagedFeed, sampleStream).

export const BASE = 'base'


export default class PagedDoc extends PieceList {
  // `params` is stored as given.  What the defaults are is sampleParams'
  // business and the editor fills them in when it reads them back -- there is
  // no reason for a document over a list of extents to pull in a vocoder.
  constructor(store, params = null) {
    super([piece(BASE, 0, store.length)], params)
    this.store = store
  }


  get rate()     {return this.store.rate}
  get channels() {return this.store.channels}


  // What a range reaches, for normalize.
  //
  // Off the envelope rather than the samples: a bucket's peak IS the peak of
  // what it covered, so over a range that lands on bucket boundaries this is
  // exact, and where it does not it can only ever read high -- which normalizes
  // a hair quiet rather than clipping.  The alternative is reading twelve hours
  // off disk to answer a button press.
  level(levels) {
    return span => {
      const lvl = levels?.[0]
      if (!lvl) return {min: 0, max: 0}

      const n  = lvl.mins[0].length
      const b0 = Math.max(0, Math.floor(span.at / lvl.spp))
      const b1 = Math.min(n, Math.ceil((span.at + span.len) / lvl.spp))
      let min  = 0
      let max  = 0

      for (let c = 0; c < lvl.mins.length; c++)
        for (let b = b0; b < b1; b++) {
          if (lvl.mins[c][b] < min) min = lvl.mins[c][b]
          if (max < lvl.maxs[c][b]) max = lvl.maxs[c][b]
        }

      return {min, max}
    }
  }


  // The pieces as plain data, for the worker that plays them
  get plain() {return this.pieces.map(p => ({...p}))}
}
