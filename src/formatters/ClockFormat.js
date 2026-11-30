// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'


// Clock time: `h:m:s.##`, for a song's length.  Hundredths are kept because a
// bar boundary lands on a whole second only by coincidence, and the hours are
// dropped below one rather than padding every song with a leading zero.
//
// Parsing takes any of `s`, `m:s` or `h:m:s`, with or without the fraction, so
// the field can be typed in whichever of those is least trouble.
export default class ClockFormat extends Formatter {
  static re = /^\d+(:\d{1,2}){0,2}(\.\d+)?$/

  format(value) {
    // Rounded to hundredths before it is split, or a value a hair under the
    // minute shows as `0:60.00`
    const t = Math.round(Math.max(0, +value || 0) * 100) / 100
    const h = Math.floor(t / 3600)
    const m = Math.floor(t / 60) % 60
    const s = (t % 60).toFixed(2).padStart(5, '0')

    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
  }


  // Each part is the next place up, so the same fold reads all three lengths
  parse(s) {
    const parts = String(s).trim().split(':').map(Number)
    if (parts.some(n => !isFinite(n))) return 0

    return parts.reduce((t, n) => t * 60 + n, 0)
  }


  valid(s) {return ClockFormat.re.test(String(s).trim())}
}
