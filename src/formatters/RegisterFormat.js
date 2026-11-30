// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'
import {REGISTERS, registerName} from '../algo/vowels.js'


// The register axis reads as the voice it is on -- bass through soprano -- or
// as the two it is between
export default class RegisterFormat extends Formatter {
  format(value) {return registerName(value)}


  // A prefix is enough, since no two of these share one: `sop` is the soprano,
  // and `count` is the countertenor rather than an ambiguity with it
  _index(s) {
    const want = String(s).trim().toLowerCase()
    return want ? REGISTERS.findIndex(r => r.startsWith(want)) : -1
  }


  parse(s) {
    const i = this._index(s)
    return i < 0 ? 0 : i / (REGISTERS.length - 1)
  }


  valid(s) {return 0 <= this._index(s)}
}
