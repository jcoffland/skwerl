// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import DurationFormat from './DurationFormat.js'


// A duration HELD in milliseconds rather than seconds, for a port whose knob
// has to be geometric down to a millisecond: `log` shifts its curve by 1 in the
// port's own units, which in seconds leaves it all but linear (see
// engine/portCurve.js).  Shown as any other duration, and a bare number typed
// in is milliseconds.
export default class MsFormat extends DurationFormat {
  format(value) {return super.format(value / 1e3)}


  parse(s) {
    if (/^\s*[\d.]+\s*$/.test(s)) return parseFloat(s)
    return super.parse(s) * 1e3
  }
}
