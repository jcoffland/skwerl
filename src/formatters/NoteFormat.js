// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import Formatter from './Formatter.js'


const notes = {
  'C':  0, 'C#': 1, 'Db': 1,  'D':   2, 'D#': 3, 'Eb': 3,
  'E':  4, 'F':  5, 'F#': 6,  'Gb':  6, 'G':  7, 'G#': 8,
  'Ab': 8, 'A':  9, 'A#': 10, 'Bb': 10, 'B': 11
}

const sharps = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


export default class NoteFormat extends Formatter {
  static re = /^([A-G][#b]?)(-?\d)$/i


  format(note) {
    note = parseInt(note)
    if (!Number.isInteger(note)) return 'N/A'

    const name   = sharps[((note % 12) + 12) % 12]
    const octave = Math.floor(note / 12) - 1

    return name + octave
  }


  parse(s) {
    // Trimmed and case-insensitive, as valid() already accepts: the letter is
    // a note and a lone `b` is a flat, so the two halves normalize the other
    // way from each other
    const match = String(s).trim().match(/^([a-g])([#b]?)(-?\d+)$/i)
    if (!match) return -1

    const name   = match[1].toUpperCase() + match[2].toLowerCase()
    const octave = parseInt(match[3])

    if (notes[name] === undefined) return -1

    return (octave + 1) * 12 + notes[name]
  }


  valid(s) {return NoteFormat.re.test(String(s).trim())}
}