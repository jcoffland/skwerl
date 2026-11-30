// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import EQ from './EQ.js'

// The EQ with four bands instead of eight, and half as wide.
//
// The number is the whole of it.  The class reads its own band count for its
// config and its DSP alike (see EQ.js), and everything outside the class counts
// the ports it finds rather than assuming eight -- the curve, the panel, a
// preset, a saved setting (see algo/eqBands.js, bandCount).  So this is the same
// filters, the same drag, the same `.skwerl-eq` files, with four columns under
// the graph.
//
// Four bands over the SAME ramps as eight, not the first four of them: the
// colors run orange to pink and the frequencies still land across the audible
// range, so it reads as the same instrument with fewer hands on it (see
// eqBands.spread).
//
// What it is for is the places a console strip is too much of -- a bus, a send,
// a corner of a compound -- where what is wanted is a tilt and a cut rather than
// eight bands of surgery.
export default class EQ4 extends EQ {
  static BANDS = 4

  // `helpAs` because the help is EQ's, entire: the same ports, the same
  // controls, the same everything a paragraph could be written about.  A second
  // copy of that file would be one to keep in step (see engine/helpRef.js).
  static get config() {
    return {...super.config, name: 'EQ4', helpAs: 'EQ'}
  }
}
