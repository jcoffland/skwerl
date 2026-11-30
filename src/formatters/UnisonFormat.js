// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'
import {UNISON_MAX, lanesFor} from '../audio/Wavetable.js'

// The unison knob counts pairs, so show the stack it stands for rather than
// the knob's own value.
export default class UnisonFormat extends Formatter {
  format(value) {return String(lanesFor(value))}


  // Typing a count picks the nearest stack, which is always odd
  parse(s) {
    const want = parseInt(s, 10)
    if (isNaN(want)) return 0

    const v = Math.round((want - 1) / 2)
    return v < 0 ? 0 : (UNISON_MAX < v ? UNISON_MAX : v)
  }


  valid(s) {return /^\s*\d+\s*$/.test(s)}
}
