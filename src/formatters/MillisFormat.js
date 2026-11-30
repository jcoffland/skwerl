// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import NumberFormat from './NumberFormat.js'


// A short duration, held in seconds like every other time here but shown in
// milliseconds to two places.  DurationFormat rounds its millisecond scale to
// whole numbers, which is right for a delay time and useless for a control
// whose whole range is under a millisecond: every setting would read 0 or 1 ms.
export default class MillisFormat extends NumberFormat {
  constructor() {
    super(false, true, 's')
    this._scales = [[1 - 5e-6, 1e3, 'm', 2], ...this._scales.slice(1)]
  }
}
