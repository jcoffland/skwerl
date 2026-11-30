// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {posOf} from '../engine/frameDoc.js'
import {elData, elPath} from '../components/uiElement.js'

// Where the frame an element addresses sits in its document, both ways an
// expression can ask: `m` normalized 0..1 and `i` the index itself (see
// frameDoc.posOf).
//
// Taken from the element's own data path, whose last segment IS that index,
// rather than by reaching into the component's keys -- so the same view draws a
// distortion's curves and an oscillator's frames without knowing which, and a
// view that hardcoded a key could never appear twice on one component.
//
// Resolved against the element's BAG, which on a compound's face is what the
// hoist published under its name and not `config.data` (see uiElement.elData).
// Reduced from the component instead, the frame LIST came back undefined there
// -- so `n` was 1 and every frame's `m` was 0, and one expression swept across a
// document rendered the same shape on all of them.
//
// Shared because four views need it and they must agree: the bar row, the bin
// pair, the frame plot and the drawn editor all render one frame, and a frame
// that renders differently in two of them is not one frame.
export default {
  computed: {
    framePos() {
      const data = elData(this.comp, this.ui)
      const at   = elPath(this.ui, data)
      const list = at.slice(0, -1).reduce((o, k) => o?.[k], data)
      const i    = +at[at.length - 1] || 0
      const n    = list?.length ?? 1

      return {i, n, m: posOf(i, n)}
    },


    // Whether what the frame comes out as is 0..1 rather than -1..1: a Curve or
    // a Map with `bipolar` off.  The frame itself is -1..1 either way and the
    // component rescales it, so this only says how a view LABELS it (Joseph,
    // 2026-10-01).  A component with no such port -- a distortion -- is -1..1.
    unipolar() {
      const b = this.comp?.inputs?.bipolar
      return !!b && !(0.5 < (b.value ?? b.default))
    },

    // ...and the same of what goes IN, which is the signal on a Map or a
    // distortion and time on a Curve: a Curve reads its shape 0..1 across
    // whatever it is set to, a Map takes -1..1 where it is bipolar
    xBipolar() {return !this.comp?.inputs?.timebase && !this.unipolar},
  },
}
