// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter  from './Formatter.js'
import NoteFormat from './NoteFormat.js'
import FreqFormat from './FreqFormat.js'
import {freqToNote, noteToFreq} from '../engine/note.js'


// A frequency read as the note nearest it.  The value is still Hz -- what a
// tracker's range or a cutoff is stated in, and what a wire carries -- so only
// the reading changes: a vocal range says B1..D5 rather than 60..587.  Either
// notation parses, so a frequency typed in still lands.
export default class PitchFormat extends Formatter {
  constructor() {
    super()
    this.note = new NoteFormat
    this.freq = new FreqFormat
  }


  // A silent or negative frequency has no note; NoteFormat says N/A for it
  format(freq) {return this.note.format(Math.round(freqToNote(freq)))}


  parse(s) {
    const note = this.note.parse(s)
    return 0 <= note ? noteToFreq(note) : this.freq.parse(s)
  }


  valid(s) {return this.note.valid(s) || this.freq.valid(s)}
}
