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
    if (typeof s !== 'string') return -1

    const match = s.match(/^([A-G][#b]?)(-?\d+)$/)
    if (!match) return -1

    const name   = match[1]
    const octave = parseInt(match[2])

    if (notes[name] === undefined) return -1

    return (octave + 1) * 12 + notes[name]
  }


  valid(s) {return NoteFormat.re.test(String(s).trim())}
}