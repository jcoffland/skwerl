// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import NumberFormat from './NumberFormat.js'


// The floor a fader reads `off` at, and what the word parses back to.  Ports
// carrying this format bottom out here (the Console's gains, and the rest), so
// it round trips: `off` sets the floor, and the floor reads `off`.
const OFF = -60


export default class DbFormat extends NumberFormat {
  constructor() {super(false, true, 'db')}

  isOff(s) {return String(s).trim().toLowerCase() == 'off'}

  format(value) {
    const plus = 0 < value ? '+' : ''
    return value <= OFF ? 'off' : `${plus}${value.toFixed(1)} dB`
  }


  // What it prints has to be something it takes back: the number pattern has
  // no digits to match in `off`, so without this the word it just displayed is
  // rejected as invalid and the edit is thrown away.
  valid(s) {return this.isOff(s) || super.valid(s)}
  parse(s) {return this.isOff(s) ? OFF : super.parse(s)}
}