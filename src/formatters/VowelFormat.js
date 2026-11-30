// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'
import {VOWELS, vowelName} from '../algo/vowels.js'


// The vowel axis reads as the vowel it is on, or as the two it is between --
// a knob at 0.5 says `i`, and one just off it says `i–o`.  A number would say
// nothing at all about what it is going to sound like.
export default class VowelFormat extends Formatter {
  format(value) {return vowelName(value)}


  // Typing a vowel goes to it exactly, which is the only reason to type here
  parse(s) {
    const i = VOWELS.indexOf(String(s).trim().toLowerCase())
    return i < 0 ? 0 : i / (VOWELS.length - 1)
  }


  valid(s) {return VOWELS.includes(String(s).trim().toLowerCase())}
}
