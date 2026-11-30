// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import NumberFormat from './NumberFormat.js'


// Hundredths of a semitone.  Whole cents: nothing musical is decided by a
// tenth of one, and a detune reads as a count rather than a measurement.
export default class CentsFormat extends NumberFormat {
  constructor() {super(true, false, 'c')}
}
